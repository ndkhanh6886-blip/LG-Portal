import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { and, asc, desc, eq, inArray } from "drizzle-orm";
import { db } from "@/db";
import {
  appFeasibilityReviews,
  fileAttachments,
  products,
  rdProjects,
  rdProjectSteps,
} from "@/db/schema";
import { requireAuth } from "@/lib/auth/rbac";
import { nextDocumentCode } from "@/lib/sequence";
import { writeAuditLog } from "@/lib/audit";

export const RD_10_STEPS = [
  {
    stepNo: 1,
    stepName: "Đề xuất sản phẩm (User Needs)",
    ownerRole: "SALES",
    requiresFile: false,
    deliverableHint: "Nhu cầu thị trường, thông số mục tiêu, đối thủ cạnh tranh.",
  },
  {
    stepNo: 2,
    stepName: "Đánh giá tính khả thi (APP)",
    ownerRole: "APP",
    requiresFile: false,
    deliverableHint: "Kết luận khả thi ứng dụng phòng Lab/lâm sàng & kỹ thuật.",
  },
  {
    stepNo: 3,
    stepName: "Lập kế hoạch nghiên cứu (Design Plan)",
    ownerRole: "RD_MANAGER",
    requiresFile: true,
    deliverableHint: "BẮT BUỘC đính kèm file Kế hoạch nghiên cứu (ngân sách, timeline, nhân sự).",
  },
  {
    stepNo: 4,
    stepName: "Gate Review #1: Duyệt kế hoạch",
    ownerRole: "MANAGER",
    requiresFile: false,
    deliverableHint: "Quản lý / BGĐ đánh giá phê duyệt hoặc yêu cầu chỉnh sửa lùi về B3.",
  },
  {
    stepNo: 5,
    stepName: "Thiết kế (Design Input & Output)",
    ownerRole: "RD",
    requiresFile: true,
    deliverableHint: "BẮT BUỘC đính kèm bản vẽ cơ khí, sơ đồ mạch điện, đặc tả firmware.",
  },
  {
    stepNo: 6,
    stepName: "Báo cáo Lý thuyết & Rủi ro (ISO 14971)",
    ownerRole: "RD",
    requiresFile: true,
    deliverableHint: "BẮT BUỘC đính kèm Báo cáo lý thuyết & phân tích rủi ro FMEA.",
  },
  {
    stepNo: 7,
    stepName: "Đề xuất NVL thử nghiệm (PR)",
    ownerRole: "PROCUREMENT",
    requiresFile: false,
    deliverableHint: "Ghi nhận mã PR mua NVL/linh kiện mẫu thử liên kết Cung ứng.",
  },
  {
    stepNo: 8,
    stepName: "Thực nghiệm mẫu thử (Verification)",
    ownerRole: "RD",
    requiresFile: true,
    deliverableHint: "BẮT BUỘC đính kèm kết quả đo kiểm xác minh mẫu thử (Prototype Verification).",
  },
  {
    stepNo: 9,
    stepName: "Báo cáo Thẩm định (Validation)",
    ownerRole: "RD",
    requiresFile: true,
    deliverableHint: "BẮT BUỘC đính kèm Báo cáo thẩm định thực nghiệm trên mẫu thực / phòng Lab.",
  },
  {
    stepNo: 10,
    stepName: "Tổng kết & Chuyển giao (Design Transfer)",
    ownerRole: "RD_MANAGER",
    requiresFile: false,
    deliverableHint:
      "BẮT BUỘC hoàn tất 5 hạng mục DMR chuyển giao sang Lắp ráp, QC, Pháp chế, Kinh doanh & APP.",
  },
] as const;

const createRdSchema = z.object({
  title: z.string().trim().min(3, "Tên đề tài nghiên cứu phải có ít nhất 3 ký tự."),
  targetProductId: z.string().uuid().optional().nullable(),
  notes: z.string().optional().nullable(),
});

