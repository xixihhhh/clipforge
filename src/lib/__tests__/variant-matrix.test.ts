import { describe, it, expect } from "vitest";
import { NextRequest } from "next/server";
import type { Shot } from "@/lib/db/schema";
import {
  compileVariantMatrix,
  DEFAULT_MAX_VARIANTS,
  HARD_MAX_VARIANTS,
} from "@/lib/variant-matrix";
import { POST as variantMatrixRoute } from "@/app/api/project/[id]/variant-matrix/route";

const BASE_SHOTS: Shot[] = [
  {
    shotId: 1,
    type: "hook",
    duration: 3,
    description: "Opening hook close-up",
    camera: "push_in",
    visualSource: "ai_generate",
    transition: "direct_concat",
    voiceover: "Original opening hook",
  },
  {
    shotId: 2,
    type: "demo",
    duration: 5,
    description: "Product demonstration",
    camera: "pan_right",
    visualSource: "product_image",
    transition: "ffmpeg_fade",
    voiceover: "Watch how fast it removes wrinkles.",
  },
  {
    shotId: 3,
    type: "cta",
    duration: 2.5,
    description: "Closing offer card",
    camera: "static",
    visualSource: "product_image",
    transition: "ffmpeg_fade",
    voiceover: "Tap below to order.",
    textOverlay: { text: "Shop Now", style: "highlight" },
  },
];

describe("compileVariantMatrix", () => {
  it("deterministically generates Cartesian product across hooks, voices, languages, and CTAs", () => {
    const input = {
      shots: BASE_SHOTS,
      hooks: ["Stop wasting money!", "3 seconds to smooth skin"],
      voices: ["zh-CN-XiaoxiaoNeural", "en-US-AriaNeural"],
      languages: ["en", "es"],
      ctaOverlays: ["Tap Yellow Cart", "50% Off Today"],
      estimatedUnitCostUsd: 0.2,
    };

    const planA = compileVariantMatrix(input);
    const planB = compileVariantMatrix(input);

    expect(planA).toEqual(planB);
    expect(planA.dryRun).toBe(true);
    expect(planA.budgetExceeded).toBe(false);
    expect(planA.summary.cartesianTotal).toBe(16);
    expect(planA.summary.totalVariants).toBe(16);
    expect(planA.summary.totalEstimatedCostUsd).toBe(3.2);
    expect(planA.summary.axesCounts).toEqual({
      hooks: 2,
      voices: 2,
      languages: 2,
      ctaOverlays: 2,
    });
    expect(planA.summary.axisBreakdown.languages).toEqual({ en: 8, es: 8 });
    expect(planA.summary.axisBreakdown.hooks).toEqual({ "hook-1": 8, "hook-2": 8 });
  });

  it("substitutes hook voiceover, CTA overlay, and dubLanguage without mutating base shots", () => {
    const baseSnapshot = structuredClone(BASE_SHOTS);
    const plan = compileVariantMatrix({
      shots: BASE_SHOTS,
      hooks: [{ id: "h-pain", label: "Pain Hook", text: "Tired of dull coffee?" }],
      voices: [{ id: "v-energetic", label: "Energetic" }],
      languages: ["ja"],
      ctaOverlays: [{ id: "cta-cart", label: "Cart CTA", text: "今すぐチェック", style: "price" }],
    });

    expect(BASE_SHOTS).toEqual(baseSnapshot);
    expect(plan.variants).toHaveLength(1);
    const v = plan.variants[0];
    expect(v.id).toBe("v001_h-pain_v-energetic_ja_cta-cart");
    expect(v.shots[0].voiceover).toBe("Tired of dull coffee?");
    expect(v.shots[0].textOverlay).toEqual({ text: "Tired of dull coffee?", style: "title" });
    expect(v.shots[1].voiceover).toBe("Watch how fast it removes wrinkles.");
    expect(v.shots[2].textOverlay).toEqual({ text: "今すぐチェック", style: "price" });
    expect(v.shots.every((s) => s.dubLanguage === "ja")).toBe(true);
  });

  it("enforces default maxVariants (24) and hard cap (100)", () => {
    const manyHooks = Array.from({ length: 10 }, (_, i) => `Hook ${i + 1}`);
    const manyVoices = Array.from({ length: 5 }, (_, i) => `voice-${i + 1}`);
    const languages = ["en", "zh", "es"];

    const defaultCapped = compileVariantMatrix({
      shots: BASE_SHOTS,
      hooks: manyHooks,
      voices: manyVoices,
      languages,
    });
    expect(defaultCapped.maxVariants).toBe(DEFAULT_MAX_VARIANTS);
    expect(defaultCapped.summary.cartesianTotal).toBe(150);
    expect(defaultCapped.summary.totalVariants).toBe(24);
    expect(defaultCapped.summary.truncatedByMaxVariants).toBe(126);

    const hardCapped = compileVariantMatrix({
      shots: BASE_SHOTS,
      hooks: manyHooks,
      voices: manyVoices,
      languages,
      maxVariants: 500,
    });
    expect(hardCapped.maxVariants).toBe(HARD_MAX_VARIANTS);
    expect(hardCapped.summary.totalVariants).toBe(100);
    expect(hardCapped.summary.truncatedByMaxVariants).toBe(50);
  });

  it("prunes variants and flags budgetExceeded when over maxBudgetUsd (default prune strategy)", () => {
    const plan = compileVariantMatrix({
      shots: BASE_SHOTS,
      hooks: ["H1", "H2", "H3"],
      voices: ["V1", "V2"],
      languages: ["en", "de"],
      estimatedUnitCostUsd: 0.5,
      maxBudgetUsd: 2.0,
      dryRun: false,
    });

    expect(plan.budgetExceeded).toBe(true);
    expect(plan.budgetGate.status).toBe("pruned");
    expect(plan.budgetGate.canExecute).toBe(true);
    expect(plan.summary.unprunedEstimatedCostUsd).toBe(6.0);
    expect(plan.summary.totalVariants).toBe(4);
    expect(plan.summary.prunedByBudget).toBe(8);
    expect(plan.summary.totalEstimatedCostUsd).toBe(2.0);
  });

  it("refuses execution when over maxBudgetUsd with budgetStrategy='reject'", () => {
    const plan = compileVariantMatrix({
      shots: BASE_SHOTS,
      hooks: ["H1", "H2"],
      languages: ["en", "fr", "es"],
      estimatedUnitCostUsd: 1.0,
      maxBudgetUsd: 2.5,
      budgetStrategy: "reject",
      dryRun: false,
    });

    expect(plan.budgetExceeded).toBe(true);
    expect(plan.budgetGate.status).toBe("refused");
    expect(plan.budgetGate.canExecute).toBe(false);
    expect(plan.variants).toHaveLength(0);
    expect(plan.summary.prunedByBudget).toBe(6);
    expect(plan.summary.totalEstimatedCostUsd).toBe(0);
  });

  it("falls back to single default entries when optional axes are omitted", () => {
    const plan = compileVariantMatrix({
      shots: BASE_SHOTS,
      languages: ["en", "zh", "es", "ja", "fr", "de"],
    });
    expect(plan.summary.totalVariants).toBe(6);
    expect(plan.variants[0].shots[0].voiceover).toBe("Original opening hook");
    expect(plan.variants[0].shots[2].textOverlay?.text).toBe("Shop Now");
  });

  it("throws on empty shots or negative budget/cost", () => {
    expect(() => compileVariantMatrix({ shots: [] })).toThrow(/at least one base shot/i);
    expect(() => compileVariantMatrix({ shots: BASE_SHOTS, estimatedUnitCostUsd: -1 })).toThrow(/non-negative/i);
    expect(() => compileVariantMatrix({ shots: BASE_SHOTS, maxBudgetUsd: -5 })).toThrow(/non-negative/i);
  });
});

