import { isActive, type DocumentDetail, type DocumentSummary } from "@lomi/contracts";
import { keepPreviousData, queryOptions, QueryClient } from "@tanstack/react-query";
import { api } from "./api";

export const documentKey = (id: string, versionNo?: number) =>
  ["document", id, versionNo ?? "current"] as const;

export function documentsRefetchInterval(query: {
  state: { data: DocumentSummary[] | undefined };
}) {
  return query.state.data?.some((document) => isActive(document.currentVersion.status))
    ? 1500
    : false;
}

export function documentRefetchInterval(query: { state: { data: DocumentDetail | undefined } }) {
  const data = query.state.data;
  return data && data.version.isCurrent && isActive(data.version.status) ? 1500 : false;
}

export const documentsQueryOptions = () =>
  queryOptions({
    queryKey: ["documents"],
    queryFn: api.listDocuments,
    staleTime: 5000,
    refetchInterval: documentsRefetchInterval,
    refetchOnWindowFocus: true,
  });

export const documentQueryOptions = (id: string, versionNo?: number) =>
  queryOptions({
    queryKey: documentKey(id, versionNo),
    queryFn: () => api.getDocument(id, versionNo),
    staleTime: (query) => {
      const data = query.state.data;
      return data && !data.version.isCurrent ? Infinity : 5000;
    },
    refetchInterval: documentRefetchInterval,
    refetchOnWindowFocus: true,
    placeholderData: keepPreviousData,
  });

export function createQueryClient() {
  return new QueryClient({
    defaultOptions: {
      queries: { staleTime: 5000, refetchOnWindowFocus: true, retry: 1 },
      mutations: { retry: 0 },
    },
  });
}
