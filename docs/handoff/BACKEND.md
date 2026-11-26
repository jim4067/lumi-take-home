# Backend agent brief

You own everything except `apps/web/src/**`. Read first: `docs/BRIEF.md` (the official brief; it is the source of truth), `docs/handoff/CONTRACT.md` (the API you must serve exactly), and `fixtures/`.
**Deadline: Sat 28 Nov 2026 23:59 UTC.** The interview digs into every decision below, so keep the reasoning visible in code comments and in the README.

## Stack (decided, don't relitigate)
- **pnpm workspaces + Turborepo. Node 24 LTS runtime** (`node:24-slim` in Docker). The brief requires pnpm/yarn and Node.js. Keep the code Web-standard (Hono, `fetch`, `crypto.subtle` or `node:crypto`) so a Bun swap stays a one-line entrypoint change.
- **Toolchain: oxc/VoidZero, no tsx/esbuild/eslint/prettier.**
  - **Node native type stripping** runs `.ts` directly: `node --watch src/index.ts` for dev, `node src/index.ts` in prod. There's no build step for api/worker/packages.
    - Packages export their `src/index.ts` (`"exports": { ".": "./src/index.ts" }`). Relative imports use explicit `.ts` extensions.
    - **Erasable syntax only**: no `enum`, `namespace`, or constructor parameter properties. Use `as const` objects and zod enums instead; `erasableSyntaxOnly` in `@lomi/config/tsconfig.node.json` enforces it.
  - `tsc` (TypeScript 7) is **type-check only** (`"typecheck": "tsc"`; the shared config sets `noEmit`).
  - **oxlint**: every package's `"lint"` is `oxlint -c ../../.oxlintrc.json src`.
  - **oxfmt**: `pnpm format` / `pnpm format:check` at the root.
  - Vite 8 (Rolldown) for web.
- **Hono** on `@hono/node-server`, with `@hono/zod-validator`.
- **Drizzle ORM** + `drizzle-kit` migrations, using the `pg` driver.
- **BullMQ** on Redis.
- **unpdf** for PDF→text.
- **Anthropic SDK** (`@anthropic-ai/sdk`), `client.messages.parse()` with `zodOutputFormat` (from `@anthropic-ai/sdk/helpers/zod`). The model comes from env `LLM_MODEL`, default `claude-opus-5-5`, with `output_config: { effort: "low" }`. Don't set `temperature`, `budget_tokens`, or `thinking: {type:"disabled"}`; those return 400 on this model. Check `stop_reason` before reading content (`refusal` / `max_tokens` → failed run).
- **Vitest** for tests (VoidZero; runs `.ts` via Vite, so no build is needed first).

## Packages you own
```
apps/api/            Hono server. MUST NOT depend on @lomi/extraction (structural guarantee that uploads never wait on the LLM).
apps/worker/         BullMQ consumer + reconciler.
packages/contracts/  Create FIRST, verbatim from CONTRACT.md. The FE agent imports it.
packages/domain/     Pure functions only: no IO, no db, no network. Holds the hard logic + most tests.
packages/db/         Drizzle schema, migrations, client factory, seed script.
packages/extraction/ pdfToText(), LlmExtractor interface, AnthropicExtractor, FakeExtractor (for tests), prompt builder + prompt_hash.
packages/config/     EXISTS: tsconfig.node.json (extend it from every Node package). Root .oxlintrc.json / .oxfmtrc.json exist too.
docker-compose.yml, Dockerfile(s), turbo.json, root package.json, README.md
```
Package scope: `@lomi/*`. `turbo.json` must wire `build` (dependsOn `^build`, outputs `dist/**`), `typecheck`, `lint`, `test` (dependsOn `^build`), and `dev` (persistent, no cache). The brief says the pipeline must "actually do something".

