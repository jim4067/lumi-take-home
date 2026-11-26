import { createContext, useContext } from "react";

export interface ToastInput {
  title: string;
  description?: string;
  tone?: "success" | "error" | "info";
}

export interface ToastContextValue {
  toast: (input: ToastInput) => void;
}

export const ToastContext = createContext<ToastContextValue | null>(null);

export function useToast() {
  const context = useContext(ToastContext);
  if (!context) throw new Error("useToast must be used within ToastProvider");
  return context;
}
