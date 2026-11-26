import { act, renderHook, screen, waitFor } from "@testing-library/react";
import { QueryClientProvider } from "@tanstack/react-query";
import { HttpResponse, http } from "msw";
import { setupServer } from "msw/node";
import type { ReactNode } from "react";
import type { DocumentDetail } from "@lomi/contracts";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ToastProvider } from "../components/ToastProvider";
import { createHandlers } from "../mocks/handlers";
import { extractedInvoice } from "../test/fixtures";
import { createQueryClient, documentKey } from "./queries";
import { useReviewMutation } from "./mutations";

describe("optimistic reviews", () => {
  const fixture = extractedInvoice();
  const server = setupServer(...createHandlers(fixture.database));
  let queryClient: ReturnType<typeof createQueryClient>;

  beforeEach(() => {
    server.listen();
    const interceptedFetch = globalThis.fetch;
    vi.stubGlobal("fetch", (input: RequestInfo | URL, init?: RequestInit) => {
      if (typeof input === "string" && input.startsWith("/")) {
        return interceptedFetch(new URL(input, window.location.origin), init);
      }
      return interceptedFetch(input, init);
    });
    queryClient = createQueryClient();
    queryClient.setQueryData(documentKey(fixture.document.id), fixture.detail);
    queryClient.setQueryData(documentKey(fixture.document.id, 1), fixture.detail);
    queryClient.setQueryData(["documents"], [fixture.summary]);
  });

  afterEach(() => {
    server.resetHandlers();
    server.close();
    queryClient.clear();
    vi.unstubAllGlobals();
  });

  it("updates current detail caches immediately and rolls back a failed correction", async () => {
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    server.use(
      http.post("/api/values/:id/review", async () => {
        await gate;
        return HttpResponse.json(
          { error: { code: "SERVER_ERROR", message: "Review storage is unavailable." } },
          { status: 500 },
        );
      }),
    );
    const onConflict = vi.fn();
    const wrapper = ({ children }: { children: ReactNode }) => (
      <QueryClientProvider client={queryClient}>
        <ToastProvider>{children}</ToastProvider>
      </QueryClientProvider>
    );
    const { result } = renderHook(() => useReviewMutation(fixture.document.id, onConflict), {
      wrapper,
    });
    const value = fixture.detail.values[0];
    let mutation!: ReturnType<typeof result.current.mutateAsync>;
    let rejection!: Promise<Error>;

    act(() => {
      mutation = result.current.mutateAsync({
        value,
        review: { action: "correct", correctedValue: "9999.99", note: "Corrected in test" },
      });
      rejection = mutation.then(
        () => {
          throw new Error("Expected the review to fail");
        },
        (error: unknown) => error as Error,
      );
    });

    await waitFor(() => {
      const optimistic = queryClient.getQueryData<DocumentDetail>(documentKey(fixture.document.id));
      expect(optimistic?.values[0]).toMatchObject({
        reviewStatus: "corrected",
        effectiveValue: "9999.99",
      });
      expect(optimistic?.progress).toMatchObject({ pending: 4, corrected: 1 });
    });
    expect(
      queryClient.getQueryData<DocumentDetail>(documentKey(fixture.document.id, 1))?.values[0],
    ).toMatchObject({
      id: value.id,
      reviewStatus: "corrected",
    });

    await act(async () => {
      release();
      await expect(rejection).resolves.toHaveProperty("message", "Review storage is unavailable.");
    });

    await waitFor(() => {
      const restored = queryClient.getQueryData<DocumentDetail>(documentKey(fixture.document.id));
      expect(restored?.values[0]).toMatchObject({
        reviewStatus: "pending",
        effectiveValue: value.value,
      });
      expect(restored?.progress).toMatchObject({ pending: 5, corrected: 0 });
    });
    expect(onConflict).not.toHaveBeenCalled();
    expect(await screen.findByText("Review not saved")).toBeInTheDocument();
  });
});