## Data model (Postgres is the system of record)
```
blobs(sha256 PK, bytes bytea, size_bytes, created_at)          -- content-addressed, stored once
documents(id text PK, type, title, current_version_id, created_at, updated_at)
document_versions(id PK, document_id FK, version_no,
  file_sha256 FK→blobs, status enum(queued|extracting|extracted|failed|superseded),
  parsed_text NULL, text_sha256 NULL, attempt int default 0, lease_expires_at NULL,
  last_error NULL, base_version_id NULL FK→document_versions, created_at, updated_at)
  UNIQUE(document_id, version_no); UNIQUE(document_id, file_sha256)
  INDEX(status, updated_at); INDEX(status, lease_expires_at)
extraction_runs(id PK, version_id FK, attempt, model, prompt_hash, prompt text, raw_response jsonb,
  status enum(succeeded|failed), error NULL, cache_hit_of_run_id NULL, started_at, finished_at)
  UNIQUE(version_id, attempt); INDEX(prompt_hash, model) for the LLM cache (join on text_sha256)
extracted_values(id PK, version_id FK, field, field_type, value NULL, evidence NULL,
  evidence_start NULL, evidence_end NULL, gap_reason NULL,
  review_status enum(pending|approved|corrected|carried_over) default pending,
  previous_value_id NULL FK→extracted_values, changed bool, created_at, updated_at)
  UNIQUE(version_id, field)      -- duplicate-proofing lives in the DB, not in app logic
reviews(id PK, value_id FK, action enum(approve|correct), corrected_value NULL, note NULL,
  carried_from_review_id NULL FK→reviews, created_at)   -- append-only, never updated
```
- Corrections are annotations. `extracted_values.value` is immutable after insert. `effectiveValue` = the latest review's `corrected_value` ?? `value`.
- `review_status` is denormalised and updated **in the same tx** as each review insert, so `/progress` is a single `GROUP BY`.
- Parsed text is stored per version. All evidence validation and offsets for version N use N's `parsed_text`, forever.

## The Redis / Postgres line (most heavily graded part)
**Rule: Redis holds nothing we can't rebuild from Postgres.** A BullMQ job is only a wake-up call carrying `{ versionId }`. Status, attempts, leases, retry policy, results, and errors all live in PG. BullMQ is configured with `attempts: 1` and `removeOnComplete/removeOnFail` set, and `jobId = \`${versionId}:${attempt}\``.

### Upload (api)
1. Read the multipart body. Reject non-PDFs (magic bytes `%PDF-`) with 415, and anything over 20 MB with 413.
2. `sha256(bytes)`. If `(document_id, file_sha256)` exists, return `200 deduplicated:true` (no row, no job). For `POST /documents`, dedupe if a document of the same type has a v1 with that hash.
3. One tx:
   - `INSERT blobs ON CONFLICT DO NOTHING`.
   - Insert the version with `status='queued'` and `base_version_id` = the latest **extracted** version of the doc.
   - **Supersede**: any older version of this doc in `queued|extracting` → `superseded`.
   - Set `documents.current_version_id` and `updated_at`.
4. After commit, `queue.add(...)`. If Redis throws, log it and still return 202; the reconciler picks it up. Also try `queue.remove` for superseded versions' jobs (best effort).

### Worker processing a job
1. **Claim:** `UPDATE document_versions SET status='extracting', attempt=attempt+1, lease_expires_at=now()+interval '60 seconds', updated_at=now() WHERE id=$1 AND status='queued' RETURNING attempt`. Zero rows → it's a duplicate or stale job: return (ack) without doing anything.
2. Heartbeat every 20 s: `UPDATE … SET lease_expires_at=now()+60s WHERE id=$1 AND attempt=$a AND status='extracting'`. If 0 rows, abort (we were superseded or fenced).
3. If `parsed_text` is null: load the blob, run `pdfToText`, and store `parsed_text` + `text_sha256`.
4. **LLM cache:** look for a succeeded run whose version has the same `text_sha256`, same doc type, same `prompt_hash`, same `model`. If found, reuse its `raw_response` (record `cache_hit_of_run_id`) and make no API call.
5. Otherwise call the LLM **outside any transaction**.
6. Validate fields → values (see Extraction). Compute carry-over → reviews to copy (see Carry-over).
7. **Commit tx (fenced):**
   - Insert `extraction_runs` (prompt, raw response).
   - `INSERT extracted_values … ON CONFLICT (version_id, field) DO NOTHING`.
   - Insert carried reviews and set those values to `carried_over`.
   - `UPDATE document_versions SET status='extracted', lease_expires_at=NULL WHERE id=$1 AND attempt=$a AND status='extracting'`. If that returns 0 rows, **ROLLBACK**: a newer attempt or a supersede owns this version.
