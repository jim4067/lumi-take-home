import { DocumentDetail, DocumentSummary, type ReviewRequest, type Value } from "@lomi/contracts";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useToast } from "../components/toast-context";
import { api, ApiRequestError } from "./api";

interface ReviewVariables {
  value: Value;
  review: ReviewRequest;
}

function reviewedValue(value: Value, review: ReviewRequest): Value {
  const corrected = review.action === "correct";
  return {
    ...value,
    reviewStatus: corrected ? "corrected" : "approved",
    effectiveValue: corrected ? review.correctedValue : value.value,
    latestReview: {
      id: `optimistic-${Date.now()}`,
      action: review.action,
      correctedValue: corrected ? review.correctedValue : null,
      note: review.note?.trim() || null,
      carriedFromVersionNo: null,
      createdAt: new Date().toISOString(),
    },
  };
}

function withReview(detail: DocumentDetail, variables: ReviewVariables) {
  if (
    !detail.version.isCurrent ||
    !detail.values.some((value) => value.id === variables.value.id)
  ) {
    return detail;
  }
  const values = detail.values.map((value) =>
    value.id === variables.value.id ? reviewedValue(value, variables.review) : value,
  );
  const progress = detail.progress
    ? {
        ...detail.progress,
        pending: values.filter((value) => value.reviewStatus === "pending").length,
        approved: values.filter((value) => value.reviewStatus === "approved").length,
        corrected: values.filter((value) => value.reviewStatus === "corrected").length,
        carriedOver: values.filter((value) => value.reviewStatus === "carried_over").length,
        changed: values.filter((value) => value.changed && value.reviewStatus === "pending").length,
      }
    : null;
  return { ...detail, values, progress };
}

export function useReviewMutation(documentId: string, onConflict: () => void) {
  const queryClient = useQueryClient();
  const { toast } = useToast();

  return useMutation({
    mutationFn: ({ value, review }: ReviewVariables) => api.reviewValue(value.id, review),
    onMutate: async (variables) => {
      await Promise.all([
        queryClient.cancelQueries({ queryKey: ["document", documentId] }),
        queryClient.cancelQueries({ queryKey: ["documents"] }),
      ]);
      const previous = queryClient.getQueriesData<DocumentDetail>({
        queryKey: ["document", documentId],
      });
      for (const [key, detail] of previous) {
        if (detail) queryClient.setQueryData<DocumentDetail>(key, withReview(detail, variables));
      }
      return { previous };
    },
    onError: (error, _variables, context) => {
      for (const [key, detail] of context?.previous ?? []) {
        queryClient.setQueryData(key, detail);
      }
      toast({
        title:
          error instanceof ApiRequestError && error.status === 409
            ? "Version changed"
            : "Review not saved",
        description: error.message,
        tone: "error",
      });
      if (error instanceof ApiRequestError && error.status === 409) onConflict();
    },
    onSettled: () => {
      void queryClient.invalidateQueries({ queryKey: ["documents"] });
      void queryClient.invalidateQueries({ queryKey: ["document", documentId] });
    },
  });
}

interface NewDocumentVariables {
  type: string;
  title: string;
  file: File;
}