describe("POST /api/project/[id]/variant-matrix", () => {
  it("compiles an inline headless dry-run matrix and returns budgetGate status", async () => {
    const req = new NextRequest("http://localhost/api/project/proj-123/variant-matrix", {
      method: "POST",
      headers: { "content-type": "application/json", "accept-language": "en-US" },
      body: JSON.stringify({
        shots: BASE_SHOTS,
        hooks: ["Hook A", "Hook B"],
        languages: ["en", "es"],
        estimatedUnitCostUsd: 0.25,
        maxBudgetUsd: 1.0,
        dryRun: true,
      }),
    });

    const res = await variantMatrixRoute(req, { params: Promise.resolve({ id: "proj-123" }) });
    expect(res.status).toBe(200);
    const data = await res.json();
    expect(data.success).toBe(true);
    expect(data.source).toBe("inline");
    expect(data.dryRun).toBe(true);
    expect(data.budgetExceeded).toBe(false);
    expect(data.plan.summary.totalVariants).toBe(4);
  });

  it("returns 422 when non-dryRun request is refused by budget gate", async () => {
    const req = new NextRequest("http://localhost/api/project/proj-123/variant-matrix", {
      method: "POST",
      headers: { "content-type": "application/json", "accept-language": "en-US" },
      body: JSON.stringify({
        shots: BASE_SHOTS,
        hooks: ["Hook A", "Hook B", "Hook C"],
        languages: ["en", "ja"],
        estimatedUnitCostUsd: 1.0,
        maxBudgetUsd: 2.0,
        budgetStrategy: "reject",
        dryRun: false,
      }),
    });

    const res = await variantMatrixRoute(req, { params: Promise.resolve({ id: "proj-123" }) });
    expect(res.status).toBe(422);
    const data = await res.json();
    expect(data.success).toBe(false);
    expect(data.budgetExceeded).toBe(true);
    expect(data.budgetGate.status).toBe("refused");
  });

  it("rejects invalid project IDs", async () => {
    const req = new NextRequest("http://localhost/api/project/bad!id/variant-matrix", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ shots: BASE_SHOTS }),
    });
    const res = await variantMatrixRoute(req, { params: Promise.resolve({ id: "bad!id" }) });
    expect(res.status).toBe(400);
  });

  it("enforces MCP aliases budgetCapUsd & ctas plus captionPresets & overlayPreset", async () => {
    const req = new NextRequest("http://localhost/api/project/proj-mcp/variant-matrix", {
      method: "POST",
      headers: { "content-type": "application/json", "accept-language": "en-US" },
      body: JSON.stringify({
        shots: BASE_SHOTS,
        hooks: ["Hook 1", "Hook 2"],
        ctas: ["Buy Now", "Save 30%"],
        captionPresets: ["standard", "bold"],
        overlayPreset: "price-drop",
        estimatedUnitCostUsd: 0.5,
        budgetCapUsd: 1.5,
        dryRun: true,
      }),
    });

    const res = await variantMatrixRoute(req, { params: Promise.resolve({ id: "proj-mcp" }) });
    expect(res.status).toBe(200);
    const data = await res.json();
    expect(data.success).toBe(true);
    expect(data.executed).toBe(false);
    expect(data.mode).toBe("dry_run");
    expect(data.queuedJobs).toEqual([]);
    // 2 hooks × 2 ctas × 2 captionPresets = 8 requested ($4.00) -> pruned to 3 ($1.50) by budgetCapUsd
    expect(data.budgetExceeded).toBe(true);
    expect(data.plan.maxBudgetUsd).toBe(1.5);
    expect(data.plan.summary.cartesianTotal).toBe(8);
    expect(data.plan.summary.totalVariants).toBe(3);
    expect(data.plan.overlayPreset).toBe("price-drop");
    expect(data.plan.variants[0].captionPreset).toBe("standard");
    expect(data.plan.variants[0].overlayPreset).toBe("price-drop");
    expect(data.plan.variants[0].ctaOverlay.text).toBe("Buy Now");
  });

  it("refuses dryRun=false over budgetCapUsd with budgetStrategy='reject'", async () => {
    const req = new NextRequest("http://localhost/api/project/proj-mcp/variant-matrix", {
      method: "POST",
      headers: { "content-type": "application/json", "accept-language": "en-US" },
      body: JSON.stringify({
        shots: BASE_SHOTS,
        hooks: ["Hook 1", "Hook 2"],
        ctas: ["Buy Now", "Save 30%"],
        estimatedUnitCostUsd: 1.0,
        budgetCapUsd: 2.0,
        budgetStrategy: "reject",
        dryRun: false,
      }),
    });
    const res = await variantMatrixRoute(req, { params: Promise.resolve({ id: "proj-mcp" }) });
    expect(res.status).toBe(422);
    const data = await res.json();
    expect(data.executed).toBe(false);
    expect(data.mode).toBe("refused");
    expect(data.queuedJobs).toEqual([]);
  });

  it("reports honest plan_only (executed: false) when dryRun=false uses inline shots", async () => {
    const req = new NextRequest("http://localhost/api/project/proj-inline/variant-matrix", {
      method: "POST",
      headers: { "content-type": "application/json", "accept-language": "en-US" },
      body: JSON.stringify({
        shots: BASE_SHOTS,
        hooks: ["Hook 1"],
        ctas: ["Shop Now"],
        dryRun: false,
      }),
    });
    const res = await variantMatrixRoute(req, { params: Promise.resolve({ id: "proj-inline" }) });
    expect(res.status).toBe(200);
    const data = await res.json();
    expect(data.success).toBe(true);
    expect(data.dryRun).toBe(false);
    expect(data.executed).toBe(false);
    expect(data.mode).toBe("plan_only");
    expect(data.queuedJobs).toEqual([]);
    expect(data.executionNotice).toBeTruthy();
  });

  it("rejects invalid captionPresets or overlayPreset values", async () => {
    const badCaption = new NextRequest("http://localhost/api/project/proj-1/variant-matrix", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ shots: BASE_SHOTS, captionPresets: ["nonexistent"] }),
    });
    expect((await variantMatrixRoute(badCaption, { params: Promise.resolve({ id: "proj-1" }) })).status).toBe(400);

    const badOverlay = new NextRequest("http://localhost/api/project/proj-1/variant-matrix", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ shots: BASE_SHOTS, overlayPreset: "bad-preset" }),
    });
    expect((await variantMatrixRoute(badOverlay, { params: Promise.resolve({ id: "proj-1" }) })).status).toBe(400);
  });
});
