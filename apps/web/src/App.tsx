import { Component, useState, type ErrorInfo, type ReactNode } from "react";
import { BrowserRouter, Link, Route, Routes, useParams } from "react-router-dom";
import { QueryClientProvider } from "@tanstack/react-query";
import { FileCheck2 } from "lucide-react";
import { createQueryClient } from "./lib/queries";
import { ToastProvider } from "./components/ToastProvider";
import { DocumentsPage } from "./features/documents/DocumentsPage";
import { DocumentDetailPage } from "./features/documents/DocumentDetailPage";
import { Button } from "./components/ui";

class AppErrorBoundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error("Application error", error, info);
  }

  render() {
    if (this.state.failed) {
      return (
        <main className="flex min-h-screen items-center justify-center bg-canvas p-6">
          <div className="max-w-md text-center">
            <FileCheck2 className="mx-auto size-8 text-accent" aria-hidden="true" />
            <h1 className="mt-4 text-2xl font-semibold text-ink">The review desk could not load</h1>
            <p className="mt-2 text-sm leading-6 text-muted">
              Your saved reviews are safe. Reload the page to reconnect.
            </p>
            <Button variant="primary" className="mt-6" onClick={() => window.location.reload()}>
              Reload review desk
            </Button>
          </div>
        </main>
      );
    }
    return this.props.children;
  }
}

function DocumentDetailRoute() {
  const { id } = useParams();
  return <DocumentDetailPage key={id ?? ""} />;
}

function NotFoundPage() {
  return (
    <div className="py-24 text-center">
      <p className="text-sm font-semibold text-accent">404</p>
      <h1 className="mt-2 font-serif text-3xl font-semibold text-ink">
        That page is not in this file.
      </h1>
      <p className="mt-3 text-sm text-muted">Return to the review queue to find your documents.</p>
      <Link
        to="/"
        className="mt-6 inline-flex h-9 items-center rounded-md bg-ink px-3.5 text-sm font-medium text-white"
      >
        Back to documents
      </Link>
    </div>
  );
}

export default function App() {
  const [queryClient] = useState(createQueryClient);
  return (
    <AppErrorBoundary>
      <QueryClientProvider client={queryClient}>
        <ToastProvider>
          <BrowserRouter>
            <div className="min-h-screen bg-canvas">
              <header className="sticky top-0 z-30 border-b border-line bg-canvas/85 backdrop-blur-md">
                <div className="mx-auto flex h-12 max-w-[1480px] items-center justify-between px-4 sm:px-6">
                  <Link
                    to="/"
                    className="flex items-center gap-2 rounded-md"
                    aria-label="Lomi review desk home"
                  >
                    <span className="flex size-6 items-center justify-center rounded-md bg-ink text-white">
                      <FileCheck2 className="size-3.5" strokeWidth={2.25} aria-hidden="true" />
                    </span>
                    <span className="font-serif text-[17px] font-semibold tracking-tight text-ink">
                      Lomi
                    </span>
                    <span className="ml-1 hidden text-sm text-faint sm:inline">/</span>
                    <span className="hidden text-sm font-medium text-muted sm:inline">
                      Review desk
                    </span>
                  </Link>
                  <div className="flex items-center gap-4 text-xs text-muted">
                    <span className="hidden items-center gap-1.5 md:inline-flex">
                      <span className="size-1.5 rounded-full bg-success" aria-hidden="true" />
                      Every value traced to its source
                    </span>
                  </div>
                </div>
              </header>
              <main className="mx-auto max-w-[1480px] px-4 pb-16 sm:px-6">
                <Routes>
                  <Route path="/" element={<DocumentsPage />} />
                  <Route path="/documents/:id" element={<DocumentDetailRoute />} />
                  <Route path="*" element={<NotFoundPage />} />
                </Routes>
              </main>
            </div>
          </BrowserRouter>
        </ToastProvider>
      </QueryClientProvider>
    </AppErrorBoundary>
  );
}
