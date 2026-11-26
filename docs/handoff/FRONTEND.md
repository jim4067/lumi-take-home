# Frontend agent brief

You own `apps/web/src/**`, `apps/web/index.html`, `apps/web/vite.config.ts`, and the web app's own `package.json` dependencies. Don't edit `packages/*`, other apps, compose, or Dockerfiles; ask the BE side instead. Read first: `docs/BRIEF.md` §4 (the official UI requirements), `docs/handoff/CONTRACT.md` (the API and types you consume), and `fixtures/`.
**Deadline: Sat 28 Nov 2026 23:59 UTC.**

## Stack (decided)
- Toolchain: **Vite 8 (Rolldown)**, **oxlint** (`apps/web/.oxlintrc.json` extends the root config), **oxfmt** (`pnpm format` at the root), **Vitest**. No eslint or prettier.
- **Vite + React + TypeScript**, **TanStack Query v5**, **TanStack Router** (or React Router if it's faster for you; just be consistent), **Tailwind** (+ shadcn/ui primitives if you like).
- Types and runtime validation come from `@lomi/contracts` (`workspace:*`). Parse every response with the contract schema in a single `api.ts` fetch wrapper. Never hand-write API types.
- Dev: `vite.config.ts` proxies `/api` → `http://localhost:3000`. Production: nginx serves `dist/` with the same `/api` proxy (BE owns that config). Use only relative `/api/...` URLs.
- If the API isn't ready yet, mock with **MSW** handlers built from the contract schemas and the acceptance-scenario data. Keep them under `src/mocks/` and enable them only with `VITE_MOCK=1`.

## The product bar
"A reviewer should understand what needs their attention within five seconds of opening the page." The UX must never be bad: no full-page spinners, no layout jumps, every action feels instant.

## Data fetching rules (be ready to defend these in the interview)
- **Polling, not SSE/WebSockets.** A document changes state 2–3 times, on a scale of seconds. Explain this in the README `## Frontend` section.
  - `refetchInterval: (q) => anyActive(q.state.data) ? 1500 : false`, using `isActive` from contracts. Polling stops by itself once nothing is queued or extracting.
  - The server sends ETags, so idle polls are cheap 304s.
  - Also keep `refetchOnWindowFocus: true` (the default).
- Query keys:
  - `['documents']`
  - `['document', id, versionNo ?? 'current']`
  - `['progress', id, versionNo ?? 'current']` (or derive progress from the detail response and skip this query)
- `staleTime` around 5 s by default. Old (non-current) versions are immutable: `staleTime: Infinity`.
- **Prefetch** the document detail on list-row hover/focus (`queryClient.prefetchQuery`), so opening it is instant.
- `placeholderData: keepPreviousData` when switching versions, so there's no blank flash.
- **Optimistic mutations:**
  - Review (approve/correct): `onMutate` patches the value in the detail cache (reviewStatus, effectiveValue, latestReview) and bumps progress counts. Roll back `onError` with a toast; invalidate `['documents']` and the detail `onSettled`.
  - Upload: insert a placeholder row with status `queued` immediately, then replace it with the server's response. If `deduplicated: true`, show a toast ("Already uploaded — no re-extraction needed") and focus the existing doc.
  - New version: if `supersededVersionNo` is set, toast "v{n} was still extracting and was superseded".
- Errors: render `ApiError.message`. A 409 on review means "This version is no longer current". Refetch and show the new version banner.

## Screens

### 1. Document list (`/`)
- Table/cards with: title, type badge, **current version** (`v2`), **status chip** (queued, extracting (animated), extracted, failed (red, with a Retry button), superseded), and a **progress bar** with counts (approved / corrected / carried over / pending). The list's sort puts docs that need attention first: failed, then pending > 0, then active, then done.
- "Upload document" uses a type select + file input (drag-and-drop is a nice touch). "New version" is a per-row action or lives on the detail page.
- Skeleton rows on first load only. After that, background refetches never show loaders.

### 2. Document detail (`/documents/:id?version=N`)
Two columns on desktop, stacked on mobile.
- **Header:** title, version switcher (v1, v2…; old versions are labelled "read-only"), status chip, progress summary.
  - **Attention banner:** "2 values changed since v1 need review · 1 gap" or "All 5 values reviewed ✓".
  - While queued/extracting: an inline status with an elapsed timer. Failed: `lastError` + Retry.
- **Left: values list**, sorted by attention: `changed && pending` → gaps → other pending → corrected → approved → carried_over. Each value card shows:
  - field label (humanised), effective value formatted by `fieldType` (money `$5,230.29`, percent `4.2%`, date `Sep 14, 2025`), and a reviewStatus chip;
  - **the evidence quote right beside/below the value**, in a monospace blockquote;
  - **Gap:** clearly styled (amber), "No value" + `gapReason`; never hidden. The reviewer can still Correct (supply a value) or Approve (confirm absent);
  - **Corrected:** show the effective value, with the original extracted value struck through beside it, plus the note;
  - **Carried over:** muted style + "Carried over from v{carriedFromVersionNo}" + the carried review;
  - **Changed:** a "Changed since v{previous.versionNo}" diff block showing the previous effective value, the previous evidence, and the previous review (who/what), next to the new one;
  - actions: **Approve** and **Correct** (inline form: value input validated per fieldType, optional note, Save/Cancel). Hide actions on non-current versions.
- **Right: document text** (`version.parsedText`) in a scrollable `<pre>` with **every evidence span highlighted** (`evidenceStart`/`evidenceEnd`). Hovering or selecting a value card scrolls to and emphasises its span; clicking a highlight selects its card. Build the highlights by splitting the text at sorted offsets. Don't use `dangerouslySetInnerHTML`.
- **Keyboard:** `j`/`k` move the selection, `a` approves, `c` opens correct, `Esc` cancels. Show a small shortcut hint.

## Accessibility and polish
- Status is never conveyed by colour alone (chip text + icon). Buttons have visible focus states. Forms have labels. `aria-live="polite"` on the status chip and banner.
- Money/number formatting via `Intl.NumberFormat`; dates via `Intl.DateTimeFormat` with `timeZone: 'UTC'` (canonical values are plain dates).

## Tests (Vitest + Testing Library; keep them few and high-value)
- Attention sort order and the banner text for the v2 scenario (pure function).
- Highlight splitting with overlapping/adjacent offsets.
- Optimistic review updates the cache and rolls back on error (MSW).
- `refetchInterval` returns `false` when nothing is active.

## Acceptance (same as CONTRACT.md)
Seeded docs appear and move from queued to extracted without a manual refresh. Approve all invoice values. Upload `invoice-001.v2.pdf` as a new version. The detail page opens on v2 with the banner "2 values changed since v1 need review"; `due_date` and `total_amount` are at the top, each showing its v1 value and review; the other 3 show "Carried over from v1". Switching to v1 shows all approved, read-only.

## Deliverables
- Write the `## Frontend` section in the root README: polling rationale, caching/optimistic strategy, the five-second layout decisions, and what you cut.
- Work on branch `feat/frontend` and commit in small steps.
