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
      throw new Error("未能获取服务器响应，请检查连接。", { cause: error });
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
        invalid_parent: "不能将文件夹移到自身或其子文件夹。",
        empty_text: "名称或问题不能为空。",
        unsupported_provider: "此供应方暂不支持 API Key 接入。",
        unsupported_model: "该模型连接不可用，请检查供应方与模型 ID。",
        request_failed: "请求失败，请查询状态后重试。",
        thread_busy: "该会话正在生成，请先停止当前回答。",
        version_conflict: "内容已在另一处更新。当前草稿已保留。",
        folder_not_empty: "文件夹内还有内容，请先移动或删除。",
        not_found: "内容已删除或不可访问。",
        unauthenticated: "登录已失效，请重新登录。",
        retry_not_allowed: "当前回答不能重试，请查询原任务状态。",
        connection_unavailable: "模型连接不可用，请检查设置。",
        provider_error: "模型调用失败，请检查连接与额度。",
        stream_interrupted: "连接中断，回答结果尚不确定。",
        storage_unavailable: "暂时无法保存，请保留当前内容后重试。",
      } as Record<string, string>
    )[code] ?? (error instanceof Error ? error.message : "操作失败，请重试。")
  );
}
