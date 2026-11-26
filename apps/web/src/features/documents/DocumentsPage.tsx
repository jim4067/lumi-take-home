import { useMemo, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { isActive, type DocumentSummary } from "@lomi/contracts";
import { ArrowRight, FilePlus2, Files, Inbox, RefreshCw, RotateCcw } from "lucide-react";
import { documentsQueryOptions } from "../../lib/queries";
import { prefetchDocument, useRetryDocument } from "../../lib/mutations";
import { sortDocuments } from "../../lib/review";
import {
  Button,
  DocumentSkeletons,
  EmptyState,
  InlineError,
  ReviewProgress,
  StatusChip,
  TypeBadge,
} from "../../components/ui";
import { UploadDialog } from "../../components/UploadDialog";

function RetryButton({
  document,
  compact = false,
}: {
  document: DocumentSummary;
  compact?: boolean;
}) {
  const retry = useRetryDocument(document.id);
  return (
    <Button
      size="sm"
      variant="danger"
      onClick={() => retry.mutate()}
      loading={retry.isPending}
      className={compact ? "w-full" : undefined}
    >
      <RotateCcw className="size-3.5" aria-hidden="true" />
      Retry
    </Button>
  );
}

export function DocumentsPage() {
  const documents = useQuery(documentsQueryOptions());
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const [uploadOpen, setUploadOpen] = useState(false);
  const sorted = useMemo(() => sortDocuments(documents.data ?? []), [documents.data]);
  const pending = sorted.reduce((total, document) => total + (document.progress?.pending ?? 0), 0);
  const active = sorted.filter((document) => isActive(document.currentVersion.status)).length;
  const failed = sorted.filter((document) => document.currentVersion.status === "failed").length;

  function prefetch(id: string) {
    prefetchDocument(queryClient, id);
  }

  return (
    <>
      <section className="flex flex-col gap-6 py-8 sm:flex-row sm:items-end sm:justify-between sm:py-10">
        <div>
          <p className="mb-2 text-xs font-semibold tracking-[0.16em] text-accent uppercase">
            Review queue
          </p>
          <h1 className="text-3xl font-semibold tracking-[-0.035em] text-ink sm:text-4xl">
            Document review
          </h1>
          <p className="mt-3 max-w-2xl text-sm leading-6 text-muted sm:text-base">
            Resolve changed values, confirm gaps, and approve what extraction got right.
          </p>
        </div>
        <Button variant="primary" onClick={() => setUploadOpen(true)} className="w-full sm:w-auto">
          <FilePlus2 className="size-4" aria-hidden="true" />
          Upload document
        </Button>
      </section>

      <section
        className="mb-8 grid grid-cols-3 rounded-xl border border-line bg-surface"
        aria-label="Review overview"
      >
        <div className="border-r border-line px-4 py-5 sm:px-6">
          <p className="text-2xl font-semibold tracking-tight text-ink sm:text-3xl">{pending}</p>
          <p className="mt-1 text-xs leading-5 text-muted sm:text-sm">Values awaiting review</p>
        </div>
        <div className="border-r border-line px-4 py-5 sm:px-6">
          <p className="text-2xl font-semibold tracking-tight text-ink sm:text-3xl">{active}</p>
          <p className="mt-1 text-xs leading-5 text-muted sm:text-sm">Being extracted</p>
        </div>
        <div className="px-4 py-5 sm:px-6">
          <p className="text-2xl font-semibold tracking-tight text-ink sm:text-3xl">
            {sorted.length}
          </p>
          <p className="mt-1 text-xs leading-5 text-muted sm:text-sm">
            Total documents{failed > 0 ? ` · ${failed} failed` : ""}
          </p>
        </div>
      </section>

      <section aria-labelledby="documents-heading">
        <div className="mb-4 flex items-center justify-between gap-4">
          <div className="flex items-baseline gap-3">
            <h2 id="documents-heading" className="text-lg font-semibold text-ink">
              Documents
            </h2>
            <span className="text-xs text-muted">Attention first</span>
          </div>
          {documents.data && (
            <span className="inline-flex items-center gap-1.5 text-xs text-muted">
              <RefreshCw className="size-3.5" aria-hidden="true" />
              Updates automatically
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
              <div className="mb-4">
                <InlineError
                  message={documents.error.message}
                  onRetry={() => void documents.refetch()}
                />
              </div>
            )}
            <div className="hidden overflow-hidden rounded-xl border border-line bg-surface md:block">
              <table className="w-full border-collapse text-left">
                <thead>
                  <tr className="border-b border-line bg-canvas text-xs font-semibold tracking-wide text-muted uppercase">
                    <th className="px-5 py-3.5">Document</th>
                    <th className="px-5 py-3.5">Version & status</th>
                    <th className="w-72 px-5 py-3.5">Review progress</th>
                    <th className="w-28 px-5 py-3.5">
                      <span className="sr-only">Actions</span>
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {sorted.map((document) => (
                    <tr
                      key={document.id}
                      className="border-b border-line transition-colors duration-150 last:border-0 hover:bg-canvas/70"
                      onMouseEnter={() => prefetch(document.id)}
                    >
                      <td className="max-w-sm px-5 py-5">
                        <Link
                          to={`/documents/${document.id}`}
                          onFocus={() => prefetch(document.id)}
                          className="block w-fit rounded-sm text-sm font-semibold text-ink decoration-accent underline-offset-4 hover:underline"
                        >
                          {document.title}
                        </Link>
                        <div className="mt-2">
                          <TypeBadge type={document.type} />
                        </div>
                        {document.currentVersion.status === "failed" && (
                          <p className="mt-2 max-w-xs text-xs leading-5 text-danger">
                            {document.currentVersion.lastError}
                          </p>
                        )}
                      </td>
                      <td className="px-5 py-5">
                        <div className="flex flex-col items-start gap-2">
                          <span className="text-sm font-semibold text-ink">
                            v{document.currentVersion.versionNo}
                          </span>
                          <StatusChip status={document.currentVersion.status} />
                        </div>
                      </td>
                      <td className="px-5 py-5">
                        <ReviewProgress progress={document.progress} compact />
                      </td>
                      <td className="px-5 py-5">
                        <div className="flex items-center justify-end gap-2">
                          {document.currentVersion.status === "failed" && (
                            <RetryButton document={document} />
                          )}
                          <Link
                            to={`/documents/${document.id}`}
                            onFocus={() => prefetch(document.id)}
                            className="inline-flex size-10 items-center justify-center rounded-lg text-muted transition-colors duration-150 hover:bg-subtle hover:text-ink"
                            aria-label={`Review ${document.title}`}
                          >
                            <ArrowRight className="size-4" aria-hidden="true" />
                          </Link>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            <div className="space-y-4 md:hidden">
              {sorted.map((document) => (
                <article
                  key={document.id}
                  className="rounded-xl border border-line bg-surface p-5"
                  onMouseEnter={() => prefetch(document.id)}
                >
                  <div className="flex items-start justify-between gap-3">
                    <TypeBadge type={document.type} />
                    <StatusChip status={document.currentVersion.status} />
                  </div>
                  <Link
                    to={`/documents/${document.id}`}
                    onFocus={() => prefetch(document.id)}
                    className="mt-4 block w-fit rounded-sm text-base font-semibold text-ink"
                  >
                    {document.title}
                  </Link>
                  <p className="mt-1 text-xs font-medium text-muted">
                    Current version · v{document.currentVersion.versionNo}
                  </p>
                  {document.currentVersion.status === "failed" && (
                    <p className="mt-3 text-xs leading-5 text-danger">
                      {document.currentVersion.lastError}
                    </p>
                  )}
                  <div className="mt-5">
                    <ReviewProgress progress={document.progress} />
                  </div>
                  <div className="mt-5 flex gap-2 border-t border-line pt-4">
                    {document.currentVersion.status === "failed" && (
                      <RetryButton document={document} compact />
                    )}
                    <Link
                      to={`/documents/${document.id}`}
                      onFocus={() => prefetch(document.id)}
                      className="inline-flex min-h-10 flex-1 items-center justify-center gap-2 rounded-lg border border-line bg-surface px-3 py-2 text-xs font-semibold text-ink"
                    >
                      Open review
                      <ArrowRight className="size-4" aria-hidden="true" />
                    </Link>
                  </div>
                </article>
              ))}
            </div>
          </>
        )}
      </section>

      {!documents.isPending && !documents.isError && sorted.length > 0 && (
        <p className="mt-5 flex items-center justify-center gap-2 text-center text-xs text-muted">
          <Files className="size-3.5" aria-hidden="true" />
          Failed and unreviewed documents stay at the top.
        </p>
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
