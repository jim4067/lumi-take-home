import { useEffect, useRef, useState, type DragEvent, type FormEvent } from "react";
import { FileUp, UploadCloud, X } from "lucide-react";
import type { UploadResponse } from "@lomi/contracts";
import { useUploadDocument, useUploadVersion } from "../lib/mutations";
import { formatFileSize } from "../lib/format";
import { Button } from "./ui";
import { cn } from "../lib/cn";

type UploadMode =
  | { kind: "document" }
  | { kind: "version"; documentId: string; documentTitle: string };

interface UploadDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  mode: UploadMode;
  onUploaded: (response: UploadResponse) => void;
}

export function UploadDialog({ open, onOpenChange, mode, onUploaded }: UploadDialogProps) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const [file, setFile] = useState<File | null>(null);
  const [type, setType] = useState("invoice");
  const [title, setTitle] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [dragging, setDragging] = useState(false);
  const uploadDocument = useUploadDocument();
  const uploadVersion = useUploadVersion(mode.kind === "version" ? mode.documentId : "");
  const pending = uploadDocument.isPending || uploadVersion.isPending;

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    if (open && !dialog.open) dialog.showModal();
    if (!open && dialog.open) dialog.close();
  }, [open]);

  function resetAndClose() {
    setFile(null);
    setError(null);
    setTitle("");
    setType("invoice");
    onOpenChange(false);
  }

  function selectFile(selected: File | undefined) {
    setError(null);
    if (!selected) return;
    if (selected.type !== "application/pdf" && !selected.name.toLowerCase().endsWith(".pdf")) {
      setError("Choose a PDF document.");
      return;
    }
    setFile(selected);
  }

  function onDrop(event: DragEvent<HTMLLabelElement>) {
    event.preventDefault();
    setDragging(false);
    selectFile(event.dataTransfer.files[0]);
  }

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!file) {
      setError("Choose a PDF document to upload.");
      inputRef.current?.focus();
      return;
    }
    setError(null);
    try {
      const response =
        mode.kind === "document"
          ? await uploadDocument.mutateAsync({ type, title, file })
          : await uploadVersion.mutateAsync(file);
      resetAndClose();
      onUploaded(response);
    } catch (uploadError) {
      setError(
        uploadError instanceof Error ? uploadError.message : "Upload failed. Please try again.",
      );
    }
  }

  return (
    <dialog
      ref={dialogRef}
      className="m-auto w-[min(30rem,calc(100vw-2rem))] rounded-xl border border-line bg-surface p-0 text-ink shadow-pop"
      aria-labelledby="upload-title"
      onCancel={(event) => {
        if (pending) event.preventDefault();
        else resetAndClose();
      }}
      onClose={resetAndClose}
    >
      <div className="flex items-start justify-between gap-4 border-b border-line px-5 py-4">
        <div>
          <h2
            id="upload-title"
            className="font-serif text-xl font-semibold tracking-tight text-ink"
          >
            {mode.kind === "document" ? "Upload a document" : "Upload a new version"}
          </h2>
          <p className="mt-1 text-sm leading-5 text-muted">
            {mode.kind === "document" ? "Add a PDF for extraction and review." : mode.documentTitle}
          </p>
        </div>
        <button
          type="button"
          className="-m-2 inline-flex size-10 shrink-0 cursor-pointer items-center justify-center rounded-lg text-muted transition-colors duration-150 hover:bg-subtle hover:text-ink"
          onClick={resetAndClose}
          aria-label="Close upload dialog"
          disabled={pending}
        >
          <X className="size-5" aria-hidden="true" />
        </button>
      </div>
      <form onSubmit={onSubmit} className="space-y-4 px-5 py-5" aria-busy={pending}>
        {mode.kind === "document" && (
          <>
            <div>
              <label htmlFor="document-type" className="mb-1 block text-xs font-medium text-ink">
                Document type <span className="text-danger">*</span>
              </label>
              <select
                id="document-type"
                value={type}
                onChange={(event) => setType(event.target.value)}
                className="h-9 w-full rounded-md border border-line-strong bg-surface px-3 text-sm text-ink shadow-card focus:border-accent focus:outline-none focus:ring-3 focus:ring-accent/15"
                required
                autoComplete="off"
                disabled={pending}
              >
                <option value="invoice">Invoice</option>
                <option value="lease">Lease</option>
                <option value="market_report">Market report</option>
              </select>
            </div>
            <div>
              <label htmlFor="document-title" className="mb-1 block text-xs font-medium text-ink">
                Title <span className="font-normal text-muted">(optional)</span>
              </label>
              <input
                id="document-title"
                type="text"
                value={title}
                onChange={(event) => setTitle(event.target.value)}
                className="h-9 w-full rounded-md border border-line-strong bg-surface px-3 text-sm text-ink shadow-card focus:border-accent focus:outline-none focus:ring-3 focus:ring-accent/15 placeholder:text-muted"
                placeholder="e.g. January supplier invoice"
                autoComplete="off"
                maxLength={200}
                disabled={pending}
              />
              <p className="mt-1.5 text-xs text-muted">Defaults to the file name.</p>
            </div>
          </>
        )}
        <div>
          <span className="mb-1 block text-xs font-medium text-ink">
            PDF file <span className="text-danger">*</span>
          </span>
          <label
            className={cn(
              "flex min-h-36 cursor-pointer flex-col items-center justify-center rounded-lg border border-dashed border-line-strong bg-canvas/60 px-4 py-6 hover:border-faint text-center transition-colors duration-150 has-focus-visible:ring-2 has-focus-visible:ring-accent has-focus-visible:ring-offset-2",
              dragging && "border-accent bg-accent-soft",
              file && "border-success bg-success-soft",
            )}
            onDragOver={(event) => {
              event.preventDefault();
              setDragging(true);
            }}
            onDragLeave={() => setDragging(false)}
            onDrop={onDrop}
          >
            <input
              ref={inputRef}
              type="file"
              className="sr-only"
              accept=".pdf,application/pdf"
              onChange={(event) => selectFile(event.target.files?.[0])}
              disabled={pending}
              aria-describedby={error ? "upload-error" : "file-hint"}
            />
            {file ? (
              <FileUp className="mb-3 size-7 text-success" aria-hidden="true" />
            ) : (
              <UploadCloud className="mb-3 size-7 text-accent" aria-hidden="true" />
            )}
            {file ? (
              <>
                <span className="max-w-full truncate text-sm font-semibold text-ink">
                  {file.name}
                </span>
                <span className="mt-1 text-xs text-muted">
                  {formatFileSize(file.size)} · Choose another file
                </span>
              </>
            ) : (
              <>
                <span className="text-sm font-semibold text-ink">Drop a PDF here, or browse</span>
                <span id="file-hint" className="mt-1 text-xs text-muted">
                  One PDF per upload
                </span>
              </>
            )}
          </label>
        </div>
        {error && (
          <p
            id="upload-error"
            className="rounded-lg bg-danger-soft px-3 py-2 text-sm text-danger"
            role="alert"
          >
            {error}
          </p>
        )}
        <div className="flex flex-col-reverse gap-2 border-t border-line pt-4 sm:flex-row sm:justify-end">
          <Button onClick={resetAndClose} disabled={pending}>
            Cancel
          </Button>
          <Button type="submit" variant="primary" loading={pending} disabled={!file}>
            <FileUp className="size-4" aria-hidden="true" />
            {pending
              ? "Uploading…"
              : mode.kind === "document"
                ? "Upload document"
                : "Upload version"}
          </Button>
        </div>
      </form>
    </dialog>
  );
}
