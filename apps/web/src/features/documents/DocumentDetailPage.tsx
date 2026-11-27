import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Link, useParams, useSearchParams } from "react-router-dom";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import type { DocumentDetail, Value } from "@lomi/contracts";
import {
  ArrowLeft,
  CheckCircle2,
  ChevronDown,
  CircleAlert,
  Clock3,
  FilePlus2,
  FileStack,
  Inbox,
  Keyboard,
  LoaderCircle,
  RotateCcw,
  Sparkles,
} from "lucide-react";
import { documentQueryOptions } from "../../lib/queries";
import { useReviewMutation, useRetryDocument } from "../../lib/mutations";
import { attentionBanner, sortValues } from "../../lib/review";
import {
  Button,
  EmptyState,
  InlineError,
  ReviewProgress,
  StatusChip,
  TypeBadge,
  ValueSkeletons,
} from "../../components/ui";
import { cn } from "../../lib/cn";
import { UploadDialog } from "../../components/UploadDialog";
import { DocumentText } from "./DocumentText";
import { ValueCard } from "./ValueCard";

function useElapsedSeconds(start: string, active: boolean) {
  const [seconds, setSeconds] = useState(0);
  useEffect(() => {
    if (!active) return;
    const update = () =>
      setSeconds(Math.max(0, Math.floor((Date.now() - new Date(start).getTime()) / 1000)));
    update();
    const interval = window.setInterval(update, 1000);
    return () => window.clearInterval(interval);
  }, [start, active]);
  return seconds;
}

function DetailSkeleton() {
  return (
    <div className="py-8" aria-label="Loading document" aria-busy="true">
      <div className="h-4 w-32 animate-pulse rounded bg-subtle motion-reduce:animate-none" />
      <div className="mt-8 h-9 w-2/3 animate-pulse rounded bg-subtle motion-reduce:animate-none" />
      <div className="mt-4 h-6 w-44 animate-pulse rounded-full bg-subtle motion-reduce:animate-none" />
      <div className="mt-8 h-20 animate-pulse rounded-xl bg-subtle motion-reduce:animate-none" />
      <div className="mt-6 grid gap-6 lg:grid-cols-[minmax(0,1.15fr)_minmax(20rem,0.85fr)]">
        <ValueSkeletons />
        <div className="h-96 animate-pulse rounded-xl bg-subtle motion-reduce:animate-none" />
      </div>
    </div>
  );
}

function ActiveStatus({ detail }: { detail: DocumentDetail }) {
  const active = detail.version.status === "queued" || detail.version.status === "extracting";
  const elapsed = useElapsedSeconds(detail.version.createdAt, active);
  if (!active) return null;
  const extracting = detail.version.status === "extracting";
  return (
    <div
      className="mb-6 flex items-start gap-3 rounded-xl border border-accent/20 bg-accent-soft p-4"
      role="status"
    >
      <LoaderCircle
        className="mt-0.5 size-5 shrink-0 text-accent motion-safe:animate-spin"
        aria-hidden="true"
      />
      <div>
        <p className="text-sm font-semibold text-accent">
          {extracting ? "Extracting values and evidence" : "Queued for extraction"}
        </p>
        <p className="mt-1 text-sm text-muted">
          {elapsed}s elapsed · This page updates automatically. You can keep this tab open.
        </p>
      </div>
    </div>
  );
}

