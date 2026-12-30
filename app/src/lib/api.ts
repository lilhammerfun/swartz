/** Same-origin API transport: cookies identify the account, and keys never enter URLs. */
import { translate } from "./i18n.ts";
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
      throw new Error(
        translate("No response from the server. Check your connection."),
        {
          cause: error,
        },
      );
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
    return translate("The server took too long to respond. Try again.");
  const code = error instanceof ApiError ? error.code : "";
  return (
    (
      {
        empty_text: translate("Enter a name or question."),
        profile_required: translate(
          "Create a community profile to contribute.",
        ),
        private_community_image: translate(
          "Remove private images before sharing. Your originals stay in your workspace.",
        ),
        explanation_changed: translate(
          "Someone revised this explanation. Copy your draft and open the latest version.",
        ),
        run_control_unavailable: translate(
          "The response has changed. Check its current status.",
        ),
        question_closed: translate(
          "This question is no longer open. Check the latest response.",
        ),
        invalid_study_settings: translate(
          "Enter positive whole numbers for daily minutes and days.",
        ),
        unsupported_provider: translate(
          "This provider does not support API keys yet.",
        ),
        unsupported_model: translate(
          "This model is unavailable. Check the provider and model ID.",
        ),
        request_failed: translate(
          "Request failed. Check its status before retrying.",
        ),
        project_required: translate("Choose a project first."),
        project_requires_root: translate(
          "Move the main chat to change its subthreads’ project.",
        ),
        source_not_completed: translate(
          "Only a completed answer can start a subthread. Refresh the chat and try again.",
        ),
        invalid_preview_lines: translate(
          "Enter a positive whole number of lines.",
        ),
        invalid_note_reference: translate(
          "A referenced note is unavailable. Remove it or select it again.",
        ),
        invalid_section_reference: translate(
          "A referenced textbook section is unavailable. Remove it or select it again.",
        ),
        invalid_passage: translate(
          "Select part of a single answer to follow up. Use the main chat for the whole answer.",
        ),
        question_changed: translate(
          "This question has already changed. Reload the conversation.",
        ),
        thread_busy: translate(
          "This chat has an unfinished response. Open it to continue.",
        ),
        goal_requires_main_chat: translate(
          "Change your learning goal in a main chat.",
        ),
        confirm_goal_change: translate(
          "Confirm the change to your learning goal first.",
        ),
        book_changed: translate(
          "The textbook has changed. Ask for an updated proposal.",
        ),
        version_conflict: translate(
          "This note was updated elsewhere. Your draft has been kept.",
        ),
        not_found: translate(
          "This item was deleted or is no longer accessible.",
        ),
        unauthenticated: translate("Your session has expired. Sign in again."),
        desktop_login_closed: translate(
          "This request has expired or was closed. Start again in the OpenSwartz app.",
        ),
        desktop_account_changed: translate(
          "The signed-in account changed. Refresh this page to review it.",
        ),
        invalid_email: translate("Enter one valid email address."),
        invalid_code: translate(
          "This code is incorrect or expired. Use the latest code in the same browser.",
        ),
        too_many_codes: translate(
          "Too many requests. Wait at least a minute before trying again.",
        ),
        email_delivery_failed: translate(
          "We couldn’t send your code. Check the address and try again later.",
        ),
        merge_expired: translate(
          "This merge request has expired or was already handled. Link the account again to start over.",
        ),
        merge_changed: translate(
          "The accounts changed after verification. Link again to review the latest details.",
        ),
        merge_busy: translate(
          "The other account has unfinished chats or textbook tasks. Finish them before merging.",
        ),
        sign_in_again: translate("Sign in again before linking a new method."),
        retry_not_allowed: translate(
          "This response cannot be retried. Check its status.",
        ),
        connection_unavailable: translate(
          "This model connection is unavailable. Check its settings.",
        ),
        invalid_base_url: translate(
          "Use a public HTTPS base URL without credentials, query parameters or fragments.",
        ),
        endpoint_key_required: translate(
          "Enter the API key for the new address.",
        ),
        tools_unsupported: translate(
          "This model does not support the requested tools.",
        ),
        terminal_unavailable: translate("The Bash sandbox is unavailable."),
        web_unavailable: translate(
          "The search connection is unavailable. Check Settings → Agent → Web search.",
        ),
        tavily_key_required: translate("Enter a valid Tavily API key."),
        effort_unsupported: translate(
          "Choose Auto or an effort supported by this model.",
        ),
        file_storage_unavailable: translate(
          "File uploads are unavailable on this server.",
        ),
        image_unsupported: translate("Choose a model that supports images."),
        invalid_attachment: translate(
          "Choose PNG, JPEG, GIF, WebP or UTF-8 text files.",
        ),
        provider_auth: translate(
          "The provider rejected the API key. Check the key and base URL.",
        ),
        provider_billing: translate(
          "The provider requires payment. Check your balance.",
        ),
        provider_forbidden: translate(
          "This key doesn’t have access. Check the model and permissions.",
        ),
        provider_not_found: translate(
          "Model or endpoint not found. Check the model ID and base URL.",
        ),
        provider_invalid_request: translate(
          "The provider rejected the request. Check the model ID and options.",
        ),
        provider_rate_limit: translate(
          "Provider rate limit reached. Try again later.",
        ),
        provider_timeout: translate("The provider timed out. Try again later."),
        model_request_failed: translate(
          "The model request could not be completed. Check the task log for details.",
        ),
        provider_network: translate(
          "Couldn’t reach the provider. Check the base URL and network.",
        ),
        provider_unavailable: translate(
          "The provider is unavailable. Try again later.",
        ),
        model_turn_limit: translate(
          "The model reached its call limit. Open Settings → Agent → Model call limits to adjust it.",
        ),
        provider_error: translate(
          "The model request failed. Test the connection in Settings.",
        ),
        invalid_suggestion: translate(
          "The model did not return an available location.",
        ),
        stream_interrupted: translate(
          "Connection lost. The response status is unknown.",
        ),
        storage_unavailable: translate(
          "The database is unavailable. Please try again.",
        ),
        service_unavailable: translate(
          "The service is unavailable. Please try again.",
        ),
      } as Record<string, string>
    )[code] ??
    (error instanceof Error
      ? error.message
      : translate("Something went wrong. Try again."))
  );
}
