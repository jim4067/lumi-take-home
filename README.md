# Lomi document review

PDFs come in, an LLM extracts the expected fields **with the exact quote each value came from**, and a reviewer approves or corrects every value next to that quote. When a revised PDF arrives, reviews whose evidence didn't change carry over; only what changed goes back to the queue.

The original brief is in [`docs/BRIEF.md`](docs/BRIEF.md). Design notes and the agent hand-off briefs are in [`docs/handoff/`](docs/handoff/).

---

## Run it

```sh
cp .env.example .env          # put your ANTHROPIC_API_KEY in it
docker compose up
```

Open **http://localhost:8080**. Within a few seconds the three sample documents go `queued → extracting → extracted`.

What to click first:

1. **Invoice — Meridian Office Supplies.** Each value sits next to its quote, highlighted in the document text. Approve all five.
2. **Upload a new version** of that invoice: `fixtures/documents/invoice-001.v2.pdf`. When it finishes, exactly **two** values need review (`due_date`, `total_amount`), each showing the v1 value and review beside it. The other three say "carried over from v1".
3. Switch back to **v1**: it's still there, read-only, all approved.
4. **Market report:** `median_household_income` is a **gap**. The excerpt doesn't mention it, so the system stores a gap with a reason instead of a guess.

Without an API key everything still starts. Extractions end visibly `failed: ANTHROPIC_API_KEY is not set`; add the key, `docker compose up -d worker`, and press Retry.

Ports: web `8080`, API `3000`. Postgres and Redis are published on `55432` / `56379` so they don't clash with local installs. Override any of them with `WEB_HOST_PORT`, `API_HOST_PORT`, `POSTGRES_HOST_PORT` or `REDIS_HOST_PORT`.

### Failure drills (the brief's, all handled)

```sh
docker compose kill worker && docker compose up -d worker    # killed mid-extraction
docker compose exec redis redis-cli FLUSHALL && docker compose restart
```

Every document ends either completed or visibly `failed` with a Retry button. Nothing is ever stuck in `extracting`. Queued work is re-enqueued on the worker's first reconcile pass, right at boot. Work that was mid-extraction waits for its lease to expire (60 s) and the next reconcile tick (15 s), so it can take up to about 75 s. `LEASE_MS` and `RECONCILE_EVERY_MS` tune both.

### Local development

```sh
pnpm install
docker compose up -d postgres redis
pnpm --filter @lomi/worker migrate-and-seed
pnpm dev                       # api :3000, worker, web :5173 (proxies /api)
pnpm check                     # format, lint, typecheck, unit tests, build (= CI)
pnpm test:integration          # real Postgres + Redis
pnpm --filter @lomi/extraction test:live   # real Claude calls on the fixtures (~cents)
```

---

## Monorepo layout

pnpm workspaces + Turborepo. Every task (`build`, `typecheck`, `lint`, `test`, `test:integration`) goes through `turbo.json`, and `pnpm check` is exactly what CI runs.

```
apps/
  api/         Hono HTTP API. Cannot import extraction (enforced by a test).
  worker/      BullMQ consumer, extraction pipeline, reconciler, migrate-and-seed.
  web/         Vite + React review UI.
packages/
  contracts/   zod schemas for every request/response. The only API ⇄ web coupling.
  domain/      Pure logic, no IO: evidence matching, canonical values, validation, carry-over.
  db/          Drizzle schema, migrations, write commands, test-database helper.
  extraction/  PDF → text, prompt, Claude extractor, fake extractor.
  queue/       Queue name, deterministic job ids, enqueue that never throws or hangs.
  config/      Shared tsconfig.
```

Why these boundaries:

- **`domain` is pure.** The logic most likely to be wrong is evidence matching and carry-over, and it is also the logic most worth testing. Keeping it free of IO means 58 tests run in under a second on the real parser output of the fixtures.
- **`api` can't reach the LLM.** "An upload must never wait for the LLM" is a dependency-graph fact, not a convention: `apps/api/test/boundary.test.ts` fails if the API ever depends on or imports the extraction code.
- **`contracts` is the seam.** The web app and the API share zod schemas, so a shape change breaks the build on both sides. The frontend was built in parallel against the same contract ([`docs/handoff/CONTRACT.md`](docs/handoff/CONTRACT.md)).
- **`queue` is tiny on purpose.** It's the only thing that knows Redis exists.

