#!/usr/bin/env bash
# Drill 1: kill the worker mid-extraction.
# Expect: the version is never stuck. Its lease expires, the reconciler re-queues it, a new
# worker finishes it as a later attempt, and there are no duplicate values.
# Faster with docker-compose.demo.yml (10 s lease); with defaults allow ~2 minutes.
source "$(dirname "$0")/lib/common.sh"

step "Upload a fresh invoice (unique text, so a real LLM call is needed)"
unique_invoice "$TMP/kill.pdf"
DOC=$(upload_new invoice "$TMP/kill.pdf" "Drill 1: worker killed mid-extraction")
info "document $DOC"

step "Wait until a worker has claimed it, then kill the worker"
s=$(wait_status "$DOC" 1 "extracting|extracted|failed" 30) || true
check "caught it mid-extraction" eq "$s" extracting
dc kill worker >/dev/null 2>&1
info "worker killed (SIGKILL) at attempt $(ver "$DOC" 1 attempt)"
sleep 2
check "still 'extracting' with nobody working on it" eq "$(ver "$DOC" 1 status)" extracting

step "Start a fresh worker and wait for recovery"
dc up -d worker >/dev/null 2>&1
s=$(wait_status "$DOC" 1 "extracted|failed" 180) || true
check "recovered to 'extracted'" eq "$s" extracted
check "finished by a later attempt (the dead one was fenced out)" ge "$(ver "$DOC" 1 attempt)" 2

VID=$(ver "$DOC" 1 id)
check "exactly 5 values, one per field" eq \
  "$(q "select count(*)||'/'||count(distinct field) from extracted_values where version_id='$VID'")" "5/5"
check "exactly 1 successful extraction run" eq \
  "$(q "select count(*) from extraction_runs where version_id='$VID' and status='succeeded'")" 1
info "worker log: $(dc logs --no-log-prefix worker --since 5m 2>/dev/null | grep -E '"reconciled"|"claimed"' | grep -c . ) claim/reconcile lines (docker compose logs worker)"

finish "worker kill: recovered, no duplicates"
