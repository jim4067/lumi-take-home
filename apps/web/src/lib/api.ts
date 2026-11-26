import {
  ApiError,
  DocumentDetail,
  DocumentSummary,
  UploadResponse,
  Value,
  VersionSummary,
  type ReviewRequest,
} from "@lomi/contracts";
import { z } from "zod";

export class ApiRequestError extends Error {
  readonly status: number;
  readonly code: string;

  constructor(message: string, status: number, code: string) {
    super(message);
    this.name = "ApiRequestError";
    this.status = status;
    this.code = code;
  }
}

async function request<T>(path: string, schema: z.ZodType<T>, init?: RequestInit): Promise<T> {
  let response: Response;
  try {
    response = await fetch(path, {
      ...init,
      headers: init?.body instanceof FormData ? init.headers : { ...init?.headers },
    });
  } catch {
    throw new ApiRequestError(
      "Could not reach the server. Check your connection and try again.",
      0,
      "NETWORK_ERROR",
    );
  }

  if (!response.ok) {
    const body: unknown = await response.json().catch(() => null);
    const parsed = ApiError.safeParse(body);
    const message =
      response.status === 409
        ? "This version is no longer current"
        : parsed.success
          ? parsed.data.error.message
          : `The request failed (${response.status}). Please try again.`;
    throw new ApiRequestError(
      message,
      response.status,
      parsed.success ? parsed.data.error.code : "REQUEST_FAILED",
    );
  }

  const body: unknown = await response.json();
  return schema.parse(body);
}

export const api = {
  listDocuments: () => request("/api/documents", DocumentSummary.array()),
  getDocument: (id: string, versionNo?: number) => {
    const query = versionNo === undefined ? "" : `?version=${versionNo}`;
    return request(`/api/documents/${encodeURIComponent(id)}${query}`, DocumentDetail);
  },
  uploadDocument: (type: string, title: string, file: File) => {
    const body = new FormData();
    body.set("type", type);
    if (title.trim()) body.set("title", title.trim());
    body.set("file", file);
    return request("/api/documents", UploadResponse, { method: "POST", body });
  },
  uploadVersion: (id: string, file: File) => {
    const body = new FormData();
    body.set("file", file);
    return request(`/api/documents/${encodeURIComponent(id)}/versions`, UploadResponse, {
      method: "POST",
      body,
    });
  },
  retryDocument: (id: string) =>
    request(
      `/api/documents/${encodeURIComponent(id)}/retry`,
      z.object({ version: VersionSummary }),
      {
        method: "POST",
      },
    ),
  reviewValue: (id: string, review: ReviewRequest) =>
    request(`/api/values/${encodeURIComponent(id)}/review`, Value, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(review),
    }),
};
