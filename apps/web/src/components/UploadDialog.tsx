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

  const types = [
    { value: "invoice", label: "Invoice" },
    { value: "lease", label: "Lease" },
    { value: "market_report", label: "Market report" },
  ];

  return (
    <dialog
      ref={dialogRef}
      className="m-auto w-[min(30rem,calc(100vw-2rem))] border-[1.5px] border-ink bg-paper p-0 text-ink shadow-[8px_8px_0_var(--color-ink)]"
      aria-labelledby="upload-title"
      onCancel={(event) => {
        if (pending) event.preventDefault();
        else resetAndClose();
      }}
      onClose={resetAndClose}
    >
      <div className="flex items-center justify-between gap-4 border-b-[1.5px] border-ink px-[18px] py-3.5">
        <div className="min-w-0">
          <h2 id="upload-title" className="text-xl font-extrabold">
            {mode.kind === "document" ? "Upload document" : "Upload new version"}
          </h2>
          {mode.kind === "version" && (
            <p className="truncate text-[13px] text-muted">{mode.documentTitle}</p>
          )}
        </div>
        <button
          type="button"
          className="grid size-8 shrink-0 cursor-pointer place-items-center border-[1.5px] border-ink bg-paper hover:bg-wash"
          onClick={resetAndClose}
          aria-label="Close upload dialog"
          disabled={pending}
        >
          <X className="size-4" aria-hidden="true" />
        </button>
      </div>
      <form onSubmit={onSubmit} aria-busy={pending}>
        <div className="grid gap-4 p-[18px]">
          {mode.kind === "document" && (
            <>
              <div className="grid gap-1.5">
                <span className="eyebrow" id="document-type-label">
                  Type
                </span>
                <div className="flex" role="group" aria-labelledby="document-type-label">
                  {types.map((option) => (
                    <button
                      key={option.value}
                      type="button"
                      aria-pressed={type === option.value}
                      disabled={pending}
                      onClick={() => setType(option.value)}
                      className={cn(
                        "-ml-[1.5px] h-9 flex-1 cursor-pointer border-[1.5px] border-ink text-[11px] font-bold tracking-[0.12em] uppercase first:ml-0",
                        type === option.value ? "bg-ink text-paper" : "bg-paper hover:bg-wash",
                      )}
                    >
                      {option.label}
                    </button>
                  ))}
                </div>
              </div>
              <label className="grid gap-1.5">
                <span className="eyebrow">
                  Title{" "}
                  <span className="font-normal tracking-normal text-faint normal-case">
                    optional
                  </span>
                </span>
                <input
                  id="document-title"
                  type="text"
                  value={title}
                  onChange={(event) => setTitle(event.target.value)}
                  className="field-input"
                  placeholder="Defaults to the file name"
                  autoComplete="off"
                  maxLength={200}
                  disabled={pending}
                />
              </label>
            </>
          )}
          <label
            className={cn(
              "grid cursor-pointer justify-items-center gap-1.5 border-[1.5px] border-dashed border-ink px-[18px] py-[26px] text-center has-focus-visible:outline-2 has-focus-visible:outline-pencil-ink",
              (dragging || file) && "tone",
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
              <FileUp className="size-[22px]" aria-hidden="true" />
            ) : (
              <UploadCloud className="size-[22px]" aria-hidden="true" />
            )}
            {file ? (
              <>
                <b className="max-w-full truncate bg-paper px-1 text-[15px]">{file.name}</b>
                <span className="bg-paper px-1 text-[13px] text-muted">
                  {formatFileSize(file.size)} · choose another
                </span>
              </>
            ) : (
              <>
                <b className="text-[15px]">Drop a PDF here</b>
                <span id="file-hint" className="text-[13px] text-muted">
                  or <span className="link">browse files</span>
                </span>
              </>
            )}
          </label>
          {error && (
            <p
              id="upload-error"
              className="flex items-center gap-2 bg-ink px-3 py-2 text-[13px] text-paper"
              role="alert"
            >
              {error}
            </p>
          )}
        </div>
        <div className="flex items-center justify-end gap-5 border-t border-track px-[18px] py-3.5">
          <Button variant="link" onClick={resetAndClose} disabled={pending}>
            Cancel
          </Button>
          <Button
            type="submit"
            size="sm"
            variant="primary"
            shortcut="↵"
            loading={pending}
            disabled={!file}
          >
            {pending ? "Uploading" : "Upload"}
          </Button>
        </div>
      </form>
    </dialog>
  );
}
