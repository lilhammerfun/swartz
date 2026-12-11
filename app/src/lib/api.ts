/** Same-origin API transport: cookies identify the account, and keys never enter URLs. */
export class ApiError extends Error {
  code: string;
  status: number;
  details?: unknown;
  /** Retain the HTTP status and public error payload for caller-specific recovery. */
  constructor(code: string, status: number, details?: unknown) {
    super(code);
    this.code = code;
    this.status = status;
    this.details = details;
  }
}
/** Execute once; retrying a generation request is an explicit business action. */
export async function api<T>(
  path: string,
  options: RequestInit = {},
): Promise<T> {
  const response = await fetch(`/api/v1${path}`, {
    ...options,
    credentials: "same-origin",
    headers: {
      ...(options.body ? { "Content-Type": "application/json" } : {}),
      ...options.headers,
    },
  }).catch((error: unknown) => {
    // Preserve transport uncertainty as a non-HTTP error so send recovery keeps its admission key.
    if (error instanceof TypeError)
      throw new Error("No response from the server. Check your connection.", {
        cause: error,
      });
    throw error;
  });
  if (!response.ok) {
    const value = await response.json().catch(() => ({}));
    throw new ApiError(
      value.error?.code ?? "request_failed",
      response.status,
      value.error?.details,
    );
  }
  if (response.status === 204) return undefined as T;
  return response.json();
}
/** Convert a public error code to a concise action-oriented message. */
export function errorText(error: unknown): string {
  const code = error instanceof ApiError ? error.code : "";
  return (
    (
      {
        invalid_parent: "A folder cannot be moved into itself or a subfolder.",
        empty_text: "Enter a name or question.",
        unsupported_provider: "This provider does not support API keys yet.",
        unsupported_model:
          "This model is unavailable. Check the provider and model ID.",
        request_failed: "Request failed. Check its status before retrying.",
        project_requires_root:
          "Move the main chat to change its subthreads’ project.",
        thread_busy:
          "This chat is generating a response. Stop it before sending another message.",
        version_conflict:
          "This note was updated elsewhere. Your draft has been kept.",
        folder_not_empty:
          "Move or delete the contents before deleting this folder.",
        not_found: "This item was deleted or is no longer accessible.",
        unauthenticated: "Your session has expired. Sign in again.",
        retry_not_allowed: "This response cannot be retried. Check its status.",
        connection_unavailable:
          "This model connection is unavailable. Check its settings.",
        provider_error:
          "The model request failed. Check your connection and account balance.",
        stream_interrupted: "Connection lost. The response status is unknown.",
        storage_unavailable:
          "Unable to save. Keep a copy of your content and try again.",
      } as Record<string, string>
    )[code] ??
    (error instanceof Error
      ? error.message
      : "Something went wrong. Try again.")
  );
}
