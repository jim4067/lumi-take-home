#!/usr/bin/env bash
# Drill 6: the brief's headline. Approve the fixture invoice v1, upload the fixture v2.
# Expect: exactly the 2 changed fields (due_date, total_amount) come back as pending, each with
# v1's value beside it; the other 3 carry their approval over, even though v2 adds a paragraph
# that shifts every line of the text.
source "$(dirname "$0")/lib/common.sh"

step "Upload a copy of fixtures/documents/invoice-001.pdf as a new document (same text)"
fixture_copy invoice-001.pdf "$TMP/v1.pdf"
fixture_copy invoice-001.v2.pdf "$TMP/v2.pdf"
DOC=$(upload_new invoice "$TMP/v1.pdf" "Drill 6: revised invoice carry-over")
s=$(wait_status "$DOC" 1 "extracted|failed" 90) || true
check "v1 extracted" eq "$s" extracted
approve_all "$DOC"
check "v1 fully approved" eq "$(curl -fsS "$API/documents/$DOC/progress" | jq -r '"\(.approved)/\(.total)"')" "5/5"

step "Upload fixtures/documents/invoice-001.v2.pdf as version 2"
upload_version "$DOC" "$TMP/v2.pdf" >/dev/null
s=$(wait_status "$DOC" 2 "extracted|failed" 90) || true
check "v2 extracted" eq "$s" extracted

D=$(curl -fsS "$API/documents/$DOC")
jq -r '.values[] | "  \(.field | . + " " * (16 - length)) \(.reviewStatus | . + " " * (13 - length)) \(.value)\(if .changed then "   (v1: \(.previous.value))" else "" end)"' <<<"$D"
check "pending = exactly the changed fields" eq \
  "$(jq -r '[.values[] | select(.reviewStatus == "pending") | .field] | sort | join(",")' <<<"$D")" "due_date,total_amount"
check "carried over = the unchanged three" eq \
  "$(jq -r '[.values[] | select(.reviewStatus == "carried_over") | .field] | sort | join(",")' <<<"$D")" \
  "invoice_number,issue_date,vendor_name"
check "changed values show v1's value beside them" eq \
  "$(jq -r '[.values[] | select(.changed) | .previous.value] | sort | join(",")' <<<"$D")" "2025-10-14,5230.29"

step "v1 stays readable, and is frozen"
check "v1 still has its 5 approved values" eq \
  "$(curl -fsS "$API/documents/$DOC?version=1" | jq -r '[.values[] | select(.reviewStatus == "approved")] | length')" 5
V1VAL=$(curl -fsS "$API/documents/$DOC?version=1" | jq -r '.values[0].id')
check "reviewing a v1 value is refused (409 not_current)" eq "$(curl -sS -o /dev/null -w '%{http_code}' \
  -X POST "$API/values/$V1VAL/review" -H 'content-type: application/json' -d '{"action":"approve"}')" 409

finish "revision: 2 to re-review, 3 carried over"
