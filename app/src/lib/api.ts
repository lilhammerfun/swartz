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
/** Resolve REST and streaming endpoints relative to the same authenticated origin. */
export function apiUrl(path: string) {
  return `/api/v1${path}`;
}
/** Bound JSON reads, including the response body. Preserve caller cancellation
 * and leave writes and long-running model requests under their own lifecycles. */
export async function api<T>(
  path: string,
  options: RequestInit = {},
): Promise<T> {
  let signal = options.signal;
  if (!options.method || options.method === "GET") {
    const deadline = AbortSignal.timeout(10_000);
    signal = signal ? AbortSignal.any([signal, deadline]) : deadline;
  }
  const response = await fetch(apiUrl(path), {
    ...options,
    signal,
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
  if (error instanceof Error && error.name === "TimeoutError")
    return "The server took too long to respond. Try again.";
  const code = error instanceof ApiError ? error.code : "";
  return (
    (
      {
        empty_text: "Enter a name or question.",
        question_closed:
          "This question is no longer open. Check the latest response.",
        item_skipped:
          "This item was skipped. Include it again before making it current.",
        invalid_study_settings:
          "Enter positive whole numbers for daily minutes and days.",
        unsupported_provider: "This provider does not support API keys yet.",
        unsupported_model:
          "This model is unavailable. Check the provider and model ID.",
        request_failed: "Request failed. Check its status before retrying.",
        project_requires_root:
          "Move the main chat to change its subthreads’ project.",
        source_not_completed:
          "Only a completed answer can start a subthread. Refresh the chat and try again.",
        invalid_passage:
          "Select part of a single answer to follow up. Use the main chat for the whole answer.",
        thread_busy:
          "This chat is generating a response. Stop it before sending another message.",
        version_conflict:
          "This note was updated elsewhere. Your draft has been kept.",
        not_found: "This item was deleted or is no longer accessible.",
        unauthenticated: "Your session has expired. Sign in again.",
        invalid_email: "Enter one valid email address.",
        invalid_code:
          "This code is incorrect or expired. Use the latest code in the same browser.",
        too_many_codes:
          "Too many requests. Wait at least a minute before trying again.",
        email_delivery_failed:
          "We couldn’t send your code. Check the address and try again later.",
        identity_in_use:
          "This sign-in method is already linked. Sign in with the original method to access that account.",
        sign_in_again: "Sign in again before linking a new method.",
        retry_not_allowed: "This response cannot be retried. Check its status.",
        connection_unavailable:
          "This model connection is unavailable. Check its settings.",
        invalid_base_url:
          "Use a public HTTPS base URL without credentials, query parameters or fragments.",
        endpoint_key_required: "Enter the API key for the new address.",
        tools_unsupported: "This model does not support the requested tools.",
        terminal_unavailable: "The Bash sandbox is unavailable.",
        web_unavailable:
          "The search connection is unavailable. Check Web search in Settings.",
        tavily_key_required: "Enter a valid Tavily API key.",
        effort_unsupported: "Choose Auto or an effort supported by this model.",
        invalid_attachment:
          "Attach up to 8 UTF-8 text files, at most 256 KB in total.",
        provider_auth:
          "The provider rejected the API key. Check the key and base URL.",
        provider_billing: "The provider requires payment. Check your balance.",
        provider_forbidden:
          "This key doesn’t have access. Check the model and permissions.",
        provider_not_found:
          "Model or endpoint not found. Check the model ID and base URL.",
        provider_invalid_request:
          "The provider rejected the request. Check the model ID and options.",
        provider_rate_limit: "Provider rate limit reached. Try again later.",
        provider_timeout: "The provider timed out. Try again later.",
        provider_network:
          "Couldn’t reach the provider. Check the base URL and network.",
        provider_unavailable: "The provider is unavailable. Try again later.",
        provider_error:
          "The model request failed. Test the connection in Settings.",
        invalid_suggestion: "The model did not return an available location.",
        stream_interrupted: "Connection lost. The response status is unknown.",
        storage_unavailable: "The database is unavailable. Please try again.",
        service_unavailable: "The service is unavailable. Please try again.",
      } as Record<string, string>
    )[code] ??
    (error instanceof Error
      ? error.message
      : "Something went wrong. Try again.")
  );
}
