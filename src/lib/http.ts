import crypto from "node:crypto";
import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";

/**
 * Business-rule violation that must be reported to the user with a precise HTTP status.
 * Throwing it inside a db.transaction() rolls the whole transaction back.
 */
export class DomainError extends Error {
  public readonly statusCode: number;
  public readonly code: string;

  constructor(message: string, code = "DOMAIN_ERROR", statusCode = 400) {
    super(message);
    this.name = "DomainError";
    this.code = code;
    this.statusCode = statusCode;
  }
}

/** drizzle-orm >= 0.44 wraps driver errors in DrizzleQueryError; the pg error sits in `.cause`. */
export function pgErrorCode(err: unknown): string | undefined {
  let cur: unknown = err;
  for (let i = 0; i < 4 && cur; i++) {
    const code = (cur as { code?: unknown }).code;
    if (typeof code === "string" && /^[0-9A-Z]{5}$/.test(code)) return code;
    cur = (cur as { cause?: unknown }).cause;
  }
  return undefined;
}

function pgConstraintName(err: unknown): string | undefined {
  let cur: unknown = err;
  for (let i = 0; i < 4 && cur; i++) {
    const c = (cur as { constraint?: unknown }).constraint;
    if (typeof c === "string") return c;
    cur = (cur as { cause?: unknown }).cause;
  }
  return undefined;
}

type LogLevel = "info" | "warn" | "error";

/** Structured single-line JSON log (picked up by any log shipper reading stdout). */
export function logEvent(level: LogLevel, event: string, data: Record<string, unknown> = {}): void {
  const line = JSON.stringify({ ts: new Date().toISOString(), level, event, ...data });
  if (level === "error") console.error(line);
  else if (level === "warn") console.warn(line);
  else console.log(line);
}

function serializeError(err: unknown): Record<string, unknown> {
  if (err instanceof Error) {
    return {
      name: err.name,
      message: err.message,
      pgCode: pgErrorCode(err),
      constraint: pgConstraintName(err),
      stack: err.stack?.split("\n").slice(0, 8).join("\n"),
    };
  }
  return { value: String(err) };
}

/** Maps any thrown error to a JSON response. Never leaks stack traces to the client. */
export function errorToResponse(err: unknown, requestId: string): NextResponse {
  if (err instanceof DomainError) {
    return NextResponse.json(
      { error: err.message, code: err.code, requestId },
      { status: err.statusCode }
    );
  }

  const pgCode = pgErrorCode(err);
  const constraint = pgConstraintName(err);
  const map: Record<string, { status: number; code: string; message: string }> = {
    "23505": { status: 409, code: "DUPLICATE", message: "Dữ liệu bị trùng với bản ghi đã tồn tại." },
    "23514": {
      status: 409,
      code: "CONSTRAINT_VIOLATION",
      message: "Thao tác vi phạm ràng buộc toàn vẹn dữ liệu (số lượng/số tiền/trạng thái không hợp lệ).",
    },
    "23503": { status: 400, code: "REFERENCE_NOT_FOUND", message: "Dữ liệu tham chiếu không tồn tại." },
    "23502": { status: 400, code: "MISSING_FIELD", message: "Thiếu trường dữ liệu bắt buộc." },
    "22P02": { status: 400, code: "INVALID_INPUT", message: "Định dạng dữ liệu đầu vào không hợp lệ." },
    "22007": { status: 400, code: "INVALID_DATE", message: "Ngày tháng không hợp lệ." },
    "22008": { status: 400, code: "INVALID_DATE", message: "Ngày tháng không hợp lệ." },
    "22003": { status: 400, code: "NUMBER_OUT_OF_RANGE", message: "Giá trị số vượt giới hạn cho phép." },
    "40001": { status: 409, code: "RETRY", message: "Xung đột giao dịch đồng thời. Vui lòng thử lại." },
    "40P01": { status: 409, code: "RETRY", message: "Xung đột giao dịch đồng thời. Vui lòng thử lại." },
  };
  const mapped = pgCode ? map[pgCode] : undefined;
  if (mapped) {
    logEvent("warn", "api.db_constraint", { requestId, pgCode, constraint, ...serializeError(err) });
    return NextResponse.json(
      { error: mapped.message, code: mapped.code, constraint, requestId },
      { status: mapped.status }
    );
  }

  logEvent("error", "api.unhandled_error", { requestId, ...serializeError(err) });
  return NextResponse.json(
    {
      error: `Lỗi hệ thống không mong muốn. Vui lòng báo quản trị viên kèm mã tra cứu ${requestId}.`,
      code: "INTERNAL_ERROR",
      requestId,
    },
    { status: 500 }
  );
}

/**
 * Wraps a Route Handler: assigns a request id, maps DomainError / PostgreSQL errors to proper
 * HTTP statuses, logs every 5xx with context, and stamps `x-request-id` on every response.
 */