8. **Errors:**
   - Classify. Transient: 429, 5xx, network, timeouts. Permanent: parse failure, schema failure, refusal, missing API key, 4xx.
   - Always record a failed `extraction_runs` row (prompt + whatever response came back).
   - Transient with `attempt < 3`: set `status='queued'` (fenced on attempt) and re-add the job with delay `2^attempt * 2s`.
   - Otherwise set `status='failed', last_error=<human message>`.
   - Never throw out of the processor for an expected failure. A failure is a state, not an exception.
9. Worker concurrency comes from env `WORKER_CONCURRENCY` (default 4). On SIGTERM, call `worker.close()` gracefully; leases cover the ungraceful case.

### Reconciler (worker, on boot + every 15 s)
- Guard each tick with `pg_try_advisory_lock(<const>)` so only one worker instance reconciles.
- `extracting` with `lease_expires_at < now()`:
  - `attempt < 3` → `queued` (fenced on the attempt read).
  - Otherwise → `failed`, `last_error = 'Worker stopped mid-extraction; retry.'`.
- `queued` with `updated_at < now()-10s` and no live BullMQ job for `${id}:${attempt}` (`queue.getJob`) → `queue.add`. This is what makes `FLUSHALL` and a lost enqueue harmless.
- Log one line per action. These logs prove the recovery in the video.

### Retry endpoint
`POST /documents/:id/retry`: `UPDATE … SET status='queued', last_error=NULL WHERE id=current AND status='failed'`, then enqueue. Return 409 if 0 rows.

## Extraction
- Field specs come from `fixtures/expected-fields.json`. Load them in `packages/domain` (copy the JSON into the package or import it via a path; it must work in Docker).
- Output schema (zod), one entry per expected field: `{ field, value: string|null, evidence: string|null, not_found_reason: string|null }`.
- The prompt asks for:
  - the canonical format per type (see the CONTRACT table);
  - `evidence` = the shortest exact contiguous excerpt from the document that contains the value, copied character for character;
  - if the field isn't present → value null + reason; never infer or compute.
- The system prompt is static (cacheable). The document text goes in the user turn. `prompt_hash = sha256(systemPrompt + schemaJSON + docType)`.
- **Validation in `packages/domain`** (this is the hallucination defense; they test it):
  - `normalizeForMatch(s)` = NFKC, then unify curly quotes and dashes to ASCII, collapse `\s+` → single space, trim.
  - `locateEvidence(rawText, quote)` → `{start,end}|null`. Split the normalised quote into tokens, escape each, join with `\s+`, and run the regex over the NFKC'd raw text. Offsets are into the stored `parsed_text`. Document clearly that we treat whitespace and line wrapping as non-semantic and nothing else (the lease wraps sentences across lines).
  - Evidence not found → **gap**: `value=null`, `gap_reason="Quoted evidence not found verbatim in v{N} text"`. Keep the bogus quote in the run's raw response for debugging, not on the value.
  - The value must be consistent with its evidence, type-aware:
    - string: case-insensitive substring after normalisation;
    - money/number/percent: the numeric value's digits appear in the evidence's digit runs (`5230.29` vs `$5,230.29`; `24` vs `twenty-four (24)`);
    - date: the evidence parses to the same date (support ISO and `Month D, YYYY`).
    - Inconsistent → gap with reason `"Value does not match its evidence"`.
  - Value fails the canonical-format check → gap.
  - Field missing from the LLM output → gap `"Not returned by model"`.

## Carry-over (pure `computeCarryOver(prevValues+latestReviews, newValues, newText)` in domain)
For each new value with `prev` = the same field on `base_version`:
- `previous_value_id = prev.id` whenever prev exists.
- **Unchanged** ⇔ both are non-gaps, `canonical(new.value) === canonical(prev.value)`, and `locateEvidence(newText, prev.evidence) !== null`. This is position-independent, so it survives the whole text shifting.
- Unchanged **and** prev has a latest review → copy it as a new review row with `carried_from_review_id` (corrections carry too), and set `review_status='carried_over'`, `changed=false`.
- Unchanged but never reviewed → `pending`, `changed=false`.
- Otherwise → `pending`, `changed=true`.
- Both gaps → `pending`, `changed = (gap reasons differ)`.
- **Must hold on the fixtures:** v1 approved → upload v2 → `invoice_number`, `issue_date`, `vendor_name` are carried over; `due_date` and `total_amount` are `pending` + `changed`. Write this test against the real `pdftotext`/unpdf output of both fixture PDFs, with fixed (fake) LLM outputs.

