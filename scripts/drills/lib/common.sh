# Shared helpers for the failure drills. Sourced, not executed.
# Requires: docker compose stack running (`docker compose up`), curl, jq, node.
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../../.." && pwd)"
cd "$ROOT"
API="${API:-http://localhost:8080/api}"
TMP="$(mktemp -d)"
trap 'rm -rf "$TMP"' EXIT

# An exported-but-empty ANTHROPIC_API_KEY in the shell would override .env inside compose.
if [ -z "${ANTHROPIC_API_KEY:-}" ]; then unset ANTHROPIC_API_KEY; fi

B=$'\e[1m'; G=$'\e[32m'; R=$'\e[31m'; D=$'\e[2m'; N=$'\e[0m'
FAILS=0
step() { printf '%s▸ %s%s\n' "$B" "$*" "$N"; }
info() { printf '  %s%s%s\n' "$D" "$*" "$N"; }
check() { # check "description" <command...>
  local desc=$1; shift
  if "$@"; then printf '  %s✔ %s%s\n' "$G" "$desc" "$N"; else printf '  %s✘ %s%s\n' "$R" "$desc" "$N"; FAILS=$((FAILS + 1)); fi
}
eq() { [ "$1" = "$2" ] || { info "expected '$2', got '$1'"; return 1; }; }
ge() { [ "$1" -ge "$2" ] || { info "expected >= $2, got $1"; return 1; }; }
finish() {
  if [ "$FAILS" -eq 0 ]; then printf '\n%s%sPASS%s %s\n' "$B" "$G" "$N" "$1"
  else printf '\n%s%sFAIL%s %s (%d check(s) failed)\n' "$B" "$R" "$N" "$1" "$FAILS"; exit 1; fi
}

# Drills run the stack with the short demo timings (10 s lease) unless COMPOSE_FILE says otherwise.
export COMPOSE_FILE="${COMPOSE_FILE:-docker-compose.yml:docker-compose.demo.yml}"
dc() { docker compose "$@"; }
q() { dc exec -T postgres psql -U lomi -d lomi -Atq -c "$1"; } # one SQL query, unaligned output

# A one-page invoice PDF whose text is unique (fresh invoice number), so dedupe and the LLM cache
# can't skip the real extraction. Usage: unique_invoice OUT [due_date] [total] [invoice_no] [note]
new_invoice_no() { echo "INV-DRILL-$(date +%s)-$RANDOM"; }
unique_invoice() {
  local out=$1 due=${2:-2025-10-14} total=${3:-5,230.29} n=${4:-$(new_invoice_no)} note=${5:-}
  node scripts/drills/lib/make-pdf.mjs \
    "DRILL OFFICE SUPPLIES LLC" "482 Commerce Way, Suite 210" "" "INVOICE" "" \
    "Invoice Number: $n" "Issue Date: 2025-09-14" "Due Date: $due" "Payment Terms: Net 30" "" \
    "Bill To: Lomi Labs Inc." "" "Standing desk, model SD-400   4   \$589.00   \$2,356.00" \
    "Total Due: \$$total" "" "$note" >"$out"
}
# A fixture with a random trailing comment: new file hash, identical text.
fixture_copy() { cp "fixtures/documents/$1" "$2"; printf '\n%%drill-%s\n' "$RANDOM$RANDOM" >>"$2"; }

upload_new() { # upload_new TYPE FILE [TITLE] -> prints document id
  curl -fsS -X POST "$API/documents" -F "type=$1" -F "file=@$2;type=application/pdf" \
    --form-string "title=${3:-Drill document}" | jq -r .document.id
}
upload_version() { # upload_version DOC FILE -> prints response JSON
  curl -fsS -X POST "$API/documents/$1/versions" -F "file=@$2;type=application/pdf"
}
ver() { q "select $3 from document_versions where document_id='$1' and version_no=$2"; }
current_status() { curl -fsS "$API/documents/$1" | jq -r .version.status; }

wait_status() { # wait_status DOC VERSION_NO "status1|status2" TIMEOUT_S -> prints the status reached
  local deadline=$((SECONDS + $4)) s
  while :; do
    s=$(ver "$1" "$2" status)
    if [[ "|$3|" == *"|$s|"* ]]; then echo "$s"; return 0; fi
    if [ $SECONDS -ge $deadline ]; then echo "$s"; return 1; fi
    sleep 0.2
  done
}

approve_all() {
  local v
  for v in $(curl -fsS "$API/documents/$1" | jq -r '.values[] | select(.value != null) | .id'); do
    curl -fsS -X POST "$API/values/$v/review" -H 'content-type: application/json' \
      -d '{"action":"approve"}' >/dev/null
  done
}