export function withApi<A extends unknown[]>(
  handler: (...args: A) => Promise<Response>
): (...args: A) => Promise<Response> {
  return async (...args: A) => {
    const req = args[0] as Request | undefined;
    const requestId = req?.headers.get("x-request-id") || crypto.randomUUID();
    const started = Date.now();
    let res: Response;
    try {
      res = await handler(...args);
    } catch (err) {
      res = errorToResponse(err, requestId);
      logEvent("warn", "api.request_failed", {
        requestId,
        method: req?.method,
        path: req ? new URL(req.url).pathname : undefined,
        status: res.status,
        ms: Date.now() - started,
      });
    }
    try {
      res.headers.set("x-request-id", requestId);
    } catch {
      // Some Response objects have immutable headers; the id is already in the JSON body for errors.
    }
    return res;
  };
}

/** Parses a JSON body or throws a 400 DomainError. */
export async function readJson(req: Request): Promise<unknown> {
  try {
    return await req.json();
  } catch {
    throw new DomainError("Dữ liệu JSON không hợp lệ.", "INVALID_JSON", 400);
  }
}

/** Parses with zod or throws a 400 DomainError carrying the first issue message. */
export function parseOrThrow<T extends z.ZodTypeAny>(schema: T, input: unknown, fallback = "Dữ liệu không hợp lệ."): z.infer<T> {
  const parsed = schema.safeParse(input);
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    const where = issue?.path?.length ? ` (${issue.path.join(".")})` : "";
    throw new DomainError(`${issue?.message ?? fallback}${where}`, "VALIDATION_ERROR", 400);
  }
  return parsed.data;
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function isUuid(value: string | null | undefined): value is string {
  return typeof value === "string" && UUID_RE.test(value);
}

/** Validates a route `[id]` param; throws 404 for malformed ids (they can never exist). */
export function assertUuidParam(id: string, label = "bản ghi"): string {
  if (!isUuid(id)) {
    throw new DomainError(`Không tìm thấy ${label}.`, "NOT_FOUND", 404);
  }
  return id;
}

/** Reads an optional uuid query param; throws 400 if present but malformed. */
export function optionalUuidQuery(searchParams: URLSearchParams, key: string): string | null {
  const v = (searchParams.get(key) ?? "").trim();
  if (!v) return null;
  if (!isUuid(v)) throw new DomainError(`Tham số ${key} không hợp lệ.`, "INVALID_QUERY", 400);
  return v;
}

export function parsePagination(
  searchParams: URLSearchParams,
  opts: { defaultSize?: number; maxSize?: number } = {}
): { page: number; pageSize: number; offset: number } {
  const defaultSize = opts.defaultSize ?? 25;
  const maxSize = opts.maxSize ?? 100;
  const rawPage = Number.parseInt(searchParams.get("page") ?? "1", 10);
  const rawSize = Number.parseInt(searchParams.get("pageSize") ?? String(defaultSize), 10);
  const page = Number.isFinite(rawPage) && rawPage >= 1 ? Math.min(rawPage, 100_000) : 1;
  const pageSize = Number.isFinite(rawSize) && rawSize >= 1 ? Math.min(rawSize, maxSize) : defaultSize;
  return { page, pageSize, offset: (page - 1) * pageSize };
}

export function paginationMeta(page: number, pageSize: number, total: number) {
  return { page, pageSize, total, totalPages: Math.max(1, Math.ceil(total / pageSize)) };
}

/** Escapes LIKE/ILIKE wildcards so user input is matched literally. */
export function escapeLike(input: string): string {
  return input.replace(/[\\%_]/g, (m) => `\\${m}`);
}

function isRealCalendarDate(s: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
  const [y, m, d] = s.split("-").map(Number) as [number, number, number];
  const dt = new Date(Date.UTC(y, m - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d && y >= 2000 && y <= 2100;
}

/** YYYY-MM-DD that is a real calendar date (rejects 2026-02-31). */
export const dateOnly = z
  .string()
  .trim()
  .refine(isRealCalendarDate, { message: "Ngày không hợp lệ (định dạng YYYY-MM-DD)." });

/** Reads a YYYY-MM-DD query param; throws 400 if malformed. */
export function optionalDateQuery(searchParams: URLSearchParams, key: string): string | null {
  const v = (searchParams.get(key) ?? "").trim();
  if (!v) return null;
  if (!isRealCalendarDate(v)) throw new DomainError(`Tham số ${key} phải là ngày YYYY-MM-DD.`, "INVALID_QUERY", 400);
  return v;
}

/**
 * Client IP for rate limiting / audit. X-Forwarded-For is client-controlled except for the
 * entries appended by our own proxies, so we take the entry `TRUSTED_PROXY_HOPS` from the right.
 * Set TRUSTED_PROXY_HOPS=0 when the app is exposed directly (then XFF is ignored entirely).
 */
export function getClientIp(req: NextRequest | Request): string {
  const hops = Number.parseInt(process.env.TRUSTED_PROXY_HOPS ?? "1", 10);
  const xff = req.headers.get("x-forwarded-for");
  if (hops > 0 && xff) {
    const parts = xff.split(",").map((s) => s.trim()).filter(Boolean);
    const candidate = parts[Math.max(0, parts.length - hops)];
    if (candidate) return candidate.slice(0, 64);
  }
  const real = req.headers.get("x-real-ip");
  if (hops > 0 && real) return real.trim().slice(0, 64);
  return "direct";
}
