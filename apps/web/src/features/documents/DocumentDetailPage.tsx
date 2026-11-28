import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Link, useParams, useSearchParams } from "react-router-dom";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import type { DocumentDetail, Value } from "@lomi/contracts";
import { ArrowRight, Check, Plus, RotateCcw, TriangleAlert } from "lucide-react";
import { documentQueryOptions } from "../../lib/queries";
import { useReviewMutation, useRetryDocument } from "../../lib/mutations";
import { attentionBanner, sortValues } from "../../lib/review";
import { formatRelative, humanizeType } from "../../lib/format";
import {
  Button,
  InlineError,
  Kbd,
  ReviewProgress,
  StatusChip,
  ValueSkeletons,
} from "../../components/ui";
import { needsReview, valueKind } from "../../components/review-meta";
import { cn } from "../../lib/cn";
import { UploadDialog } from "../../components/UploadDialog";
import { DocumentText } from "./DocumentText";
import { ValueCard } from "./ValueCard";

const reducedMotion = () => window.matchMedia("(prefers-reduced-motion: reduce)").matches;

function useElapsed(start: string, active: boolean) {
  const [seconds, setSeconds] = useState(0);
  useEffect(() => {
    if (!active) return;
    const update = () =>
      setSeconds(Math.max(0, Math.floor((Date.now() - new Date(start).getTime()) / 1000)));
    update();
    const interval = window.setInterval(update, 1000);
    return () => window.clearInterval(interval);
  }, [start, active]);
  const mm = String(Math.floor(seconds / 60)).padStart(2, "0");
  const ss = String(seconds % 60).padStart(2, "0");
  return `${mm}:${ss}`;
}

function DetailSkeleton() {
  return (
    <div aria-label="Loading document" aria-busy="true">
      <div className="tone h-2.5 w-40" />
      <div className="tone mt-4 h-9 w-1/2" />
      <div className="tone mt-4 h-6 w-56" />
      <div className="mt-8 border-y-[1.5px] border-ink py-4">
        <div className="tone h-11 w-2/3" />
      </div>
      <div className="mt-7 grid gap-8 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.15fr)]">
        <ValueSkeletons />
        <div className="tone h-[28rem]" />
      </div>
    </div>
  );
}

function ActiveStatus({ detail }: { detail: DocumentDetail }) {
  const active = detail.version.status === "queued" || detail.version.status === "extracting";
  const elapsed = useElapsed(detail.version.updatedAt, active);
  if (!active) return null;
  return (
    <div className="mb-7 border-[1.5px] border-ink p-4" role="status" aria-live="polite">
      <div className="mb-3 flex items-baseline justify-between">
        <b className="text-lg font-extrabold">
          {detail.version.status === "extracting" ? "Extracting" : "Queued"} v
          {detail.version.versionNo}
        </b>
        <span className="eyebrow num">{elapsed}</span>
      </div>
      <div className="indeterminate" aria-hidden="true" />
      <p className="mt-3 text-[13px] text-muted">
        Values appear here automatically. You can leave this page.
      </p>
    </div>
  );
}

function InkAlert({ title, body, action }: { title: string; body: string; action?: ReactNode }) {
  return (
    <div className="mb-7 flex items-center gap-3.5 bg-ink px-4 py-3.5 text-paper" role="alert">
      <TriangleAlert className="size-4 shrink-0" strokeWidth={2.2} aria-hidden="true" />
      <div className="min-w-0 flex-1">
        <b className="text-[15px] font-bold">{title}</b>
        <p className="mt-0.5 text-[13px] break-words opacity-75">{body}</p>
      </div>
      {action}
    </div>
  );
}

function SnapshotBanner({
  body,
  title,
  action,
}: {
  title: string;
  body: string;
  action?: React.ReactNode;
}) {
  return (
    <div className="mb-7 grid grid-cols-[44px_1fr_auto] items-center border-[1.5px] border-ink">
      <span className="tone self-stretch border-r-[1.5px] border-ink" aria-hidden="true" />
      <div className="px-3.5 py-2.5">
        <b className="text-sm font-bold">{title}</b>
        <p className="text-[13px] text-muted">{body}</p>
      </div>
      <div className="pr-3.5">{action}</div>
    </div>
  );
}

