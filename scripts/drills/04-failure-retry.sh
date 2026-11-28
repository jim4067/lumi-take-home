#!/usr/bin/env bash
# Drill 4: the LLM call fails.
# Expect: a failure is a state, not an exception: the version shows `failed` with a readable
# reason, the failed run is recorded, and Retry completes it once the cause is fixed.
source "$(dirname "$0")/lib/common.sh"

step "Restart the worker with a broken API key"
ANTHROPIC_API_KEY=sk-ant-drill-invalid-key dc up -d --wait worker >/dev/null 2>&1

step "Upload a document"
unique_invoice "$TMP/fail.pdf"
DOC=$(upload_new invoice "$TMP/fail.pdf" "Drill 4: LLM failure, then retry")
s=$(wait_status "$DOC" 1 "failed|extracted" 90) || true
check "visibly failed (not stuck, not crashed)" eq "$s" failed
info "reason shown to the user: $(ver "$DOC" 1 last_error)"
VID=$(ver "$DOC" 1 id)
check "the failed run is recorded with its error" ge \
  "$(q "select count(*) from extraction_runs where version_id='$VID' and status='failed' and error is not null")" 1

step "Fix the key (restart the worker with .env), then press Retry"
dc up -d --wait worker >/dev/null 2>&1
check "retry accepted (202)" eq "$(curl -sS -o /dev/null -w '%{http_code}' -X POST "$API/documents/$DOC/retry")" 202
s=$(wait_status "$DOC" 1 "extracted|failed" 90) || true
check "extracted after retry" eq "$s" extracted
check "history kept: failed run(s) and 1 successful run" eq \
  "$(q "select count(*) filter (where status='succeeded') from extraction_runs where version_id='$VID'")" 1
check "5 values" eq "$(q "select count(*) from extracted_values where version_id='$VID'")" 5

finish "failure is a state: failed -> retry -> extracted"