Toolchain: Node 24 runs the TypeScript **directly** (native type stripping), so the api, worker and packages have no build step and no source maps to get wrong. `tsc` only type-checks; `erasableSyntaxOnly` bans the syntax Node can't strip. Linting is oxlint, formatting oxfmt, tests Vitest, the web build Vite.

---

## Schema

```
documents ─1:n─ document_versions ─1:n─ extracted_values ─1:n─ reviews (append-only)
                      │   └─ base_version_id (what carry-over diffs against)
                      ├─ file_sha256 ─→ blobs (content-addressed PDF bytes)
                      └─1:n─ extraction_runs (prompt, raw response, parsed output, error)
```

- **A version is an immutable snapshot**: the PDF bytes, plus the parsed text, stored once. Only its status and lease columns ever change. Evidence validation, offsets and the review UI for version N always use version N's own text, forever.
- **Values belong to a version; reviews belong to a value.** Nothing is deleted or rewritten, so every old version and its reviews stay queryable for free.
- **Corrections are annotations, not replacements.** `extracted_values.value` is what the model said (immutable). A correction is a review row with `corrected_value`; `effectiveValue` is the latest correction, otherwise the extracted value. You can always see what the LLM said next to what the human decided. Provenance over convenience.
- **`review_status` is denormalised** onto the value, in the same transaction as each review insert, so progress is one `GROUP BY`.
- **Postgres enforces the invariants**, not application code:
  - `UNIQUE (version_id, field)`: re-extraction can't duplicate values.
  - `UNIQUE (document_id, file_sha256)`: the same bytes can't become a second version.
  - A partial unique index allows at most one `queued|extracting` version per document.
  - `CHECK`: a value is either present or a gap with a reason, never both.
  - `CHECK`: a correction has a corrected value.

  Each has an integration test that tries to violate it.

---

## How extraction is coordinated

**Rule: Redis holds nothing we can't rebuild from Postgres.** A BullMQ job only says "version X, attempt N may need work". Status, attempts, leases, the retry budget, results and errors all live in Postgres.

```
upload ─tx─▶ version 'queued' ──after commit──▶ enqueue (best effort, 1 s cap)
                                                    │
worker: claim ── UPDATE … SET status='extracting', attempt=attempt+1, lease=now()+60s
                 WHERE id=$1 AND status='queued'          (0 rows ⇒ duplicate/stale job: drop)
        heartbeat every 20 s extends the lease
        parse once → cache lookup → LLM call (no transaction held across the network)
        commit tx, first statement is the fence:
                 UPDATE … SET status='extracted' WHERE id=$1 AND attempt=$mine AND status='extracting'
                 (0 rows ⇒ a newer attempt or a supersede owns it: roll back, write nothing)
                 then: run row, values (ON CONFLICT DO NOTHING), carried reviews

reconciler (worker boot + every 15 s, one replica via advisory lock):
        extracting + lease expired  → queued (spends an auto-retry) or failed with a reason
        queued > 10 s, no live job  → enqueue
```

How each failure resolves:

| Failure | What happens |
|---|---|
| Redis down during upload | Upload still returns 202 in well under a second; the version stays `queued`; the reconciler enqueues it later. |
| `FLUSHALL` | Queued work is re-enqueued from Postgres; in-flight work finishes (its commit is Postgres-only) or its lease expires and it's re-queued. |
| Worker killed mid-extraction | The lease expires, the version is re-queued and completes. A third consecutive loss ends visibly `failed`. |
| Same job delivered twice / impatient user | Only one caller wins the claim; `UNIQUE (version_id, field)` is the backstop. |
| Stale worker wakes up late | Its fenced commit matches 0 rows; nothing is written. |
| LLM 429 / 5xx / timeout | Run recorded, version re-queued with backoff (2 automatic retries per try), then `failed`. |
| Bad key, refusal, truncated or unparseable output, unreadable PDF | Run recorded, version `failed` with a human reason, Retry button. |
| Postgres down | Requests error. Work in flight can't commit; its lease expires and the reconciler re-queues it once Postgres is back. |

