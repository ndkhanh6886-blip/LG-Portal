import { NextRequest, NextResponse } from "next/server";
import { requireAuth } from "@/lib/auth/rbac";
import {
  buildExcelTemplateBuffer,
  getImportDataset,
  type ImportDatasetKey,
} from "@/lib/import/excel-templates";

export async function GET(req: NextRequest) {
  const auth = await requireAuth("admin.users.manage");
  if ("errorResponse" in auth) return auth.errorResponse;

  const { searchParams } = new URL(req.url);
  const type = (searchParams.get("type") ?? "").trim();
  const def = getImportDataset(type);
  if (!def) {
    return NextResponse.json(
      { error: "Loại biểu mẫu Excel không hợp lệ." },
      { status: 400 }
    );
  }

  const buf = await buildExcelTemplateBuffer(def.key as ImportDatasetKey);
  return new NextResponse(new Uint8Array(buf), {
    status: 200,
    headers: {
      "Content-Type":
        "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      "Content-Disposition": `attachment; filename="${def.fileName}"`,
      "Cache-Control": "no-store",
    },
  });
}
