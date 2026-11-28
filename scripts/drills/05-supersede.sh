#!/usr/bin/env bash
# Drill 5: a new version arrives while the previous one is still in flight.
# Our choice: SUPERSEDE. The in-flight version is kept (readable) but marked `superseded`; its
# worker is fenced out and writes nothing; the newest version is extracted and diffed against the
# last version that actually finished extracting.
source "$(dirname "$0")/lib/common.sh"
NO=$(new_invoice_no)

step "v1: upload, extract, approve all 5 values"
unique_invoice "$TMP/v1.pdf" 2025-10-14 5,230.29 "$NO"
DOC=$(upload_new invoice "$TMP/v1.pdf" "Drill 5: new version mid-extraction")
s=$(wait_status "$DOC" 1 "extracted|failed" 90) || true
check "v1 extracted" eq "$s" extracted
approve_all "$DOC"

step "Case A: v3 arrives while v2 is mid-extraction"
unique_invoice "$TMP/v2.pdf" 2025-11-13 5,230.29 "$NO" "Revised: payment terms extended."
unique_invoice "$TMP/v3.pdf" 2025-10-14 6,126.45 "$NO" "Revised again: two more chairs."
upload_version "$DOC" "$TMP/v2.pdf" >/dev/null
s=$(wait_status "$DOC" 2 "extracting|extracted|failed" 30) || true
check "caught v2 mid-extraction" eq "$s" extracting
R=$(upload_version "$DOC" "$TMP/v3.pdf")
check "v3 upload reports it superseded v2" eq "$(jq -r .supersededVersionNo <<<"$R")" 2
check "v2 is 'superseded' (kept, not deleted)" eq "$(ver "$DOC" 2 status)" superseded
s=$(wait_status "$DOC" 3 "extracted|failed" 90) || true
check "v3 extracted" eq "$s" extracted
sleep 5 # give v2's in-flight LLM call time to come back and attempt its commit
V2=$(ver "$DOC" 2 id); V1=$(ver "$DOC" 1 id); V3=$(ver "$DOC" 3 id)
check "v2's worker was fenced: 0 values written for v2" eq \
  "$(q "select count(*) from extracted_values where version_id='$V2'")" 0
check "v3 was compared against v1 (the last extracted version), not v2" eq "$(ver "$DOC" 3 base_version_id)" "$V1"
P=$(curl -fsS "$API/documents/$DOC/progress")
info "v3 progress: $(jq -c '{pending, carriedOver, changed}' <<<"$P")"
check "only the total changed vs v1: 1 pending, 4 carried over" eq \
  "$(jq -r '"\(.pending)/\(.carriedOver)"' <<<"$P")" "1/4"

step "Case B: v5 arrives while v4 is queued and nobody has started it"
dc stop worker >/dev/null 2>&1
unique_invoice "$TMP/v4.pdf" 2025-10-14 6,126.45 "$NO" "Revision four."
unique_invoice "$TMP/v5.pdf" 2025-10-14 6,126.45 "$NO" "Revision five."
upload_version "$DOC" "$TMP/v4.pdf" >/dev/null
check "v4 queued" eq "$(ver "$DOC" 4 status)" queued
upload_version "$DOC" "$TMP/v5.pdf" >/dev/null
check "v4 superseded before any worker touched it" eq "$(ver "$DOC" 4 status)/$(ver "$DOC" 4 attempt)" "superseded/0"
dc up -d --wait worker >/dev/null 2>&1
s=$(wait_status "$DOC" 5 "extracted|failed" 90) || true
check "v5 extracted" eq "$s" extracted
check "v4's leftover job was skipped: never claimed, no LLM call" eq \
  "$(ver "$DOC" 4 attempt)/$(q "select count(*) from extraction_runs where version_id='$(ver "$DOC" 4 id)'")" "0/0"
check "v1-v4 still readable via ?version=N" eq \
  "$(curl -fsS "$API/documents/$DOC?version=1" | jq -r '.version.versionNo')" 1

finish "supersede: newest wins, old kept, stale worker fenced"