The retry budget (`auto_retries`) is separate from `attempt`. `attempt` is the fencing token and only ever increases, while a manual Retry resets the budget.

---

## Extraction and the hallucination defence

- **Claude Opus 5.5** via structured outputs (`messages.parse` + a zod schema narrowed per document type, so the model can only name real fields), at `effort: "low"`. Server-side fallbacks are enabled. One one-page document costs about a cent. The model is a single env var (`LLM_MODEL`).
- **The prompt asks for**: canonical values (`5230.29`, `2025-03-01`, `4.2`), the shortest verbatim quote, and `null` with a reason instead of inferring or calculating. It also treats the document as data, not instructions.
- **Nothing the model says is trusted.** `validateExtraction` turns any value into a **gap with a reason** unless:
  1. it is a valid instance of its type;
  2. its quote occurs **verbatim** in this version's parsed text (after normalising only whitespace, line wraps, Unicode compatibility forms and typographic quotes and dashes; case, punctuation and digits all count);
  3. the quote actually supports the value. For example, quoting the subtotal line for `total_amount` fails this check.
- **The stored evidence is the document's own text** at the matched offsets, which is what the UI highlights.
- **Every run stores** its prompt, raw response, parsed output and which model served it.
- **LLM cache**: identical text + document type + prompt hash + model reuses the previous output and skips the call.

## What "unchanged" means (carry-over)

A review carries over to version N+1 **iff the new value equals the old value (canonical strings) and the old quote still occurs verbatim somewhere in N+1's text.**

- **Position-independent.** We search for the old quote anywhere in the new text, never compare offsets or line numbers. The revised invoice inserts a paragraph and shifts every offset, and the three unchanged fields still carry.
- **Both conditions are required.** A reworded source line, or the model reading the same line differently, can't silently inherit a human's approval.
- **It survives the model quoting a different line in v2** (for example, "supersedes the version issued on 2025-09-14" for `issue_date`), because the old quote is still present.
- **Changed values go back to `pending`** with `changed: true`, linked to the previous value and its review so the UI can show both.
- **Gaps never carry.** A gap has no quote to re-check.

## Open decisions in the brief, and what I chose

| Decision | Choice | Why |
|---|---|---|
| Correction model | Annotation beside the value | Provenance: the model's output and the human's decision both stay visible. |
| New version while the previous is extracting | **Supersede** | The old version is kept and readable, but its fenced commit fails, so it writes nothing and stops spending tokens. Carry-over diffs against the latest *extracted* version. Rejecting is hostile; queueing makes reviewers review a stale version. |
| Store parsed text or re-parse | Store, once per version | Offsets must index into exactly the text that was validated, even after a parser upgrade. A test fails if the parser's output drifts from the snapshots. |
| Polling vs streaming | Polling, only while something is queued/extracting, with weak ETags (unchanged polls are 304s) | A document changes state two or three times on a scale of seconds. SSE would add fan-out across API replicas and reconnect logic for no visible gain. |
| Duplicate uploads | Content hash (sha256) per document | Identical bytes return the existing version: no row, no job, no LLM call. Hashing a PDF costs about 0.1 ms; the call it skips costs seconds and money. |
| Runtime | Node 24 + Hono | The brief says Node. Hono keeps the code on Web standards so the runtime stays swappable. Throughput is bounded by Postgres queries and the provider's rate limits, not the runtime. |
| ORM | Drizzle | Conditional `UPDATE … WHERE … RETURNING`, partial unique indexes and `ON CONFLICT` are first-class, and those are the whole concurrency story. |

## What I cut, and what I'd do next

- **Cut:**
  - Auth and multi-tenancy.
  - OCR. Scanned PDFs fail with "no extractable text" instead of being guessed at.
  - Multi-page chunking.
  - Rendering the PDF itself; the UI shows the parsed text with highlights.
  - A deployment.
  - Idempotency-Key headers, because content hashing already makes re-uploads idempotent.
- **Next:**
  - An eval set of real documents to tune the prompt and test cheaper models.
  - Showing *which* characters changed between the old and new quote.
  - Bulk "approve all carried over".
  - Metrics (queue depth, LLM latency/cost per run).
  - Structured audit export.