function lineOf(text: string | null, start: number | null) {
  if (text === null || start === null) return null;
  return text.slice(0, start).split("\n").length;
}

type FrozenOrder = { versionId: string; ids: string[]; carried: string[] };

function isStale(frozen: FrozenOrder | null, detail: DocumentDetail) {
  return (
    !frozen ||
    frozen.versionId !== detail.version.id ||
    frozen.ids.length !== detail.values.length ||
    detail.values.some((value) => !frozen.ids.includes(value.id))
  );
}

/** Attention order on first sight; values already placed keep their place. */
function freezeOrder(frozen: FrozenOrder | null, detail: DocumentDetail): FrozenOrder {
  const same = frozen?.versionId === detail.version.id;
  const present = new Set(detail.values.map((value) => value.id));
  const ids = same ? frozen!.ids.filter((valueId) => present.has(valueId)) : [];
  const carried = same ? [...frozen!.carried] : [];
  for (const value of sortValues(detail.values)) {
    if (ids.includes(value.id)) continue;
    ids.push(value.id);
    if (valueKind(value) === "carried") carried.push(value.id);
  }
  return { versionId: detail.version.id, ids, carried };
}

export function DocumentDetailPage() {
  const { id = "" } = useParams();
  const [searchParams, setSearchParams] = useSearchParams();
  const rawVersion = Number(searchParams.get("version"));
  const versionNo = Number.isInteger(rawVersion) && rawVersion > 0 ? rawVersion : undefined;
  const detailQuery = useQuery(documentQueryOptions(id, versionNo));
  const { data, isPlaceholderData } = detailQuery;
  const queryClient = useQueryClient();
  const [selection, setSelection] = useState<{ versionId: string; id: string | null } | null>(null);
  const [hoveredId, setHoveredId] = useState<string | null>(null);
  const [correctingId, setCorrectingId] = useState<string | null>(null);
  const [uploadOpen, setUploadOpen] = useState(false);
  const [conflict, setConflict] = useState(false);
  const selectRefs = useRef(new Map<string, HTMLButtonElement>());
  const retry = useRetryDocument(id);
  const onConflict = useCallback(() => {
    setConflict(true);
    void queryClient.invalidateQueries({ queryKey: ["document", id] });
    void queryClient.invalidateQueries({ queryKey: ["documents"] });
  }, [id, queryClient]);
  const review = useReviewMutation(id, onConflict);

  // Freeze the attention order per version, so reviewing a value never makes the list jump.
  // Adjusted during render when the version or its set of values changes (no effect needed).
  const [frozen, setFrozen] = useState<FrozenOrder | null>(null);
  const order = data && isStale(frozen, data) ? freezeOrder(frozen, data) : frozen;
  if (order !== frozen) setFrozen(order);
  const { open, carried } = useMemo(() => {
    if (!data || !order) return { open: [] as Value[], carried: [] as Value[] };
    const byId = new Map(data.values.map((value) => [value.id, value]));
    const ordered = order.ids.flatMap((valueId) => byId.get(valueId) ?? []);
    return {
      open: ordered.filter((value) => !order.carried.includes(value.id)),
      carried: ordered.filter((value) => order.carried.includes(value.id)),
    };
  }, [data, order]);
  const navOrder = useMemo(() => [...open, ...carried], [open, carried]);

  const canReview = Boolean(
    data?.version.isCurrent && data.version.status === "extracted" && !isPlaceholderData,
  );
  const versionKey = data?.version.id ?? "";

  // Until the reviewer picks something, the first value that needs them is open.
  const firstOpenId = canReview
    ? (navOrder.find((value) => needsReview(valueKind(value)))?.id ?? null)
    : null;
  const selectedId = selection && selection.versionId === versionKey ? selection.id : firstOpenId;

  const selectValue = useCallback(
    (valueId: string, focus = false) => {
      setSelection({ versionId: versionKey, id: valueId });
      setCorrectingId((current) => (current && current !== valueId ? null : current));
      if (focus) {
        window.requestAnimationFrame(() => {
          const element = selectRefs.current.get(valueId);
          element?.focus({ preventScroll: true });
          element
            ?.closest("article")
            ?.scrollIntoView({ block: "nearest", behavior: reducedMotion() ? "auto" : "smooth" });
        });
      }
    },
    [versionKey],
  );

  const approve = useCallback(
    (value: Value) => {
      if (!canReview || !needsReview(valueKind(value))) return;
      setSelection({ versionId: versionKey, id: value.id });
      review.mutate({ value, review: { action: "approve" } });
      // Let the stamp land, then move on to the next value that still needs a reviewer.
      const from = navOrder.findIndex((v) => v.id === value.id);
      const next = [...navOrder.slice(from + 1), ...navOrder.slice(0, from)].find(
        (v) => v.id !== value.id && needsReview(valueKind(v)),
      );
      if (next) window.setTimeout(() => selectValue(next.id, true), reducedMotion() ? 0 : 650);
    },
    [canReview, navOrder, review, selectValue, versionKey],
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
      if (event.key === "n" && data?.version.isCurrent) {
        event.preventDefault();
        setUploadOpen(true);
        return;
      }
      if (navOrder.length === 0) return;
      const index = navOrder.findIndex((value) => value.id === selectedId);
      if (event.key === "j" || event.key === "k") {
        event.preventDefault();
        const step = event.key === "j" ? 1 : -1;
        const next = index === -1 ? 0 : Math.min(navOrder.length - 1, Math.max(0, index + step));
        selectValue(navOrder[next].id, true);
      }
      if (!canReview || index < 0) return;
      if (event.key === "a") {
        event.preventDefault();
        approve(navOrder[index]);
      }
      if (event.key === "c") {
        event.preventDefault();
        setCorrectingId(navOrder[index].id);
      }
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [approve, canReview, data?.version.isCurrent, navOrder, selectValue, selectedId]);

  if (detailQuery.isPending) return <DetailSkeleton />;
  if (detailQuery.isError && !data) {
    return (
      <div>
        <Link to="/" className="link mb-6">
          Documents
        </Link>
        <InlineError
          message={detailQuery.error.message}
          onRetry={() => void detailQuery.refetch()}
        />
      </div>
    );
  }
  if (!data) return null;

  const progress = data.progress;
  const pending = progress?.pending ?? 0;
  const changedCount = data.values.filter((v) => valueKind(v) === "changed").length;
  const allReviewed = (progress?.total ?? 0) > 0 && pending === 0;
  const active = data.version.status === "queued" || data.version.status === "extracting";
  const baseNo = data.version.baseVersionNo;

  function switchVersion(nextVersionNo: number) {
    setSelection(null);
    setCorrectingId(null);
    setConflict(false);
    setSearchParams({ version: String(nextVersionNo) });
  }

  const renderCard = (value: Value) => (
    <ValueCard
      key={value.id}
      value={value}
      line={lineOf(data.version.parsedText, value.evidenceStart)}
      versionNo={data.version.versionNo}
      selected={selectedId === value.id}
      hovered={hoveredId === value.id}
      correcting={correctingId === value.id}
      canReview={canReview}
      saving={review.isPending && review.variables?.value.id === value.id}
      selectRef={(element) => {
        if (element) selectRefs.current.set(value.id, element);
        else selectRefs.current.delete(value.id);
      }}
      onSelect={() => selectValue(value.id)}
      onHover={(hovering) => setHoveredId(hovering ? value.id : null)}
      onApprove={() => approve(value)}
      onCorrectStart={() => {
        selectValue(value.id);
        setCorrectingId(value.id);
      }}
      onCorrectCancel={() => setCorrectingId(null)}
      onCorrect={async (correctedValue, note) => {
        await review.mutateAsync({ value, review: { action: "correct", correctedValue, note } });
        setCorrectingId(null);
      }}
    />
  );

  return (
    <div>
      <nav aria-label="Breadcrumb" className="eyebrow flex items-center gap-2.5 text-muted">
        <Link to="/" className="hover:text-ink hover:underline">
          Documents
        </Link>
        <span aria-hidden="true">/</span>
        <span>{humanizeType(data.document.type)}</span>
      </nav>

      <div className="grid gap-6 pt-2.5 pb-6 lg:grid-cols-[minmax(0,1fr)_auto] lg:items-end">
        <div className="min-w-0">
          <h1 className="mt-2 text-[36px] leading-[1.1] font-extrabold tracking-[-0.02em] break-words">
            {data.document.title}
          </h1>
          <div className="mt-4 flex flex-wrap items-center gap-3.5">
            <div className="flex" role="group" aria-label="Versions">
              {data.versions.map((version) => {
                const current = version.versionNo === data.version.versionNo;
                const isLatest = version.versionNo === data.document.currentVersionNo;
                return (
                  <button
                    key={version.id}
                    type="button"
                    aria-pressed={current}
                    disabled={isPlaceholderData}
                    onClick={() => switchVersion(version.versionNo)}
                    className={cn(
                      "-mr-[1.5px] flex cursor-pointer items-center gap-2 border-[1.5px] border-ink px-3 py-[5px] text-[11px] font-bold tracking-[0.14em] uppercase disabled:cursor-wait",
                      current ? "bg-ink text-paper" : "bg-paper hover:bg-wash",
                    )}
                  >
                    V{version.versionNo}
                    <small className="font-medium tracking-[0.08em] opacity-65">
                      {isLatest
                        ? "current"
                        : version.status === "superseded"
                          ? "superseded"
                          : "read-only"}
                    </small>
                  </button>
                );
              })}
            </div>
            <StatusChip
              status={data.version.status}
              suffix={`· ${formatRelative(data.version.updatedAt)}`}
            />
          </div>
        </div>
        <div className="flex flex-col gap-3.5 lg:w-[380px] lg:items-end">
          {data.version.isCurrent && (
            <Button shortcut="N" onClick={() => setUploadOpen(true)}>
              <Plus className="size-4" strokeWidth={2.2} aria-hidden="true" />
              New version
            </Button>
          )}
          {progress && (
            <div className="w-full">
              <ReviewProgress progress={progress} />
            </div>
          )}
        </div>
      </div>

      {conflict && (
        <InkAlert
          title="This version is no longer current."
          body="A newer version was uploaded while you were reviewing. Nothing was saved."
          action={
            <Button
              size="sm"
              variant="inverse"
              shortcut={<ArrowRight className="size-3.5" aria-hidden="true" />}
              onClick={() => {
                setConflict(false);
                setSearchParams({});
              }}
            >
              Open latest
            </Button>
          }
        />
      )}
      {detailQuery.isError && (
        <div className="mb-7">
          <InlineError
            message={detailQuery.error.message}
            onRetry={() => void detailQuery.refetch()}
          />
        </div>
      )}
      {review.error && !conflict && (
        <div className="mb-7">
          <InlineError message={review.error.message} />
        </div>
      )}
      <ActiveStatus detail={data} />
      {data.version.status === "failed" && (
        <InkAlert
          title="Extraction failed"
          body={data.version.lastError ?? "The worker could not extract this document."}
          action={
            data.version.isCurrent && (
              <Button
                size="sm"
                variant="inverse"
                loading={retry.isPending}
                onClick={() => retry.mutate()}
              >
                <RotateCcw className="size-3.5" strokeWidth={2.4} aria-hidden="true" />
                Retry
              </Button>
            )
          }
        />
      )}
      {data.version.status === "superseded" && (
        <SnapshotBanner
          title={`v${data.version.versionNo} was superseded before extraction finished.`}
          body="A newer upload replaced it. It stays readable as a snapshot."
          action={
            <button
              type="button"
              className="link"
              onClick={() => switchVersion(data.document.currentVersionNo)}
            >
              Go to v{data.document.currentVersionNo}
            </button>
          }
        />
      )}
      {data.version.status === "extracted" && !data.version.isCurrent && (
        <SnapshotBanner
          title={`You're viewing v${data.version.versionNo}, a read-only snapshot.`}
          body="Values and reviews exactly as they stood. Reviews here can't be changed."
          action={
            <button
              type="button"
              className="link"
              onClick={() => switchVersion(data.document.currentVersionNo)}
            >
              Go to v{data.document.currentVersionNo}
            </button>
          }
        />
      )}
      {data.version.status === "extracted" && data.version.isCurrent && (
        <section
          className="mb-7 grid grid-cols-[auto_minmax(0,1fr)] items-center gap-4 border-y-[1.5px] border-ink py-3.5 md:grid-cols-[auto_minmax(0,1fr)_auto]"
          role="status"
          aria-live="polite"
        >
          <div
            className={cn(
              "grid h-[46px] min-w-[46px] place-items-center px-2.5 text-[26px] font-extrabold num",
              allReviewed ? "bg-ink text-paper" : "bg-pencil text-pencil-ink",
            )}
          >
            {allReviewed ? (
              <Check className="size-5" strokeWidth={2.6} aria-label="Done" />
            ) : (
              changedCount || pending
            )}
          </div>
          <div>
            <p className="text-[19px] leading-tight font-bold">{attentionBanner(data)}</p>
            <p className="text-[13px] text-muted">
              {allReviewed
                ? "Nothing needs you on this version."
                : changedCount > 0
                  ? `${progress?.carriedOver ?? 0} carried over unchanged. Old and new values are side by side.`
                  : "Gaps and open values are listed first."}
            </p>
          </div>
          {!allReviewed && (
            <div
              className="hidden items-center gap-1.5 text-xs text-muted md:flex"
              aria-label="Keyboard shortcuts"
            >
              <Kbd>J</Kbd>
              <Kbd>K</Kbd>
              <span className="mr-2">move</span>
              <Kbd>A</Kbd>
              <span className="mr-2">approve</span>
              <Kbd>C</Kbd>
              <span className="mr-2">correct</span>
              <Kbd>Esc</Kbd>
              <span>cancel</span>
            </div>
          )}
        </section>
      )}

      <div className="grid items-start gap-8 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.15fr)]">
        <section aria-label="Extracted values" className="min-w-0">
          <div className="flex items-baseline justify-between border-b-[1.5px] border-ink pb-2.5">
            <h2 className="eyebrow">
              Extracted values <span className="text-faint num">{data.values.length}</span>
            </h2>
            <span className="eyebrow text-faint">
              {canReview ? "Needs you first" : data.version.isCurrent ? "" : "Read-only"}
            </span>
          </div>

          {active ? (
            <ValueSkeletons />
          ) : data.values.length === 0 ? (
            <p className="py-6 text-muted">
              {data.version.status === "failed"
                ? "No values from this attempt. Retry extraction, or open an earlier version."
                : "No values on this version."}
            </p>
          ) : (
            <>
              {open.map(renderCard)}
              {carried.length > 0 && (
                <div className="eyebrow mt-6 flex items-center justify-between border-b border-track py-2 text-muted">
                  <span className="flex items-center">
                    <i className="tone-fine mr-2 inline-block h-2.5 w-7" aria-hidden="true" />
                    Carried over{baseNo ? ` from v${baseNo}` : ""} · {carried.length}
                  </span>
                  <span className="text-faint">Quote unchanged</span>
                </div>
              )}
              {carried.map(renderCard)}
            </>
          )}
        </section>

        <DocumentText
          text={data.version.parsedText}
          values={data.values}
          selectedId={selectedId}
          hoveredId={hoveredId}
          onSelect={selectValue}
          onHover={setHoveredId}
          versionNo={data.version.versionNo}
        />
      </div>

      <UploadDialog
        open={uploadOpen}
        onOpenChange={setUploadOpen}
        mode={{ kind: "version", documentId: id, documentTitle: data.document.title }}
        onUploaded={(response) => {
          setSelection(null);
          setCorrectingId(null);
          setConflict(false);
          setSearchParams({ version: String(response.version.versionNo) });
        }}
      />
    </div>
  );
}