export function useUploadDocument() {
  const queryClient = useQueryClient();
  const { toast } = useToast();
  return useMutation({
    mutationFn: ({ type, title, file }: NewDocumentVariables) =>
      api.uploadDocument(type, title, file),
    onMutate: async ({ type, title, file }) => {
      await queryClient.cancelQueries({ queryKey: ["documents"] });
      const previous = queryClient.getQueryData<DocumentSummary[]>(["documents"]);
      const now = new Date().toISOString();
      const id = `optimistic-${Date.now()}`;
      const placeholder: DocumentSummary = {
        id,
        type: DocumentSummary.shape.type.parse(type),
        title: title.trim() || file.name.replace(/\.pdf$/i, ""),
        currentVersion: {
          id: `${id}-version`,
          versionNo: 1,
          status: "queued",
          lastError: null,
          attempt: 1,
          createdAt: now,
          updatedAt: now,
        },
        progress: null,
        updatedAt: now,
      };
      queryClient.setQueryData<DocumentSummary[]>(
        ["documents"],
        [placeholder, ...(previous ?? [])],
      );
      return { previous, placeholderId: id };
    },
    onSuccess: (response, _variables, context) => {
      queryClient.setQueryData<DocumentSummary[]>(["documents"], (current) => {
        const withoutPlaceholder = (current ?? []).filter(
          (document) => document.id !== context?.placeholderId,
        );
        return [
          response.document,
          ...withoutPlaceholder.filter((document) => document.id !== response.document.id),
        ];
      });
      toast({
        title: response.deduplicated
          ? "Already uploaded — no re-extraction needed"
          : "Document uploaded",
        description: response.deduplicated
          ? "Opening the existing document."
          : "Extraction is queued; values will appear automatically.",
        tone: response.deduplicated ? "info" : "success",
      });
    },
    onError: (error, _variables, context) => {
      queryClient.setQueryData(["documents"], context?.previous);
      toast({ title: "Upload failed", description: error.message, tone: "error" });
    },
    onSettled: () => void queryClient.invalidateQueries({ queryKey: ["documents"] }),
  });
}

export function useUploadVersion(documentId: string) {
  const queryClient = useQueryClient();
  const { toast } = useToast();
  return useMutation({
    mutationFn: (file: File) => api.uploadVersion(documentId, file),
    onSuccess: (response) => {
      queryClient.setQueryData<DocumentSummary[]>(["documents"], (current) =>
        (current ?? []).map((document) =>
          document.id === response.document.id ? response.document : document,
        ),
      );
      if (response.supersededVersionNo !== null) {
        toast({
          title: `v${response.supersededVersionNo} was still extracting and was superseded`,
          description: `v${response.version.versionNo} is now queued for extraction.`,
          tone: "info",
        });
      } else {
        toast({
          title: response.deduplicated
            ? "Already uploaded — no re-extraction needed"
            : `Version ${response.version.versionNo} uploaded`,
          description: response.deduplicated
            ? "Opening the existing version."
            : "Extraction is queued; values will appear automatically.",
          tone: response.deduplicated ? "info" : "success",
        });
      }
    },
    onError: (error) =>
      toast({ title: "Version upload failed", description: error.message, tone: "error" }),
    onSettled: () => {
      void queryClient.invalidateQueries({ queryKey: ["documents"] });
      void queryClient.invalidateQueries({ queryKey: ["document", documentId] });
    },
  });
}

export function useRetryDocument(documentId: string) {
  const queryClient = useQueryClient();
  const { toast } = useToast();
  return useMutation({
    mutationFn: () => api.retryDocument(documentId),
    onMutate: async () => {
      await queryClient.cancelQueries({ queryKey: ["documents"] });
      const previous = queryClient.getQueryData<DocumentSummary[]>(["documents"]);
      queryClient.setQueryData<DocumentSummary[]>(["documents"], (current) =>
        current?.map((document) =>
          document.id === documentId
            ? {
                ...document,
                currentVersion: { ...document.currentVersion, status: "queued", lastError: null },
              }
            : document,
        ),
      );
      return { previous };
    },
    onSuccess: () =>
      toast({
        title: "Retry queued",
        description: "The latest version will be extracted again.",
        tone: "success",
      }),
    onError: (error, _variables, context) => {
      queryClient.setQueryData(["documents"], context?.previous);
      toast({ title: "Could not retry extraction", description: error.message, tone: "error" });
    },
    onSettled: () => {
      void queryClient.invalidateQueries({ queryKey: ["documents"] });
      void queryClient.invalidateQueries({ queryKey: ["document", documentId] });
    },
  });
}

export function prefetchDocument(queryClient: ReturnType<typeof useQueryClient>, id: string) {
  void queryClient.prefetchQuery({
    queryKey: ["document", id, "current"],
    queryFn: () => api.getDocument(id),
    staleTime: 5000,
  });
}
