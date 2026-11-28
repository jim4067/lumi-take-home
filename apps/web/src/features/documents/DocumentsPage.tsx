import { useEffect, useMemo, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { isActive, type DocumentSummary } from "@lomi/contracts";
import { ArrowRight, RotateCcw, TriangleAlert, Upload } from "lucide-react";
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

const columns =
  "md:grid md:grid-cols-[minmax(0,2.3fr)_150px_minmax(0,1.7fr)_100px_96px] md:items-center md:gap-6";

function RetryButton({ document }: { document: DocumentSummary }) {
  const retry = useRetryDocument(document.id);
  return (
    <Button
      size="sm"
      onClick={(event) => {
        event.preventDefault();
        event.stopPropagation();
        retry.mutate();
      }}
      loading={retry.isPending}
      className="relative z-10"
    >
      <RotateCcw className="size-3.5" strokeWidth={2.4} aria-hidden="true" />
      Retry
    </Button>
  );
}

function DocumentRow({
  document,
  done,
  onPrefetch,
}: {
  document: DocumentSummary;
  done: boolean;
  onPrefetch: () => void;
}) {
  const failed = document.currentVersion.status === "failed";
  return (
    <li
      className={cn(
        "relative -mx-3 flex flex-col gap-3 border-b border-track px-3 py-[18px] transition-colors duration-100 hover:bg-wash",
        columns,
      )}
      onMouseEnter={onPrefetch}
    >
      <div className="min-w-0">
        <TypeBadge type={document.type} />
        <Link
          to={`/documents/${document.id}`}
          onFocus={onPrefetch}
          className={cn(
            "mt-1 block text-[17px] leading-snug text-ink after:absolute after:inset-0 after:content-['']",
            done ? "font-semibold" : "font-bold",
          )}
        >
          {document.title}
        </Link>
        {failed ? (
          <p className="mt-1.5 flex items-center gap-1.5 font-mono text-xs">
            <TriangleAlert className="size-3.5 shrink-0" strokeWidth={2.4} aria-hidden="true" />
            {document.currentVersion.lastError}
          </p>
        ) : (
          <p className="mt-0.5 font-mono text-[11.5px] text-faint">{document.id}</p>
        )}
      </div>
      <div className="flex items-center gap-3 md:flex-col md:items-start md:gap-1.5">
        <VersionTag versionNo={document.currentVersion.versionNo} muted={done} />
        <StatusChip status={document.currentVersion.status} />
      </div>
      <div className={cn(done && "text-muted")}>
        <ReviewProgress progress={document.progress} compact />
      </div>
      <span className={cn("text-[13px] num", done ? "text-ink" : "text-muted")}>
        {formatRelative(document.updatedAt)}
      </span>
      <div className="flex justify-start md:justify-end">
        {failed ? (
          <RetryButton document={document} />
        ) : (
          <span className="link" aria-hidden="true">
            {done ? "Open" : "Review"}
            <ArrowRight className="size-3.5" strokeWidth={2.4} />
          </span>
        )}
      </div>
    </li>
  );
}

function Group({
  title,
  documents,
  done = false,
  onPrefetch,
}: {
  title: string;
  documents: DocumentSummary[];
  done?: boolean;
  onPrefetch: (id: string) => void;
}) {
  if (documents.length === 0) return null;
  return (
    <section aria-label={title} className="mt-11">
      <div className="flex items-baseline gap-3 border-b-[1.5px] border-ink pb-2.5">
        <h2 className="text-[22px] leading-tight font-extrabold tracking-[-0.01em]">{title}</h2>
        <span className="eyebrow text-muted">
          {documents.length} {documents.length === 1 ? "document" : "documents"}
        </span>
      </div>
      <div
        className={cn("eyebrow -mx-3 hidden border-b border-track px-3 py-2.5 text-faint", columns)}
        aria-hidden="true"
      >
        <span>Document</span>
        <span>Version</span>
        <span>Review</span>
        <span>Updated</span>
        <span />
      </div>
      <ul>
        {documents.map((document) => (
          <DocumentRow
            key={document.id}
            document={document}
            done={done}
            onPrefetch={() => onPrefetch(document.id)}
          />
        ))}
      </ul>
    </section>
  );
}

function Stat({ value, label }: { value: number; label: string }) {
  return (
    <div className="py-4 pr-5 [&+&]:border-l [&+&]:border-track [&+&]:pl-5 max-sm:[&:nth-child(3)]:border-l-0 max-sm:[&:nth-child(3)]:pl-0">
      <b
        className={cn(
          "block text-[34px] leading-none font-extrabold tracking-[-0.02em] num",
          value > 0 ? "text-pencil-ink" : "text-faint",
        )}
      >
        {value}
      </b>
      <span className="eyebrow mt-2.5 block text-muted">{label}</span>
    </div>
  );
}

export function DocumentsPage() {
  const documents = useQuery(documentsQueryOptions());
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const [uploadOpen, setUploadOpen] = useState(false);
  const sorted = useMemo(() => sortDocuments(documents.data ?? []), [documents.data]);

  const needsYou = sorted.filter(
    (d) => d.currentVersion.status === "failed" || (d.progress?.pending ?? 0) > 0,
  );
  const inProgress = sorted.filter(
    (d) => !needsYou.includes(d) && isActive(d.currentVersion.status),
  );
  const done = sorted.filter((d) => !needsYou.includes(d) && !inProgress.includes(d));

  const total = sorted.reduce((sum, d) => sum + (d.progress?.total ?? 0), 0);
  const pending = sorted.reduce((sum, d) => sum + (d.progress?.pending ?? 0), 0);
  const changed = sorted.reduce((sum, d) => sum + (d.progress?.changed ?? 0), 0);
  const reviewed = total - pending;
  const active = sorted.filter((d) => isActive(d.currentVersion.status)).length;
  const failed = sorted.filter((d) => d.currentVersion.status === "failed").length;

  useEffect(() => {
    function onKeyDown(event: KeyboardEvent) {
      const target = event.target as HTMLElement | null;
      if (target?.closest("input, textarea, select, [contenteditable='true'], dialog")) return;
      if (event.metaKey || event.ctrlKey || event.altKey) return;
      if (event.key === "u") {
        event.preventDefault();
        setUploadOpen(true);
      }
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  const prefetch = (id: string) => prefetchDocument(queryClient, id);

  return (
    <>
      <div className="flex flex-col items-start justify-between gap-6 sm:flex-row sm:items-end">
        <div>
          <p className="eyebrow text-muted">Review queue</p>
          <h1 className="mt-2 text-[44px] leading-[1.05] font-extrabold tracking-[-0.025em]">
            Documents
          </h1>
          <div
            className="mt-[18px] flex h-[5px] w-[420px] max-w-full bg-track"
            role="img"
            aria-label={`${reviewed} of ${total} values reviewed`}
          >
            <span
              className="bg-ink transition-[width] duration-500"
              style={{ width: `${total ? (reviewed / total) * 100 : 0}%` }}
            />
          </div>
          <p className="eyebrow mt-2 text-muted num">
            {total ? `${reviewed} of ${total} values reviewed` : "Nothing extracted yet"}
          </p>
        </div>
        <Button variant="primary" shortcut="U" onClick={() => setUploadOpen(true)}>
          <Upload className="size-4" strokeWidth={2.2} aria-hidden="true" />
          Upload document
        </Button>
      </div>

      <section
        className="mt-9 grid grid-cols-2 border-t-[1.5px] border-b border-ink border-b-track sm:grid-cols-4"
        aria-label="Totals"
      >
        <Stat value={pending} label="Values to review" />
        <Stat value={changed} label="Changed since last version" />
        <Stat value={active} label="Extracting now" />
        <Stat value={failed} label="Failed" />
      </section>

      {documents.isPending ? (
        <div className="mt-11">
          <DocumentSkeletons />
        </div>
      ) : documents.isError && !documents.data ? (
        <div className="mt-11">
          <InlineError message={documents.error.message} onRetry={() => void documents.refetch()} />
        </div>
      ) : sorted.length === 0 ? (
        <div className="mt-11">
          <EmptyState
            eyebrow="No documents yet"
            title="Upload a PDF to start the queue."
            description="Invoices, leases and market reports. Every value comes back with its quote."
            action={
              <Button variant="primary" shortcut="U" onClick={() => setUploadOpen(true)}>
                <Upload className="size-4" strokeWidth={2.2} aria-hidden="true" />
                Upload document
              </Button>
            }
          />
        </div>
      ) : (
        <>
          {documents.isError && (
            <div className="mt-6">
              <InlineError
                message={documents.error.message}
                onRetry={() => void documents.refetch()}
              />
            </div>
          )}
          <Group title="Needs you" documents={needsYou} onPrefetch={prefetch} />
          <Group title="In progress" documents={inProgress} onPrefetch={prefetch} />
          <Group title="Done" documents={done} done onPrefetch={prefetch} />
        </>
      )}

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
