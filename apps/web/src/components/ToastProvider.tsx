import { useCallback, useMemo, useState, type ReactNode } from "react";
import { CircleAlert, CircleCheck, Info, X, type LucideIcon } from "lucide-react";
import { cn } from "../lib/cn";
import { ToastContext, type ToastInput } from "./toast-context";

interface Toast extends ToastInput {
  id: number;
}

export function ToastProvider({ children }: { children: ReactNode }) {
  const [toasts, setToasts] = useState<Toast[]>([]);
  const dismiss = useCallback((id: number) => {
    setToasts((current) => current.filter((toast) => toast.id !== id));
  }, []);
  const toast = useCallback(
    (input: ToastInput) => {
      const id = Date.now() + Math.random();
      setToasts((current) => [...current.slice(-2), { ...input, id }]);
      window.setTimeout(() => dismiss(id), 5000);
    },
    [dismiss],
  );
  const value = useMemo(() => ({ toast }), [toast]);

  return (
    <ToastContext.Provider value={value}>
      {children}
      <div
        className="pointer-events-none fixed right-4 bottom-4 z-50 flex w-[min(24rem,calc(100vw-2rem))] flex-col gap-3"
        aria-live="polite"
        aria-atomic="false"
      >
        {toasts.map((item) => (
          <ToastMessage key={item.id} toast={item} onDismiss={() => dismiss(item.id)} />
        ))}
      </div>
    </ToastContext.Provider>
  );
}

function ToastMessage({ toast, onDismiss }: { toast: Toast; onDismiss: () => void }) {
  const tone = toast.tone ?? "info";
  const Icon: LucideIcon = tone === "success" ? CircleCheck : tone === "error" ? CircleAlert : Info;
  return (
    <div
      className={cn(
        "pointer-events-auto flex items-start gap-3 rounded-xl border bg-surface p-4 shadow-lg",
        tone === "error" ? "border-danger/30" : "border-line",
      )}
      role={tone === "error" ? "alert" : "status"}
    >
      <Icon
        className={cn(
          "mt-0.5 size-5 shrink-0",
          tone === "success" && "text-success",
          tone === "error" && "text-danger",
          tone === "info" && "text-accent",
        )}
        aria-hidden="true"
      />
      <div className="min-w-0 flex-1">
        <p className="text-sm font-semibold text-ink">{toast.title}</p>
        {toast.description && (
          <p className="mt-1 text-sm leading-5 text-muted">{toast.description}</p>
        )}
      </div>
      <button
        type="button"
        className="-m-2 inline-flex min-h-10 min-w-10 cursor-pointer items-center justify-center rounded-lg text-muted transition-colors duration-150 hover:bg-subtle hover:text-ink"
        onClick={onDismiss}
        aria-label="Dismiss notification"
      >
        <X className="size-4" aria-hidden="true" />
      </button>
    </div>
  );
}