export function DocumentDetailPage() {
  const { id = "" } = useParams();
  const [searchParams, setSearchParams] = useSearchParams();
  const rawVersion = Number(searchParams.get("version"));
  const versionNo = Number.isInteger(rawVersion) && rawVersion > 0 ? rawVersion : undefined;
  const detailQuery = useQuery(documentQueryOptions(id, versionNo));
  const { data, isPlaceholderData } = detailQuery;
  const queryClient = useQueryClient();
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [correctingId, setCorrectingId] = useState<string | null>(null);
  const [uploadOpen, setUploadOpen] = useState(false);
  const [conflict, setConflict] = useState<string | null>(null);
  const selectRefs = useRef(new Map<string, HTMLButtonElement>());
  const retry = useRetryDocument(id);
  const onConflict = useCallback(() => {
    setConflict("This version is no longer current. The latest version has been reloaded.");
    void queryClient.invalidateQueries({ queryKey: ["document", id] });
    void queryClient.invalidateQueries({ queryKey: ["documents"] });
  }, [id, queryClient]);
  const review = useReviewMutation(id, onConflict);

  const values = useMemo(() => sortValues(data?.values ?? []), [data?.values]);
  const canReview = Boolean(
    data?.version.isCurrent && data.version.status === "extracted" && !isPlaceholderData,
  );

  const selectValue = useCallback((valueId: string, focus = false) => {
    setSelectedId(valueId);
    setCorrectingId((current) => (current && current !== valueId ? null : current));
    if (focus) {
      window.requestAnimationFrame(() => {
        const element = selectRefs.current.get(valueId);
        element?.focus({ preventScroll: true });
        element?.scrollIntoView({ block: "nearest" });
      });
    }
  }, []);

  const approve = useCallback(
    (value: Value) => {
      // Carried-over reviews are already decided; re-approving would erase their provenance.
      if (!canReview || value.reviewStatus === "approved" || value.reviewStatus === "carried_over")
        return;
      review.mutate({ value, review: { action: "approve" } });
    },
    [canReview, review],
  );

  useEffect(() => {
    function onKeyDown(event: KeyboardEvent) {
      const target = event.target as HTMLElement | null;
      if (
        target?.closest("input, textarea, select, [contenteditable='true']") ||
        document.querySelector("dialog[open]")
      )
        return;
      if (event.metaKey || event.ctrlKey || event.altKey) return;
      if (event.key === "Escape") {
        setCorrectingId(null);
        return;
      }
      if (!canReview || values.length === 0) return;
      const currentIndex = values.findIndex((value) => value.id === selectedId);
      if (event.key === "j" || event.key === "k") {
        event.preventDefault();
        const direction = event.key === "j" ? 1 : -1;
        const nextIndex =
          currentIndex === -1 ? 0 : (currentIndex + direction + values.length) % values.length;
        selectValue(values[nextIndex].id, true);
      }
      if (event.key === "a" && currentIndex >= 0) {
        event.preventDefault();
        approve(values[currentIndex]);
      }
      if (event.key === "c" && currentIndex >= 0) {
        event.preventDefault();
        setCorrectingId(values[currentIndex].id);
      }
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [approve, canReview, selectValue, selectedId, values]);

  if (detailQuery.isPending) return <DetailSkeleton />;
  if (detailQuery.isError && !data) {
    return (
      <div className="py-10">
        <Link
          to="/"
          className="mb-6 inline-flex min-h-10 items-center gap-2 rounded-lg text-sm font-medium text-muted hover:text-ink"
        >
          <ArrowLeft className="size-4" aria-hidden="true" />
          Back to documents
        </Link>
        <InlineError
          message={detailQuery.error.message}
          onRetry={() => void detailQuery.refetch()}
        />
      </div>
    );
  }
  if (!data) return null;

  const banner = attentionBanner(data);
  const allReviewed = (data.progress?.total ?? 0) > 0 && data.progress?.pending === 0;
  const active = data.version.status === "queued" || data.version.status === "extracting";

  return (
    <div className="py-6 sm:py-8">
      <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <Link
          to="/"
          className="inline-flex min-h-10 w-fit items-center gap-2 rounded-lg text-sm font-medium text-muted transition-colors duration-150 hover:text-ink"
        >
          <ArrowLeft className="size-4" aria-hidden="true" />
          All documents
        </Link>
        <Button onClick={() => setUploadOpen(true)}>
          <FilePlus2 className="size-4" aria-hidden="true" />
          New version
        </Button>
      </div>

      <header className="mt-5 border-b border-line pb-6">
        <div className="flex flex-col gap-5 lg:flex-row lg:items-start lg:justify-between">
          <div className="min-w-0">
            <div className="mb-3 flex flex-wrap items-center gap-2">
              <TypeBadge type={data.document.type} />
              <StatusChip status={data.version.status} />
              {!data.version.isCurrent && (
                <span className="rounded-full bg-subtle px-2.5 py-1 text-xs font-semibold text-muted">
                  Read-only
                </span>
              )}
            </div>
            <h1 className="max-w-3xl text-2xl font-semibold tracking-[-0.03em] break-words text-ink sm:text-3xl">
              {data.document.title}
            </h1>
            <div className="mt-4 flex flex-wrap items-center gap-3">
              <div className="relative">
                <label htmlFor="version-select" className="sr-only">
                  Document version
                </label>
                <select
                  id="version-select"
                  value={data.version.versionNo}
                  onChange={(event) => {
                    setSelectedId(null);
                    setCorrectingId(null);
                    setConflict(null);
                    setSearchParams({ version: event.target.value });
                  }}
                  className="min-h-10 appearance-none rounded-lg border border-line bg-surface py-2 pr-9 pl-3 text-sm font-semibold text-ink"
                  disabled={isPlaceholderData}
                >
                  {data.versions.toReversed().map((version) => (
                    <option key={version.id} value={version.versionNo}>
                      v{version.versionNo}
                      {version.versionNo === data.document.currentVersionNo
                        ? " · Current"
                        : " · Read-only"}
                    </option>
                  ))}
                </select>
                <ChevronDown
                  className="pointer-events-none absolute top-3 right-3 size-4 text-muted"
                  aria-hidden="true"
                />
              </div>
              <span className="text-xs text-muted">
                {data.versions.length} {data.versions.length === 1 ? "version" : "versions"}
              </span>
              {isPlaceholderData && (
                <span className="text-xs font-medium text-accent">Loading version…</span>
              )}
            </div>
          </div>
          <div className="w-full lg:w-64">
            <ReviewProgress progress={data.progress} />
          </div>
        </div>
      </header>

      <div className="mt-6">
        {conflict && (
          <div
            className="mb-4 flex flex-col gap-3 rounded-xl border border-warning/30 bg-warning-soft p-4 sm:flex-row sm:items-center sm:justify-between"
            role="alert"
          >
            <p className="text-sm text-warning">{conflict}</p>
            <Button
              size="sm"
              onClick={() => {
                setSearchParams({});
                setConflict(null);
              }}
            >
              Open latest version
            </Button>
          </div>
        )}
        {detailQuery.isError && (
          <div className="mb-4">
            <InlineError
              message={detailQuery.error.message}
              onRetry={() => void detailQuery.refetch()}
            />
          </div>
        )}
        <ActiveStatus detail={data} />
        {data.version.status === "failed" && (
          <div className="mb-6 rounded-xl border border-danger/25 bg-danger-soft p-4" role="alert">
            <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
              <div className="flex items-start gap-3">
                <CircleAlert className="mt-0.5 size-5 shrink-0 text-danger" aria-hidden="true" />
                <div>
                  <p className="text-sm font-semibold text-danger">Extraction failed</p>
                  <p className="mt-1 text-sm text-ink">
                    {data.version.lastError ?? "The worker could not extract this document."}
                  </p>
                </div>
              </div>
              {data.version.isCurrent && (
                <Button variant="danger" onClick={() => retry.mutate()} loading={retry.isPending}>
                  <RotateCcw className="size-4" aria-hidden="true" />
                  Retry extraction
                </Button>
              )}
            </div>
          </div>
        )}
        {data.version.status === "extracted" && (
          <div
            className={cn(
              "mb-6 flex items-start gap-3 rounded-xl border p-4",
              allReviewed
                ? "border-success/25 bg-success-soft"
                : "border-warning/30 bg-warning-soft",
            )}
            aria-live="polite"
          >
            {allReviewed ? (
              <CheckCircle2 className="mt-0.5 size-5 shrink-0 text-success" aria-hidden="true" />
            ) : (
              <Sparkles className="mt-0.5 size-5 shrink-0 text-warning" aria-hidden="true" />
            )}
            <div>
              <p
                className={cn(
                  "text-sm font-semibold",
                  allReviewed ? "text-success" : "text-warning",
                )}
              >
                {banner}
              </p>
              <p className="mt-1 text-sm text-muted">
                {allReviewed
                  ? "This version is ready for your records."
                  : "Start at the top. Changed values and gaps are listed first."}
              </p>
            </div>
          </div>
        )}
        {data.version.status === "superseded" && (
          <div className="mb-6 rounded-xl border border-line bg-subtle p-4 text-sm text-muted">
            <FileStack className="mr-2 inline size-4" aria-hidden="true" />A newer upload replaced
            this version before extraction finished. It remains available as a read-only snapshot.
          </div>
        )}
      </div>

      <div className="grid items-start gap-6 lg:grid-cols-[minmax(0,1.15fr)_minmax(20rem,0.85fr)]">
        <section aria-labelledby="values-heading" className="min-w-0">
          <div className="mb-4 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <div>
              <h2 id="values-heading" className="text-lg font-semibold text-ink">
                Extracted values
              </h2>
              <p className="mt-1 text-xs text-muted">
                Effective values, with their source and review history.
              </p>
            </div>
            {canReview ? (
              <div className="flex items-center gap-2 text-xs text-muted">
                <Keyboard className="size-4" aria-hidden="true" />
                <span>
                  <kbd className="rounded bg-subtle px-1.5 py-0.5 font-mono text-ink">J</kbd>/
                  <kbd className="rounded bg-subtle px-1.5 py-0.5 font-mono text-ink">K</kbd> move ·{" "}
                  <kbd className="rounded bg-subtle px-1.5 py-0.5 font-mono text-ink">A</kbd>{" "}
                  approve ·{" "}
                  <kbd className="rounded bg-subtle px-1.5 py-0.5 font-mono text-ink">C</kbd>{" "}
                  correct
                </span>
              </div>
            ) : (
              !data.version.isCurrent && (
                <span className="text-xs font-medium text-muted">
                  Switch to the current version to review
                </span>
              )
            )}
          </div>
          {review.error && (
            <div className="mb-4">
              <InlineError message={review.error.message} />
            </div>
          )}

          {active ? (
            <EmptyState
              icon={Clock3}
              title="Values are on their way"
              description="Extraction usually takes a few seconds. The values and progress will fill this space without a page refresh."
            />
          ) : data.version.status === "failed" ? (
            <EmptyState
              icon={CircleAlert}
              title="No values from this attempt"
              description="Retry extraction to process this version again, or read an earlier version from the switcher above."
            />
          ) : values.length === 0 ? (
            <EmptyState
              icon={Inbox}
              title="No values were extracted"
              description="There are no fields to review on this version. Try a new version if the source file was incomplete."
              action={<Button onClick={() => setUploadOpen(true)}>Upload a new version</Button>}
            />
          ) : (
            <div className="space-y-4">
              {values.map((value) => (
                <ValueCard
                  key={value.id}
                  value={value}
                  selected={selectedId === value.id}
                  correcting={correctingId === value.id}
                  canReview={canReview}
                  saving={review.isPending && review.variables?.value.id === value.id}
                  selectRef={(element) => {
                    if (element) selectRefs.current.set(value.id, element);
                    else selectRefs.current.delete(value.id);
                  }}
                  onSelect={() => selectValue(value.id)}
                  onApprove={() => approve(value)}
                  onCorrectStart={() => setCorrectingId(value.id)}
                  onCorrectCancel={() => setCorrectingId(null)}
                  onCorrect={async (correctedValue, note) => {
                    await review.mutateAsync({
                      value,
                      review: { action: "correct", correctedValue, note },
                    });
                    setCorrectingId(null);
                  }}
                />
              ))}
            </div>
          )}
        </section>
        <div className="min-w-0">
          <DocumentText
            text={data.version.parsedText}
            values={values}
            selectedId={selectedId}
            onSelect={selectValue}
          />
        </div>
      </div>

      <UploadDialog
        open={uploadOpen}
        onOpenChange={setUploadOpen}
        mode={{ kind: "version", documentId: id, documentTitle: data.document.title }}
        onUploaded={(response) => {
          setSelectedId(null);
          setCorrectingId(null);
          setConflict(null);
          setSearchParams({ version: String(response.version.versionNo) });
        }}
      />
    </div>
  );
}
