import { Component, useState, type ErrorInfo, type ReactNode } from "react";
import { BrowserRouter, Link, Route, Routes, useParams } from "react-router-dom";
import { QueryClientProvider, useQuery } from "@tanstack/react-query";
import { isActive } from "@lomi/contracts";
import { createQueryClient, documentsQueryOptions } from "./lib/queries";
import { ToastProvider } from "./components/ToastProvider";
import { DocumentsPage } from "./features/documents/DocumentsPage";
import { DocumentDetailPage } from "./features/documents/DocumentDetailPage";
import { Button } from "./components/ui";
import { cn } from "./lib/cn";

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
        <main className="mx-auto max-w-xl px-8 py-24">
          <p className="eyebrow text-muted">Review desk</p>
          <h1 className="mt-2 text-4xl font-extrabold tracking-[-0.025em]">
            The page could not load.
          </h1>
          <p className="mt-3 text-muted">Your saved reviews are safe. Reload to reconnect.</p>
          <Button variant="primary" className="mt-6" onClick={() => window.location.reload()}>
            Reload
          </Button>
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
    <div className="py-24">
      <p className="eyebrow text-muted">404</p>
      <h1 className="mt-2 text-[44px] leading-tight font-extrabold tracking-[-0.025em]">
        That page isn't in this file.
      </h1>
      <Link to="/" className="link mt-6">
        Back to documents
      </Link>
    </div>
  );
}

function LiveIndicator() {
  const { data } = useQuery(documentsQueryOptions());
  if (!data) return null;
  const active = data.filter((document) => isActive(document.currentVersion.status)).length;
  return (
    <span className="eyebrow flex items-center gap-2 text-muted" aria-live="polite">
      <i className={cn("size-[7px]", active ? "bg-pencil-ink" : "bg-faint")} aria-hidden="true" />
      {active ? `Extracting ${active}` : "Up to date"}
    </span>
  );
}

export default function App() {
  const [queryClient] = useState(createQueryClient);
  return (
    <AppErrorBoundary>
      <QueryClientProvider client={queryClient}>
        <ToastProvider>
          <BrowserRouter>
            <div className="min-h-screen bg-paper">
              <header className="sticky top-0 z-30 flex h-[60px] items-center gap-4 border-b-[1.5px] border-ink bg-paper px-5 sm:px-8">
                <Link
                  to="/"
                  className="flex items-center gap-3 text-ink"
                  aria-label="Lomi review desk home"
                >
                  <span className="relative grid size-[26px] place-items-center bg-ink text-[15px] font-extrabold text-paper after:absolute after:inset-x-0 after:-bottom-[5px] after:h-[3px] after:bg-pencil-2">
                    L
                  </span>
                  <span className="text-xl font-extrabold tracking-[-0.01em]">Lomi</span>
                </Link>
                <span className="hidden h-[22px] w-px bg-track sm:block" aria-hidden="true" />
                <span className="eyebrow hidden text-muted sm:inline">Review desk</span>
                <div className="ml-auto">
                  <LiveIndicator />
                </div>
              </header>
              <main className="mx-auto max-w-[1240px] px-5 pt-10 pb-24 sm:px-8">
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
