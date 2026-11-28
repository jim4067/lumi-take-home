#!/usr/bin/env bash
# Drill 3: every way the same work can arrive twice.
#   - the same PDF uploaded 5 times at once (double-click, flaky network)
#   - the same file re-uploaded as a "new version"
#   - an impatient user mashing Retry on a version that already succeeded
#   - 5 extra jobs for one version pushed straight into Redis (duplicate delivery)
# Expect: one document, one version, one LLM run, five values. Never duplicates.
source "$(dirname "$0")/lib/common.sh"

step "Upload the same new PDF 5 times concurrently"
unique_invoice "$TMP/dup.pdf"
for i in 1 2 3 4 5; do
  curl -sS -o "$TMP/r$i.json" -w '%{http_code}\n' -X POST "$API/documents" -F type=invoice \
    -F "file=@$TMP/dup.pdf;type=application/pdf" --form-string "title=Drill 3: duplicate uploads" &
done >"$TMP/codes" ; wait
info "status codes: $(sort "$TMP/codes" | tr '\n' ' ')"
DOC=$(jq -r .document.id "$TMP/r1.json")
check "all 5 responses point at one document" eq "$(jq -r .document.id "$TMP"/r?.json | sort -u | wc -l)" 1
check "exactly one created (202), four deduplicated (200)" eq "$(sort "$TMP/codes" | tr '\n' ' ')" "200 200 200 200 202 "
check "one document row for this file" eq \
  "$(q "select count(distinct document_id) from document_versions where file_sha256 = '$(sha256sum "$TMP/dup.pdf" | cut -d' ' -f1)'")" 1

s=$(wait_status "$DOC" 1 "extracted|failed" 90) || true
check "extracted" eq "$s" extracted
VID=$(ver "$DOC" 1 id)

step "Re-upload the same file as a new version, 3 times at once"
for i in 1 2 3; do upload_version "$DOC" "$TMP/dup.pdf" | jq -r .deduplicated & done >"$TMP/dd"; wait
check "all deduplicated, no version 2" eq "$(sort -u "$TMP/dd")/$(q "select count(*) from document_versions where document_id='$DOC'")" "true/1"

step "Mash Retry on the extracted version"
for i in 1 2 3 4 5; do curl -sS -o /dev/null -w '%{http_code}\n' -X POST "$API/documents/$DOC/retry" & done >"$TMP/rc"; wait
check "all 5 refused with 409 (only a failed version can be retried)" eq "$(sort -u "$TMP/rc")" 409

step "Push 5 extra jobs for this version straight into Redis"
OUT=$(dc exec -T worker node --input-type=module -e "
  import { QueueEvents } from 'bullmq';
  import { createExtractQueue, redisConnection } from '@lomi/queue';
  const q = createExtractQueue(), ev = new QueueEvents('extract', { connection: { ...redisConnection(), maxRetriesPerRequest: null } });
  await ev.waitUntilReady();
  const jobs = await Promise.all([101, 102, 103, 104, 105].map((a) =>
    q.add('extract', { versionId: '$VID', attempt: a }, { jobId: '$VID.a' + a })));
  const res = await Promise.all(jobs.map((j) => j.waitUntilFinished(ev, 30000)));
  console.log(res.map((r) => r.kind).join(' '));
  await ev.close(); await q.close();")
info "worker results for the 5 jobs: $OUT"
check "all 5 jobs ran and were skipped by the claim" eq "$OUT" "skipped skipped skipped skipped skipped"
check "still exactly 1 successful run (no extra LLM calls)" eq \
  "$(q "select count(*) from extraction_runs where version_id='$VID'")" 1
check "still exactly 5 values, one per field" eq \
  "$(q "select count(*)||'/'||count(distinct field) from extracted_values where version_id='$VID'")" "5/5"

finish "duplicates: one document, one run, five values"
