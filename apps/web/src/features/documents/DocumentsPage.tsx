import { useMemo, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { isActive, type DocumentSummary } from "@lomi/contracts";
import { ArrowUpRight, FilePlus2, Inbox, RotateCcw } from "lucide-react";
import { documentsQueryOptions } from "../../lib/queries";
import { prefetchDocument, useRetryDocument } from "../../lib/mutations";
import { sortDocuments } from "../../lib/review";
import { formatRelative } from "../../lib/format";
import {
  Button,
  DocumentSkeletons,
  EmptyState,
  InlineError,
  ReviewProgress,
  StatusChip,
  TypeBadge,
  VersionTag,
} from "../../components/ui";
import { UploadDialog } from "../../components/UploadDialog";
import { cn } from "../../lib/cn";

function RetryButton({ document }: { document: DocumentSummary }) {
  const retry = useRetryDocument(document.id);
  return (
    <Button
      size="xs"
      variant="danger"
      onClick={(event) => {
        event.preventDefault();
        event.stopPropagation();
        retry.mutate();
      }}
      loading={retry.isPending}
      className="relative z-10"
    >
      <RotateCcw className="size-3" aria-hidden="true" />
      Retry
    </Button>
  );
}

type Attention = "failed" | "review" | "active" | "done";

function attentionOf(document: DocumentSummary): Attention {
  if (document.currentVersion.status === "failed") return "failed";
  if ((document.progress?.pending ?? 0) > 0) return "review";
  if (isActive(document.currentVersion.status)) return "active";
  return "done";
}

const railClass: Record<Attention, string> = {
  failed: "bg-danger",
  review: "bg-pending",
  active: "bg-accent",
  done: "bg-transparent",
};

function Metric({
  value,
  label,
  tone,
}: {
  value: number;
  label: string;
  tone?: "pending" | "danger" | "accent";
}) {
  const lit = value > 0 && tone;
  return (
    <div className="flex flex-col gap-1 px-5 py-4">
      <span
        className={cn(
          "font-serif text-3xl leading-none font-semibold tracking-tight tabular",
          lit && tone === "pending" && "text-pending",
          lit && tone === "danger" && "text-danger",
          lit && tone === "accent" && "text-accent",
          !lit && "text-ink",
        )}
      >
        {value}
      </span>
      <span className="text-xs text-muted">{label}</span>
    </div>
  );
}

export function DocumentsPage() {
  const documents = useQuery(documentsQueryOptions());
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const [uploadOpen, setUploadOpen] = useState(false);
  const sorted = useMemo(() => sortDocuments(documents.data ?? []), [documents.data]);
  const pending = sorted.reduce((total, document) => total + (document.progress?.pending ?? 0), 0);
  const changed = sorted.reduce((total, document) => total + (document.progress?.changed ?? 0), 0);
  const active = sorted.filter((document) => isActive(document.currentVersion.status)).length;
  const failed = sorted.filter((document) => document.currentVersion.status === "failed").length;

  function prefetch(id: string) {
    prefetchDocument(queryClient, id);
  }

  const headline =
    failed > 0
      ? `${failed} ${failed === 1 ? "document failed" : "documents failed"} extraction`
      : pending > 0
        ? `${pending} ${pending === 1 ? "value needs" : "values need"} a reviewer`
        : active > 0
          ? "Extraction in progress"
          : sorted.length > 0
            ? "Everything is reviewed"
            : "Nothing here yet";

  return (
    <>
      <section className="flex flex-col gap-5 pt-10 pb-7 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <p className="mb-2 text-xs font-medium text-muted">Review queue</p>
          <h1 className="font-serif text-[34px] leading-tight font-semibold tracking-[-0.02em] text-ink">
            {documents.isPending ? "Loading documents…" : headline}
          </h1>
          <p className="mt-2 max-w-xl text-sm leading-6 text-muted">
            Every extracted value sits beside the exact quote it came from. Failed and unreviewed
            documents rise to the top.
          </p>
        </div>
        <Button variant="primary" onClick={() => setUploadOpen(true)} className="w-full sm:w-auto">
          <FilePlus2 className="size-4" aria-hidden="true" />
          Upload document
        </Button>
      </section>

      <section
        className="mb-6 grid grid-cols-2 divide-line overflow-hidden rounded-xl border border-line bg-surface shadow-card max-sm:divide-y sm:grid-cols-4 sm:divide-x"
        aria-label="Review overview"
      >
        <Metric value={pending} label="Values to review" tone="pending" />
        <Metric value={changed} label="Changed since last version" tone="pending" />
        <Metric value={active} label="Extracting now" tone="accent" />
        <Metric value={failed} label="Failed extractions" tone="danger" />
      </section>

      <section aria-labelledby="documents-heading">
        <div className="mb-2.5 flex items-center justify-between gap-4 px-1">
          <h2 id="documents-heading" className="text-[13px] font-semibold text-ink">
            Documents <span className="font-normal text-faint tabular">{sorted.length}</span>
          </h2>
          {documents.data && (
            <span className="inline-flex items-center gap-1.5 text-xs text-muted">
              <span className="relative flex size-1.5" aria-hidden="true">
                {active > 0 && (
                  <span className="absolute inline-flex size-full rounded-full bg-accent opacity-60 motion-safe:animate-ping" />
                )}
                <span
                  className={cn(
                    "relative inline-flex size-1.5 rounded-full",
                    active > 0 ? "bg-accent" : "bg-faint",
                  )}
                />
              </span>
              {active > 0 ? "Live — polling while extraction runs" : "Up to date"}
            </span>
          )}
        </div>

        {documents.isPending ? (
          <DocumentSkeletons />
        ) : documents.isError && !documents.data ? (
          <InlineError message={documents.error.message} onRetry={() => void documents.refetch()} />
        ) : sorted.length === 0 ? (
          <EmptyState
            icon={Inbox}
            title="No documents yet"
            description="Upload an invoice, lease, or market report. Extracted values and their source evidence will appear here."
            action={
              <Button variant="primary" onClick={() => setUploadOpen(true)}>
                <FilePlus2 className="size-4" aria-hidden="true" />
                Upload your first document
              </Button>
            }
          />
        ) : (
          <>
            {documents.isError && (
              <div className="mb-3">
                <InlineError
                  message={documents.error.message}
                  onRetry={() => void documents.refetch()}
                />
              </div>
            )}
            <ul className="overflow-hidden rounded-xl border border-line bg-surface shadow-card">
              <li
                className="hidden grid-cols-[minmax(0,1.7fr)_minmax(9rem,0.7fr)_minmax(12rem,1fr)_6.5rem_2rem] items-center gap-6 border-b border-line bg-canvas/60 px-5 py-2 text-[11px] font-medium tracking-wide text-faint uppercase md:grid"
                aria-hidden="true"
              >
                <span>Document</span>
                <span>Version</span>
                <span>Review</span>
                <span>Updated</span>
                <span />
              </li>
              {sorted.map((document, index) => {
                const attention = attentionOf(document);
                const href = `/documents/${document.id}`;
                return (
                  <li
                    key={document.id}
                    className="group animate-rise relative grid grid-cols-1 gap-3 border-b border-line px-5 py-4 transition-colors duration-150 last:border-0 hover:bg-canvas/70 md:grid-cols-[minmax(0,1.7fr)_minmax(9rem,0.7fr)_minmax(12rem,1fr)_6.5rem_2rem] md:items-center md:gap-6"
                    style={{ animationDelay: `${Math.min(index, 8) * 30}ms` }}
                    onMouseEnter={() => prefetch(document.id)}
                  >
                    <span
                      className={cn("absolute inset-y-0 left-0 w-[3px]", railClass[attention])}
                      aria-hidden="true"
                    />
                    <div className="min-w-0">
                      <Link
                        to={href}
                        onFocus={() => prefetch(document.id)}
                        className="block truncate rounded-sm text-[15px] font-semibold text-ink after:absolute after:inset-0 after:content-['']"
                      >
                        {document.title}
                      </Link>
                      <div className="mt-1.5 flex items-center gap-2">
                        <TypeBadge type={document.type} />
                        <span className="truncate font-mono text-[11px] text-faint">
                          {document.id}
                        </span>
                      </div>
                      {document.currentVersion.status === "failed" && (
                        <p className="mt-2 line-clamp-2 font-mono text-[11px] leading-4 text-danger">
                          {document.currentVersion.lastError}
                        </p>
                      )}
                    </div>
                    <div className="flex items-center gap-2">
                      <VersionTag versionNo={document.currentVersion.versionNo} />
                      <StatusChip status={document.currentVersion.status} />
                    </div>
                    <div className="flex items-center gap-3">
                      <ReviewProgress progress={document.progress} compact />
                      {document.currentVersion.status === "failed" && (
                        <RetryButton document={document} />
                      )}
                    </div>
                    <span className="hidden text-xs text-muted tabular md:block">
                      {formatRelative(document.updatedAt)}
                    </span>
                    <ArrowUpRight
                      className="hidden size-4 text-faint transition-[color,transform] duration-150 group-hover:translate-x-0.5 group-hover:-translate-y-0.5 group-hover:text-ink md:block"
                      aria-hidden="true"
                    />
                  </li>
                );
              })}
            </ul>
          </>
        )}
      </section>

      <UploadDialog
        open={uploadOpen}
        onOpenChange={setUploadOpen}
        mode={{ kind: "document" }}
        onUploaded={(response) =>
          navigate(`/documents/${response.document.id}?version=${response.version.versionNo}`)
        }
      />
    </>
  );
}