export async function GET() {
  const auth = await requireAuth("rd.project.read");
  if ("errorResponse" in auth) return auth.errorResponse;

  const projects = await db
    .select({
      id: rdProjects.id,
      code: rdProjects.code,
      title: rdProjects.title,
      targetProductId: rdProjects.targetProductId,
      targetSku: products.sku,
      targetProductName: products.name,
      currentStep: rdProjects.currentStep,
      status: rdProjects.status,
      transferStatus: rdProjects.transferStatus,
      transferChecklistJson: rdProjects.transferChecklistJson,
      notes: rdProjects.notes,
      version: rdProjects.version,
      createdAt: rdProjects.createdAt,
    })
    .from(rdProjects)
    .leftJoin(products, eq(rdProjects.targetProductId, products.id))
    .orderBy(desc(rdProjects.createdAt))
    .limit(50);

  const projIds = projects.map((p) => p.id);
  const steps =
    projIds.length === 0
      ? []
      : await db
          .select()
          .from(rdProjectSteps)
          .where(inArray(rdProjectSteps.rdProjectId, projIds))
          .orderBy(asc(rdProjectSteps.stepNo));

  const stepIds = steps.map((s) => s.id);
  const [attachments, feasibilities] = await Promise.all([
    stepIds.length === 0
      ? Promise.resolve([])
      : db
          .select({
            id: fileAttachments.id,
            entityId: fileAttachments.entityId,
            originalName: fileAttachments.originalName,
            sizeBytes: fileAttachments.sizeBytes,
            createdAt: fileAttachments.createdAt,
          })
          .from(fileAttachments)
          .where(
            and(
              eq(fileAttachments.entityType, "RD_PROJECT_STEP"),
              inArray(fileAttachments.entityId, stepIds)
            )
          ),
    projIds.length === 0
      ? Promise.resolve([])
      : db
          .select()
          .from(appFeasibilityReviews)
          .where(inArray(appFeasibilityReviews.rdProjectId, projIds)),
  ]);

  const filesByStep = new Map<string, typeof attachments>();
  for (const f of attachments) {
    const arr = filesByStep.get(f.entityId) ?? [];
    arr.push(f);
    filesByStep.set(f.entityId, arr);
  }

  const feasByProj = new Map<string, typeof feasibilities>();
  for (const f of feasibilities) {
    const arr = feasByProj.get(f.rdProjectId) ?? [];
    arr.push(f);
    feasByProj.set(f.rdProjectId, arr);
  }

  const stepsByProj = new Map<string, Array<(typeof steps)[number] & { files: typeof attachments }>>();
  for (const s of steps) {
    const arr = stepsByProj.get(s.rdProjectId) ?? [];
    arr.push({ ...s, files: filesByStep.get(s.id) ?? [] });
    stepsByProj.set(s.rdProjectId, arr);
  }

  return NextResponse.json({
    items: projects.map((p) => ({
      ...p,
      steps: stepsByProj.get(p.id) ?? [],
      feasibilityReviews: feasByProj.get(p.id) ?? [],
    })),
    stepDefinitions: RD_10_STEPS,
  });
}

export async function POST(req: NextRequest) {
  const auth = await requireAuth("rd.project.write");
  if ("errorResponse" in auth) return auth.errorResponse;

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Dữ liệu JSON không hợp lệ." }, { status: 400 });
  }

  const parsed = createRdSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message ?? "Dữ liệu đề tài không hợp lệ." },
      { status: 400 }
    );
  }

  const created = await db.transaction(async (tx) => {
    const code = await nextDocumentCode(tx, "PR");
    const rdCode = code.replace(/^PR-/, "RD-");
    const [proj] = await tx
      .insert(rdProjects)
      .values({
        code: rdCode,
        title: parsed.data.title,
        targetProductId: parsed.data.targetProductId ?? null,
        currentStep: 1,
        status: "PROPOSED",
        transferStatus: "NOT_READY",
        leadUserId: auth.user.id,
        notes: parsed.data.notes ?? null,
        createdBy: auth.user.id,
      })
      .returning();

    if (!proj) throw new Error("Failed to create R&D project");

    await tx.insert(rdProjectSteps).values(
      RD_10_STEPS.map((s) => ({
        rdProjectId: proj.id,
        stepNo: s.stepNo,
        stepName: s.stepName,
        ownerRole: s.ownerRole,
        status: s.stepNo === 1 ? "COMPLETED" : "PENDING",
        reviewDecision: s.stepNo === 1 ? "APPROVED" : "PENDING",
        completedBy: s.stepNo === 1 ? auth.user.id : null,
        completedAt: s.stepNo === 1 ? new Date() : null,
        summary: s.stepNo === 1 ? (parsed.data.notes ?? "Khởi tạo đề xuất sản phẩm (User Needs)") : null,
      }))
    );

    await writeAuditLog(tx, {
      actorId: auth.user.id,
      action: "RD_PROJECT_CREATE",
      entityType: "RD_PROJECT",
      entityId: proj.id,
      afterJson: { code: proj.code, title: proj.title },
    });
    return proj;
  });

  return NextResponse.json({ item: created }, { status: 201 });
}
