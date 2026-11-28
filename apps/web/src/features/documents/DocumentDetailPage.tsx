import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Link, useParams, useSearchParams } from "react-router-dom";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import type { DocumentDetail, Value } from "@lomi/contracts";
import {
  ArrowLeft,
  CheckCircle2,
  ChevronRight,
  CircleAlert,
  Clock3,
  FilePlus2,
  FileStack,
  Inbox,
  LoaderCircle,
  Lock,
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
  Kbd,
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
  const pulse = "animate-pulse rounded bg-sunken motion-reduce:animate-none";
  return (
    <div className="pt-6" aria-label="Loading document" aria-busy="true">
      <div className={cn(pulse, "h-3 w-40")} />
      <div className={cn(pulse, "mt-5 h-9 w-1/2")} />
      <div className={cn(pulse, "mt-4 h-8 w-64")} />
      <div className={cn(pulse, "mt-6 h-14 rounded-xl")} />
      <div className="mt-5 grid gap-5 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.05fr)]">
        <ValueSkeletons />
        <div className={cn(pulse, "h-[32rem] rounded-xl")} />
      </div>
    </div>
  );
}

function ActiveStatus({ detail }: { detail: DocumentDetail }) {
  const active = detail.version.status === "queued" || detail.version.status === "extracting";
  const elapsed = useElapsedSeconds(detail.version.updatedAt, active);
  if (!active) return null;
  const extracting = detail.version.status === "extracting";
  const steps = ["Queued", "Reading PDF & asking the model", "Verifying every quote"];
  const current = extracting ? 1 : 0;
  return (
    <div
      className="flex flex-col gap-3 rounded-xl border border-accent/20 bg-accent-soft/70 px-4 py-3 sm:flex-row sm:items-center sm:justify-between"
      role="status"
    >
      <div className="flex items-center gap-3">
        <LoaderCircle
          className="size-4 shrink-0 text-accent motion-safe:animate-spin"
          aria-hidden="true"
        />
        <p className="text-sm font-medium text-ink">
          {extracting ? "Extracting values and evidence" : "Waiting for a worker"}
          <span className="ml-2 font-mono text-xs text-muted tabular">{elapsed}s</span>
        </p>
      </div>
      <ol className="flex flex-wrap items-center gap-1.5 text-[11px] text-muted">
        {steps.map((step, index) => (
          <li key={step} className="flex items-center gap-1.5">
            {index > 0 && <span className="h-px w-3 bg-line-strong" aria-hidden="true" />}
            <span
              className={cn(
                "rounded-full px-2 py-0.5",
                index < current && "text-accent",
                index === current && "bg-accent font-medium text-white",
              )}
            >
              {step}
            </span>
          </li>
        ))}
      </ol>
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
          className="mb-6 inline-flex items-center gap-1.5 rounded text-[13px] font-medium text-muted hover:text-ink"
        >
          <ArrowLeft className="size-3.5" aria-hidden="true" />
          Back to queue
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

  function switchVersion(nextVersionNo: number) {
    setSelectedId(null);
    setCorrectingId(null);
    setConflict(null);
    setSearchParams({ version: String(nextVersionNo) });
  }

  return (
    <div className="pt-5">
      <div className="flex items-center justify-between gap-4">
        <nav
          aria-label="Breadcrumb"
          className="flex min-w-0 items-center gap-1.5 text-[13px] text-muted"
        >
          <Link
            to="/"
            className="inline-flex items-center gap-1 rounded font-medium transition-colors hover:text-ink"
          >
            <ArrowLeft className="size-3.5" aria-hidden="true" />
            Queue
          </Link>
          <ChevronRight className="size-3.5 text-faint" aria-hidden="true" />
          <span className="truncate font-mono text-xs text-faint">{data.document.id}</span>
        </nav>
        <Button size="sm" onClick={() => setUploadOpen(true)}>
          <FilePlus2 className="size-3.5" aria-hidden="true" />
          New version
        </Button>
      </div>

      <header className="mt-4 flex flex-col gap-5 border-b border-line pb-5 lg:flex-row lg:items-end lg:justify-between">
        <div className="min-w-0">
          <div className="mb-2 flex flex-wrap items-center gap-2">
            <TypeBadge type={data.document.type} />
            <StatusChip status={data.version.status} />
            {!data.version.isCurrent && (
              <span className="inline-flex items-center gap-1 rounded-full border border-line bg-subtle px-2 py-0.5 text-xs font-medium text-muted">
                <Lock className="size-3" aria-hidden="true" />
                Read-only snapshot
              </span>
            )}
          </div>
          <h1 className="max-w-3xl font-serif text-[30px] leading-tight font-semibold tracking-[-0.015em] break-words text-ink">
            {data.document.title}
          </h1>
          <div className="mt-4 flex flex-wrap items-center gap-3">
            <div
              className="inline-flex rounded-lg border border-line bg-surface p-0.5 shadow-card"
              role="group"
              aria-label="Document version"
            >
              {data.versions.map((version) => {
                const isSelected = version.versionNo === data.version.versionNo;
                const isCurrentVersion = version.versionNo === data.document.currentVersionNo;
                return (
                  <button
                    key={version.id}
                    type="button"
                    aria-pressed={isSelected}
                    disabled={isPlaceholderData}
                    onClick={() => switchVersion(version.versionNo)}
                    className={cn(
                      "inline-flex h-7 cursor-pointer items-center gap-1.5 rounded-md px-2.5 text-[13px] font-medium transition-colors duration-150 disabled:cursor-wait",
                      isSelected
                        ? "bg-ink text-white"
                        : "text-muted hover:bg-canvas hover:text-ink",
                    )}
                  >
                    <span className="font-mono">v{version.versionNo}</span>
                    <span
                      className={cn("text-[11px]", isSelected ? "text-white/65" : "text-faint")}
                    >
                      {isCurrentVersion
                        ? "current"
                        : version.status === "superseded"
                          ? "superseded"
                          : "read-only"}
                    </span>
                  </button>
                );
              })}
            </div>
            {isPlaceholderData && (
              <span className="inline-flex items-center gap-1.5 text-xs text-accent">
                <LoaderCircle className="size-3 motion-safe:animate-spin" aria-hidden="true" />
                Loading version…
              </span>
            )}
          </div>
        </div>
        <div className="w-full lg:w-[22rem]">
          <ReviewProgress progress={data.progress} />
        </div>
      </header>

      <div className="mt-5 space-y-3 empty:hidden">
        {conflict && (
          <div
            className="flex flex-col gap-3 rounded-xl border border-pending/30 bg-pending-soft px-4 py-3 sm:flex-row sm:items-center sm:justify-between"
            role="alert"
          >
            <p className="text-sm text-ink">{conflict}</p>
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
          <InlineError
            message={detailQuery.error.message}
            onRetry={() => void detailQuery.refetch()}
          />
        )}
        <ActiveStatus detail={data} />
        {data.version.status === "failed" && (
          <div
            className="flex flex-col gap-3 rounded-xl border border-danger/25 bg-danger-soft px-4 py-3 sm:flex-row sm:items-center sm:justify-between"
            role="alert"
          >
            <div className="flex items-start gap-3">
              <CircleAlert className="mt-0.5 size-4 shrink-0 text-danger" aria-hidden="true" />
              <div>
                <p className="text-sm font-semibold text-danger">Extraction failed</p>
                <p className="mt-0.5 font-mono text-xs text-ink">
                  {data.version.lastError ?? "The worker could not extract this document."}
                </p>
              </div>
            </div>
            {data.version.isCurrent && (
              <Button
                variant="danger"
                size="sm"
                onClick={() => retry.mutate()}
                loading={retry.isPending}
              >
                <RotateCcw className="size-3.5" aria-hidden="true" />
                Retry extraction
              </Button>
            )}
          </div>
        )}
        {data.version.status === "extracted" && (
          <div
            className={cn(
              "flex flex-col gap-3 rounded-xl border px-4 py-3 sm:flex-row sm:items-center sm:justify-between",
              allReviewed
                ? "border-success/20 bg-success-soft"
                : "border-pending/25 bg-pending-soft",
            )}
            aria-live="polite"
          >
            <div className="flex items-center gap-3">
              <span
                className={cn(
                  "flex size-7 shrink-0 items-center justify-center rounded-full text-white",
                  allReviewed ? "bg-success" : "bg-pending",
                )}
              >
                {allReviewed ? (
                  <CheckCircle2 className="size-4" aria-hidden="true" />
                ) : (
                  <Sparkles className="size-4" aria-hidden="true" />
                )}
              </span>
              <div>
                <p className="text-sm font-semibold text-ink">{banner}</p>
                <p className="text-xs text-muted">
                  {!data.version.isCurrent
                    ? "A read-only snapshot of this version and its reviews, exactly as they stood."
                    : allReviewed
                      ? "Nothing left to do on this version."
                      : "Changed values and gaps are pinned to the top."}
                </p>
              </div>
            </div>
            {canReview && !allReviewed ? (
              <div
                className="hidden items-center gap-1.5 text-[11px] text-muted sm:flex"
                aria-label="Keyboard shortcuts"
              >
                <Kbd>J</Kbd>
                <Kbd>K</Kbd>
                <span className="mr-1.5">move</span>
                <Kbd>A</Kbd>
                <span className="mr-1.5">approve</span>
                <Kbd>C</Kbd>
                <span>correct</span>
              </div>
            ) : (
              !data.version.isCurrent && (
                <Button size="sm" onClick={() => switchVersion(data.document.currentVersionNo)}>
                  Open v{data.document.currentVersionNo}
                </Button>
              )
            )}
          </div>
        )}
        {data.version.status === "superseded" && (
          <div className="flex items-center gap-2 rounded-xl border border-line bg-subtle px-4 py-3 text-sm text-muted">
            <FileStack className="size-4 shrink-0" aria-hidden="true" />A newer upload replaced this
            version before extraction finished. It stays available as a read-only snapshot.
          </div>
        )}
      </div>

      <div className="mt-5 grid items-start gap-5 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.05fr)]">
        <section aria-labelledby="values-heading" className="min-w-0">
          <div className="mb-2.5 flex items-center justify-between gap-3 px-1">
            <h2 id="values-heading" className="text-[13px] font-semibold text-ink">
              Extracted values{" "}
              <span className="font-normal text-faint tabular">{values.length}</span>
            </h2>
            <span className="text-[11px] text-muted">
              {canReview
                ? "Ordered by what needs you"
                : !data.version.isCurrent
                  ? "Switch to the current version to review"
                  : ""}
            </span>
          </div>
          {review.error && (
            <div className="mb-3">
              <InlineError message={review.error.message} />
            </div>
          )}

          {active ? (
            <EmptyState
              icon={Clock3}
              title="Values are on their way"
              description="Extraction usually takes a few seconds. Values, quotes and progress fill in here without a refresh."
            />
          ) : data.version.status === "failed" ? (
            <EmptyState
              icon={CircleAlert}
              title="No values from this attempt"
              description="Retry extraction to process this version again, or open an earlier version above."
            />
          ) : values.length === 0 ? (
            <EmptyState
              icon={Inbox}
              title="No values were extracted"
              description="There are no fields to review on this version. Try a new version if the source file was incomplete."
              action={<Button onClick={() => setUploadOpen(true)}>Upload a new version</Button>}
            />
          ) : (
            <div className="space-y-3">
              {values.map((value, index) => (
                <div
                  key={value.id}
                  className="animate-rise"
                  style={{ animationDelay: `${Math.min(index, 8) * 35}ms` }}
                >
                  <ValueCard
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
                </div>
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
            versionNo={data.version.versionNo}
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
