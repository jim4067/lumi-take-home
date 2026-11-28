#!/usr/bin/env bash
# Drill 2: FLUSHALL Redis and restart the whole stack (the brief's exact drill).
# Expect: every value, review, status and run outcome is unchanged (none of it lived in Redis),
# and a document that was waiting in the queue still gets extracted.
source "$(dirname "$0")/lib/common.sh"

# Fingerprint of everything a user can see, excluding one document id (the one we add below).
snapshot() {
  q "select md5(coalesce(string_agg(x, ',' order by x), '')) from (
       select v.id || ':' || v.status as x from document_versions v where v.document_id <> '$1'
       union all select e.id || ':' || coalesce(e.value, '-') || ':' || e.review_status
         from extracted_values e join document_versions v on v.id = e.version_id where v.document_id <> '$1'
       union all select r.id::text from reviews r join extracted_values e on e.id = r.value_id
         join document_versions v on v.id = e.version_id where v.document_id <> '$1'
       union all select x.id || ':' || x.status from extraction_runs x
         join document_versions v on v.id = x.version_id where v.document_id <> '$1') t"
}

step "Record what users can see right now"
BEFORE=$(snapshot none)
info "$(q "select count(*) from extracted_values") values, $(q "select count(*) from reviews") reviews, fingerprint $BEFORE"

step "Stop the worker and upload a document, so a job is waiting in Redis"
dc stop worker >/dev/null 2>&1
unique_invoice "$TMP/flush.pdf"
DOC=$(upload_new invoice "$TMP/flush.pdf" "Drill 2: queued during a Redis flush")
check "upload accepted and queued" eq "$(ver "$DOC" 1 status)" queued
info "redis keys before flush: $(dc exec -T redis redis-cli dbsize)"

step "FLUSHALL, then docker compose restart"
dc exec -T redis redis-cli flushall >/dev/null
check "redis is empty" eq "$(dc exec -T redis redis-cli dbsize | tr -d '\r')" 0
dc restart >/dev/null 2>&1
dc up -d --wait api worker >/dev/null 2>&1

step "Check nothing was lost and the queued document recovers"
check "values, reviews, statuses and runs unchanged" eq "$(snapshot "$DOC")" "$BEFORE"
s=$(wait_status "$DOC" 1 "extracted|failed" 120) || true
check "the job lost in the flush was re-created and extracted" eq "$s" extracted
info "worker log: $(dc logs --no-log-prefix worker --since 3m 2>/dev/null | grep '"reconciled"' | tail -1 | jq -c '{enqueued, leaseRequeued}' 2>/dev/null)"

finish "redis flush: nothing lost, nothing stuck"
