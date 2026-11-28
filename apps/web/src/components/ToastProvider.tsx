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
        "pointer-events-auto flex items-start gap-3 border-[1.5px] border-ink p-3.5 shadow-[5px_5px_0_var(--color-ink)]",
        tone === "error" ? "bg-ink text-paper" : "bg-paper",
      )}
      role={tone === "error" ? "alert" : "status"}
    >
      <Icon
        className={cn(
          "mt-0.5 size-5 shrink-0",
          tone === "success" && "text-pencil-ink",
          tone === "info" && "text-pencil-ink",
        )}
        aria-hidden="true"
      />
      <div className="min-w-0 flex-1">
        <p className="text-sm font-bold">{toast.title}</p>
        {toast.description && (
          <p className="mt-0.5 text-[13px] leading-5 opacity-70">{toast.description}</p>
        )}
      </div>
      <button
        type="button"
        className="-m-1.5 inline-flex size-8 cursor-pointer items-center justify-center opacity-60 hover:opacity-100"
        onClick={onDismiss}
        aria-label="Dismiss notification"
      >
        <X className="size-4" aria-hidden="true" />
      </button>
    </div>
  );
}
