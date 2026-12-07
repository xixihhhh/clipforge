import { NextRequest, NextResponse } from "next/server";
import { and, desc, eq } from "drizzle-orm";
import { getDb } from "@/lib/db";
import { scripts } from "@/lib/db/schema";
import { apiError, errText } from "@/lib/api-error";
import {
  compileVariantMatrix,
  type BudgetGateStrategy,
  type VariantCtaInput,
  type VariantHookInput,
  type VariantLanguage,
  type VariantMatrixShotInput,
  type VariantVoiceInput,
} from "@/lib/variant-matrix";

export const runtime = "nodejs";

/**
 * Compile an N×M A/B variant matrix plan for a project.
 *
 * Loads shots from the project's selected/latest script in SQLite, or accepts inline `shots`
 * for headless/MCP callers that want to compile and budget-check a matrix without DB state.
 */
export async function POST(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    const { id } = await params;
    if (!/^[a-zA-Z0-9-]+$/.test(id)) {
      return apiError(req, "无效的项目ID", "Invalid project ID");
    }

    let body: Record<string, unknown> = {};
    try {
      const parsed = await req.json();
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
        body = parsed as Record<string, unknown>;
      }
    } catch {
      return apiError(req, "请求体必须是合法 JSON 对象", "Request body must be a valid JSON object");
    }

    if (body.scriptId !== undefined && (typeof body.scriptId !== "string" || !/^[a-zA-Z0-9-]+$/.test(body.scriptId))) {
      return apiError(req, "无效的脚本ID", "Invalid script ID");
    }

    let baseShots: VariantMatrixShotInput[] | undefined;
    let source: "inline" | "sqlite" = "sqlite";
    let scriptId: string | null = null;

    if (body.shots !== undefined) {
      if (!Array.isArray(body.shots) || body.shots.length === 0) {
        return apiError(req, "shots 必须是非空数组", "shots must be a non-empty array");
      }
      baseShots = body.shots as VariantMatrixShotInput[];
      source = "inline";
    } else {
      const db = getDb();
      const requestedScriptId = typeof body.scriptId === "string" ? body.scriptId : undefined;
      const rows = await db
        .select()
        .from(scripts)
        .where(
          requestedScriptId
            ? and(eq(scripts.projectId, id), eq(scripts.id, requestedScriptId))
            : eq(scripts.projectId, id),
        )
        .orderBy(desc(scripts.selected), desc(scripts.version))
        .limit(1);

      const script = rows[0];
      if (!script || !Array.isArray(script.shots) || script.shots.length === 0) {
        return apiError(
          req,
          "项目暂无可用脚本分镜，请先生成脚本或在请求中传入 shots",
          "No project script shots found; generate a script first or pass inline shots",
          404,
        );
      }
      baseShots = script.shots;
      scriptId = script.id;
    }

    if (body.maxVariants !== undefined && (typeof body.maxVariants !== "number" || !Number.isFinite(body.maxVariants) || body.maxVariants < 1)) {
      return apiError(req, "maxVariants 必须是正数", "maxVariants must be a positive number");
    }
    if (
      body.estimatedUnitCostUsd !== undefined &&
      (typeof body.estimatedUnitCostUsd !== "number" || !Number.isFinite(body.estimatedUnitCostUsd) || body.estimatedUnitCostUsd < 0)
    ) {
      return apiError(req, "estimatedUnitCostUsd 必须是非负数", "estimatedUnitCostUsd must be a non-negative number");
    }
    if (
      body.maxBudgetUsd !== undefined &&
      (typeof body.maxBudgetUsd !== "number" || !Number.isFinite(body.maxBudgetUsd) || body.maxBudgetUsd < 0)
    ) {
      return apiError(req, "maxBudgetUsd 必须是非负数", "maxBudgetUsd must be a non-negative number");
    }
    if (body.dryRun !== undefined && typeof body.dryRun !== "boolean") {
      return apiError(req, "dryRun 必须是布尔值", "dryRun must be a boolean");
    }
    if (body.budgetStrategy !== undefined && body.budgetStrategy !== "prune" && body.budgetStrategy !== "reject") {
      return apiError(req, "budgetStrategy 仅支持 prune 或 reject", "budgetStrategy must be 'prune' or 'reject'");
    }

    const plan = compileVariantMatrix({
      shots: baseShots,
      hooks: Array.isArray(body.hooks) ? (body.hooks as VariantHookInput[]) : undefined,
      voices: Array.isArray(body.voices) ? (body.voices as VariantVoiceInput[]) : undefined,
      languages: Array.isArray(body.languages) ? (body.languages as VariantLanguage[]) : undefined,
      ctaOverlays: Array.isArray(body.ctaOverlays) ? (body.ctaOverlays as VariantCtaInput[]) : undefined,
      maxVariants: typeof body.maxVariants === "number" ? body.maxVariants : undefined,
      estimatedUnitCostUsd: typeof body.estimatedUnitCostUsd === "number" ? body.estimatedUnitCostUsd : undefined,
      maxBudgetUsd: typeof body.maxBudgetUsd === "number" ? body.maxBudgetUsd : undefined,
      budgetStrategy: body.budgetStrategy as BudgetGateStrategy | undefined,
      dryRun: typeof body.dryRun === "boolean" ? body.dryRun : true,
      sourceRef: typeof body.sourceRef === "string" ? body.sourceRef : id,
    });

    if (!plan.dryRun && plan.budgetGate.status === "refused") {
      return NextResponse.json(
        {
          success: false,
          error: errText(
            req,
            `预估费用超出预算上限（$${plan.budgetGate.requestedCostUsd.toFixed(2)} > $${plan.maxBudgetUsd?.toFixed(2)}），已拒绝执行`,
            plan.budgetGate.message,
          ),
          projectId: id,
          source,
          scriptId,
          dryRun: plan.dryRun,
          budgetExceeded: plan.budgetExceeded,
          budgetGate: plan.budgetGate,
          plan,
        },
        { status: 422 },
      );
    }

    return NextResponse.json({
      success: true,
      projectId: id,
      source,
      scriptId,
      dryRun: plan.dryRun,
      budgetExceeded: plan.budgetExceeded,
      budgetGate: plan.budgetGate,
      plan,
    });
  } catch (error) {
    console.error("编译变体矩阵失败:", error);
    return NextResponse.json(
      {
        error: errText(
          req,
          "编译变体矩阵失败，请检查参数后重试",
          "Failed to compile variant matrix; check input parameters and retry",
        ),
      },
      { status: 500 },
    );
  }
}