## API details
- Implement exactly the routes and shapes in `CONTRACT.md`. Validate responses with the contract schemas in tests.
- ETag: middleware hashes the serialized JSON (or `max(updated_at)` + ids) into a weak ETag and returns 304 on `If-None-Match`.
- Reviews: 409 if the value's version isn't the document's current version or isn't `extracted`. Validate `correctedValue` against the field type → 400.
- CORS isn't needed in compose (same origin via nginx). Enable it for `localhost:5173` in dev only.
- Use structured JSON logs (pino) with `versionId`/`attempt` on every worker line.

## Docker / compose (you own it; one `docker compose up` must do everything)
- Services:
  - `postgres:17` with a healthcheck;
  - `redis:7`;
  - `migrate`: one-shot; runs drizzle migrations, then the **idempotent seed** of v1 of each fixture from `fixtures/documents.json`, using the fixture ids/titles; dedupe by sha and enqueue;
  - `api` (port 3000);
  - `worker`;
  - `web`: nginx serving the built `apps/web/dist` on port 8080, proxying `/api` to `api:3000`. You write `apps/web/nginx.conf` and the Docker stage; the FE agent only owns `apps/web/src`, `index.html`, and the Vite config.
- `api` and `worker` use `depends_on: migrate: condition: service_completed_successfully`, plus `restart: unless-stopped`.
- One multi-stage Dockerfile using `turbo prune --docker` and a pnpm fetch/install cache, with targets `api`, `worker`, `migrate`, `web`.
- `ANTHROPIC_API_KEY` comes from `.env` (commit `.env.example` only). If the key is missing, extraction fails visibly with `last_error="ANTHROPIC_API_KEY is not set"`. Never crash-loop.

## Tests (Vitest; "what's most likely to break")
- **domain unit:**
  - normalise/locate: whitespace, line wraps, curly quotes, a hallucinated quote → null;
  - value/evidence consistency for every field type;
  - the canonical validators;
  - the v1→v2 carry-over test above.
- **worker integration** (real PG + Redis via compose or testcontainers; `FakeExtractor`):
  - the same job twice concurrently → one set of values;
  - a zombie attempt's commit is fenced out;
  - an expired lease → reconciler re-queues → completes;
  - a permanent LLM error → `failed` → retry → `extracted`;
  - `FLUSHALL` while queued/extracting → reconciler → completes;
  - v3 uploaded while v2 is extracting → v2 `superseded`, writes nothing, v3 is based on v1.
- **api:**
  - upload returns 202 within 200 ms with `FakeExtractor` absent (the api can't even import it);
  - identical re-upload → `deduplicated`;
  - review on a non-current version → 409;
  - contract-shape assertions.
- `pnpm turbo test` runs unit tests by default. Integration tests run under `pnpm turbo test:integration` (needs `docker compose up postgres redis`).

## README sections you write (required by the brief)
How to run + what to click first · monorepo layout and why · schema and why · Redis vs Postgres and consistency under failure · open decisions and what you chose (supersede, annotations, polling, carry-over rule, stored text, Node over Bun, Opus 5.5 at low effort) · what was cut · what changes at 10k docs (S3 for blobs, Message Batches API for 50% cost, provider token-bucket limits, `FOR UPDATE SKIP LOCKED` batched reconciler, keyset pagination, Haiku 5.5 if evals hold). Leave a `## Frontend` section for the FE agent to fill in.

## Order of work
1. `packages/contracts` (unblocks FE).
2. db schema + migrations.
3. domain + its tests.
4. extraction.
5. worker claim/commit.
6. reconciler.
7. api.
8. compose + seed.
9. integration tests.
10. README.

Commit after each step, on branch `feat/backend`.
