/**
 * Browser-side fetch helper: always checks res.ok and turns API errors into readable Vietnamese
 * messages, so a 401 / 403 / 409 is never silently rendered as an empty list.
 */
export class ApiError extends Error {
  constructor(
    message: string,
    public readonly status: number,
    public readonly code?: string
  ) {
    super(message);
  }
}

function defaultMessage(status: number): string {
  if (status === 401) return "Phiên đăng nhập đã hết hạn. Vui lòng đăng nhập lại.";
  if (status === 403) return "Bạn không có quyền truy cập chức năng này.";
  if (status === 404) return "Không tìm thấy dữ liệu.";
  if (status === 409) return "Dữ liệu vừa bị thay đổi bởi người khác. Vui lòng tải lại.";
  if (status === 413) return "Dữ liệu tải lên quá lớn.";
  if (status === 429) return "Thao tác quá nhanh, vui lòng thử lại sau ít phút.";
  return `Lỗi máy chủ (${status}). Vui lòng thử lại hoặc liên hệ quản trị.`;
}

export async function apiJson<T>(input: string, init?: RequestInit & { json?: unknown }): Promise<T> {
  const { json, ...rest } = init ?? {};
  const res = await fetch(input, {
    ...rest,
    headers: json !== undefined ? { "Content-Type": "application/json", ...(rest.headers ?? {}) } : rest.headers,
    body: json !== undefined ? JSON.stringify(json) : rest.body,
  });
  let body: unknown = null;
  const text = await res.text();
  if (text) {
    try {
      body = JSON.parse(text);
    } catch {
      body = null;
    }
  }
  if (!res.ok) {
    const b = (body ?? {}) as { error?: string; code?: string; requestId?: string };
    if (res.status === 401 && typeof window !== "undefined" && !input.startsWith("/api/auth/")) {
      window.location.href = "/login";
    }
    const msg = b.error ?? defaultMessage(res.status);
    throw new ApiError(b.requestId ? `${msg} (mã tra cứu: ${b.requestId})` : msg, res.status, b.code);
  }
  return body as T;
}

/** Loads several GET endpoints; returns per-endpoint data or the first error message. */
export async function loadAll<T extends readonly string[]>(
  urls: T
): Promise<{ data: { [K in keyof T]: unknown }; error: string | null }> {
  const results = await Promise.allSettled(urls.map((u) => apiJson<unknown>(u)));
  const data = results.map((r) => (r.status === "fulfilled" ? r.value : null)) as { [K in keyof T]: unknown };
  const failed = results.find((r) => r.status === "rejected") as PromiseRejectedResult | undefined;
  return { data, error: failed ? (failed.reason as Error).message : null };
}

/** Reads a list response tolerantly: a failed request yields an empty list instead of a crash. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export async function safeJson(res: Response): Promise<any> {
  if (!res.ok) return { items: [] };
  try {
    return await res.json();
  } catch {
    return { items: [] };
  }
}

/** First failing response of a batch, as a user-facing message (null when all succeeded). */
/**
 * Drops 403 responses of optional, role-dependent lists (e.g. quotations for a Kho user) so they
 * do not raise the "missing permission" banner; the related section simply stays empty.
 */
export function withoutForbidden(...responses: Response[]): Response[] {
  return responses.filter((r) => r.status !== 403);
}

export function firstHttpError(...responses: Response[]): string | null {
  const bad = responses.find((r) => !r.ok);
  if (!bad) return null;
  if (bad.status === 401) return "Phiên đăng nhập đã hết hạn. Vui lòng đăng nhập lại.";
  if (bad.status === 403) return "Một phần dữ liệu không hiển thị vì bạn không có quyền truy cập.";
  return `Không tải được đầy đủ dữ liệu (lỗi ${bad.status}). Vui lòng thử lại.`;
}
