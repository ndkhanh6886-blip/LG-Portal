import crypto from "node:crypto";
import path from "node:path";
import fs from "node:fs/promises";
import { env } from "@/lib/env";

interface MimeSpec {
  ext: string;
  /** Byte signatures that must appear at the given offset. */
  magic?: Array<{ offset: number; bytes: number[] }>;
  /** Extra content check for formats without a fixed signature. */
  contentCheck?: (buffer: Buffer) => boolean;
}

const ascii = (s: string) => Array.from(s).map((c) => c.charCodeAt(0));

function looksLikeXml(buffer: Buffer): boolean {
  let text = buffer.subarray(0, 512).toString("utf8");
  if (text.charCodeAt(0) === 0xfeff) text = text.slice(1);
  text = text.trimStart();
  if (!text.startsWith("<")) return false;
  // Reject DTD/entity declarations (XXE / billion-laughs payloads) anywhere in the document.
  return !/<!DOCTYPE|<!ENTITY/i.test(buffer.toString("utf8"));
}

const ALLOWED_MIME_EXT: Record<string, MimeSpec> = {
  "application/pdf": { ext: "pdf", magic: [{ offset: 0, bytes: ascii("%PDF") }] },
  "image/png": { ext: "png", magic: [{ offset: 0, bytes: [0x89, 0x50, 0x4e, 0x47] }] },
  "image/jpeg": { ext: "jpg", magic: [{ offset: 0, bytes: [0xff, 0xd8, 0xff] }] },
  "image/webp": {
    ext: "webp",
    magic: [
      { offset: 0, bytes: ascii("RIFF") },
      { offset: 8, bytes: ascii("WEBP") },
    ],
  },
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet": {
    ext: "xlsx",
    magic: [{ offset: 0, bytes: [0x50, 0x4b, 0x03, 0x04] }],
  },
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document": {
    ext: "docx",
    magic: [{ offset: 0, bytes: [0x50, 0x4b, 0x03, 0x04] }],
  },
  "application/xml": { ext: "xml", contentCheck: looksLikeXml },
  "text/xml": { ext: "xml", contentCheck: looksLikeXml },
};

export function sanitizeOriginalFileName(name: string): string {
  const base = path.basename(name).replace(/[<>:"/\\|?*\x00-\x1f]/g, "_");
  return base.slice(0, 180) || "file";
}

/**
 * Generates an unguessable storage key: <uuid_v4>_<24_random_hex>.<ext>
 */
export function generateStorageKey(ext: string): string {
  const uuid = crypto.randomUUID();
  const randHex = crypto.randomBytes(12).toString("hex"); // 24 hex chars
  const cleanExt = ext.replace(/[^a-z0-9]/gi, "").toLowerCase();
  return `${uuid}_${randHex}.${cleanExt}`;
}

export function validateFileBuffer(
  buffer: Buffer,
  mimeType: string
): { ok: true; ext: string } | { ok: false; error: string } {
  const maxBytes = env.MAX_UPLOAD_SIZE_MB * 1024 * 1024;
  if (buffer.byteLength === 0) {
    return { ok: false, error: "File rỗng không hợp lệ." };
  }
  if (buffer.byteLength > maxBytes) {
    return { ok: false, error: `File vượt quá giới hạn ${env.MAX_UPLOAD_SIZE_MB}MB.` };
  }
  const spec = ALLOWED_MIME_EXT[mimeType];
  if (!spec) {
    return { ok: false, error: `Định dạng file không được hỗ trợ (${mimeType}).` };
  }
  for (const sig of spec.magic ?? []) {
    for (let i = 0; i < sig.bytes.length; i++) {
      if (buffer[sig.offset + i] !== sig.bytes[i]) {
        return {
          ok: false,
          error: "Nội dung file không khớp với định dạng khai báo (magic bytes mismatch).",
        };
      }
    }
  }
  if (spec.contentCheck && !spec.contentCheck(buffer)) {
    return { ok: false, error: "Nội dung file không hợp lệ hoặc chứa khai báo DTD/ENTITY bị cấm." };
  }
  return { ok: true, ext: spec.ext };
}

export function resolvePrivateFilePath(storageKey: string): string {
  // Reject any path traversal attempt
  if (
    storageKey.includes("..") ||
    storageKey.includes("/") ||
    storageKey.includes("\\") ||
    !/^[a-f0-9-]+_[a-f0-9]{24}\.[a-z0-9]+$/i.test(storageKey)
  ) {
    throw new Error("Invalid storage key format");
  }
  const baseDir = path.resolve(/*turbopackIgnore: true*/ process.cwd(), env.UPLOAD_STORAGE_DIR);
  const fullPath = path.resolve(/*turbopackIgnore: true*/ baseDir, storageKey);
  if (!fullPath.startsWith(baseDir + path.sep)) {
    throw new Error("Path traversal blocked");
  }
  return fullPath;
}

export async function savePrivateFile(storageKey: string, buffer: Buffer): Promise<void> {
  const fullPath = resolvePrivateFilePath(storageKey);
  await fs.mkdir(path.dirname(fullPath), { recursive: true });
  await fs.writeFile(fullPath, buffer);
}

export async function readPrivateFile(storageKey: string): Promise<Buffer> {
  const fullPath = resolvePrivateFilePath(storageKey);
  return fs.readFile(fullPath);
}

export async function deletePrivateFile(storageKey: string): Promise<void> {
  const fullPath = resolvePrivateFilePath(storageKey);
  await fs.rm(fullPath, { force: true });
}