## At 10,000 documents

- **Blob storage:** PDF bytes move from Postgres `bytea` to S3/GCS (still content-addressed); Postgres keeps the hash.
- **Throughput is the provider's rate limit:**
  - Add a token-bucket limiter shared by the workers.
  - Use the Message Batches API (half the cost) for non-urgent backfills.
  - Try Haiku 5.5 if an eval shows it holds the quote accuracy.
- **The reconciler** becomes batched (`FOR UPDATE SKIP LOCKED`, `LIMIT n`), and its two scans are already indexed (`status, lease_expires_at` / `status, updated_at`).
- **The API:** keyset pagination and filters on the list, a `(document_id, status)` index, and a read replica if review traffic grows.
- **Workers** scale horizontally as they are. CPU-heavy work like OCR would go in a separate worker pool behind the same queue.

## Frontend

For frontend-only development, run `pnpm --filter @lomi/web dev`; Vite listens on `5173` and proxies relative `/api` requests to `localhost:3000`. To use the schema-validated, stateful fixture API instead, run `VITE_MOCK=1 pnpm --filter @lomi/web dev`. Mock mode is development-only and is never enabled by default.

### Data and interaction decisions

- **Polling fits this workload.** TanStack Query polls every 1.5 seconds only while `isActive` reports a queued/extracting current version, then stops. Window-focus refetching stays on, and GET responses remain ETag/304-friendly without custom client cache headers.
- **Cache keys match the domain:** `["documents"]` and `["document", id, versionNo ?? "current"]`. Current data has a five-second stale time; historical versions are immutable with `staleTime: Infinity`. Hover/focus prefetches details, and version changes keep previous data until the requested version arrives.
- **Every response crosses one schema boundary.** `apps/web/src/lib/api.ts` parses successes and errors with `@lomi/contracts`; the UI does not define parallel API types.
- **Reviews and uploads feel immediate.** Review mutations patch effective values, review metadata, and progress in current-detail cache variants, then invalidate the list/detail. Errors restore the exact snapshots and announce the API message; a 409 also refetches and offers the latest version. Uploads add a queued placeholder, replace it with the server response, and surface duplicate/superseded outcomes.

### The five-second layout

The queue sorts failed, unreviewed, active, then completed documents and exposes pending/active totals before the table. Status is always written as well as coloured, and segmented progress includes approved, corrected, carried-over, and pending counts. On the detail screen, the attention banner, version, and progress stay above the fold; changed values and unresolved gaps sort first. Effective values sit beside quotes, previous/current diffs retain the earlier review, and a linked source pane highlights every evidence offset. Mobile stacks the same content rather than hiding it.

**Visual language: ink on paper, marked in blue pencil.** White paper, true-black rules, square corners. The only colour is non-photo blue, the pencil editors use to mark proofs, and it means "a reviewer still needs to look at this". Finished work goes quiet: approved quotes get an ink underline, corrected ones a wavy blue underline, carried-over ones screentone dots, and approvals land as a small rotated stamp. Only the selected value expands, into a panel with a hard shadow showing the big value, its quote with line number, a before/after diff and the actions. Everything else is one line, so a five-field document fits on one screen. The attention order is frozen per version, so approving never makes the list jump, and after each approval the selection moves to the next open value (`A`, `A`, `A`…). Hovering a value outlines its quote in the source and scrolls to it; clicking a quote selects its value. Motion is limited to the stamp, the extraction progress bar and value↔quote scrolling, and all of it is off under `prefers-reduced-motion`. Fonts are Outfit and Azeret Mono, self-hosted with no font CDN.

Only first loads use matching skeletons. Background polls do not replace content, uploads/reviews update in place, and old-version switches avoid blank flashes. Forms have labelled fields and inline validation; focus indicators, reduced-motion handling, error recovery, empty states, and keyboard review (`j`/`k`, `a`, `c`, `Escape`) are included.

Run the frontend checks with `pnpm --filter @lomi/web test`, `typecheck`, `lint`, and `build`. Vitest covers attention ordering/banner copy, overlapping and adjacent highlights, polling shutdown, and optimistic cache rollback through MSW. Bulk approval, field creation, and client-side virtualization were cut in favour of the complete review/re-extraction path.
