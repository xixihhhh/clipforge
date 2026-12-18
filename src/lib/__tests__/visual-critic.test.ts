import { describe, expect, it } from "vitest";
import {
  applyAutoRepositionPatches,
  buildVisualCriticPrompt,
  parseVisualCriticResponse,
  VISUAL_CRITIC_PLATFORMS,
} from "@/lib/visual-critic";
import { getPlatformSafeZone } from "@/lib/ecommerce-overlays";

describe("buildVisualCriticPrompt", () => {
  it("builds multimodal [originalProductPhoto, renderedContactSheet] prompts with exact safe zones across all 5 platforms", () => {
    for (const platform of VISUAL_CRITIC_PLATFORMS) {
      const bundle = buildVisualCriticPrompt({
        platform,
        originalProductPhotoUri: "/api/files/proj-1/product.jpg",
        renderedContactSheetUri: "/api/files/proj-1/sheet.png",
        productName: "Matcha Essence Bottle",
        frameTimes: [0.15, 2.4, 5.1, 8.2],
        overlays: [{ id: "ov-price", type: "price-drop-slam", x: 100, y: 300, width: 640, height: 220 }],
      });

      expect(bundle.platform).toBe(platform);
      expect(bundle.images).toEqual([
        { role: "original_product_photo", uri: "/api/files/proj-1/product.jpg" },
        { role: "rendered_contact_sheet", uri: "/api/files/proj-1/sheet.png" },
      ]);
      expect(bundle.safeZone).toEqual(getPlatformSafeZone(platform, bundle.dimensions.width, bundle.dimensions.height));
      expect(bundle.systemPrompt).toContain("overlay_covers_face");
      expect(bundle.systemPrompt).toContain("overlay_covers_product");
      expect(bundle.systemPrompt).toContain("safe_zone_breach");
      expect(bundle.systemPrompt).toContain("product_label_morph");
      expect(bundle.systemPrompt).toContain("caption_clipped");
      expect(bundle.userPrompt).toContain("Matcha Essence Bottle");
      expect(bundle.userPrompt).toContain("frame[1]=2.40s");
    }

    const zhPrompt = buildVisualCriticPrompt({
      platform: "douyin",
      originalProductPhotoUri: "/p.jpg",
      renderedContactSheetUri: "/s.png",
      locale: "zh",
    });
    expect(zhPrompt.systemPrompt).toContain("成片视觉质检官");
  });
});

describe("parseVisualCriticResponse", () => {
  it("routes layout defects to $0 auto-reposition patches and label morphing to bounded video-repair-plan recommendations", () => {
    const mockedVlmOutput = [
      "Here is the visual audit result:",
      "```json",
      JSON.stringify({
        overallScore: 54,
        summary: "Price overlay covers face & breaches right safe zone; bottle label warps at 5.2s; caption clipped.",
        defects: [
          {
            code: "overlay_covers_face",
            severity: "high",
            frameIndex: 1,
            overlayId: "ov-slam",
            region: { x: 0.25, y: 0.22, width: 0.4, height: 0.2 },
            summary: "Price slam card overlaps presenter's chin and eyes",
          },
          {
            code: "overlay_covers_product",
            severity: "medium",
            frameIndex: 2,
            overlayId: "ov-receipt",
            region: { x: 0.3, y: 0.52, width: 0.35, height: 0.28 },
            summary: "Receipt card partially obscures bottle center",
          },
          {
            code: "safe_zone_breach",
            severity: "high",
            frameIndex: 2,
            overlayId: "ov-badge",
            region: { x: 0.8, y: 0.78, width: 0.2, height: 0.14 },
            summary: "Badge crosses into Douyin right engagement icons and bottom cart zone",
          },
          {
            code: "caption_clipped",
            severity: "medium",
            frameIndex: 3,
            region: { x: 0.02, y: 0.86, width: 0.96, height: 0.08 },
            summary: "Bottom subtitle clips left edge and sits behind platform description",
          },
          {
            code: "product_label_morph",
            severity: "high",
            frameIndex: 2,
            shotId: 3,
            timeSec: 5.2,
            region: { x: 0.36, y: 0.42, width: 0.28, height: 0.26 },
            summary: "Brand logo text on bottle morphs into garbled characters compared to original photo",
          },
        ],
      }),
      "```",
    ].join("\n");

    const report = parseVisualCriticResponse(mockedVlmOutput, {
      platform: "douyin",
      projectId: "proj-crit-1",
      width: 1080,
      height: 1920,
      durationSec: 12,
      frameTimes: [0.2, 2.4, 5.2, 8.6],
      overlays: [
        { id: "ov-slam", x: 180, y: 420, width: 640, height: 220 },
        { id: "ov-receipt", x: 240, y: 980, width: 480, height: 340 },
        { id: "ov-badge", x: 860, y: 1520, width: 200, height: 120 },
      ],
    });

    expect(report.verdict).toBe("fail");
    expect(report.overallScore).toBe(54);
    expect(report.defects).toHaveLength(5);

    // 4 layout defects -> 4 strictly $0 auto-reposition patches
    expect(report.autoRepositionPatches).toHaveLength(4);
    expect(report.autoRepositionPatches.every((p) => p.costUsd === 0)).toBe(true);

    const facePatch = report.autoRepositionPatches.find((p) => p.defectCode === "overlay_covers_face");
    expect(facePatch?.overlayId).toBe("ov-slam");
    expect(facePatch?.offsetY).toBeGreaterThan(0); // nudged downward away from face
    expect(facePatch?.recommendedAnchor).toBe("bottom-left");

    const prodPatch = report.autoRepositionPatches.find((p) => p.defectCode === "overlay_covers_product");
    expect(prodPatch?.overlayId).toBe("ov-receipt");
    expect(prodPatch?.offsetY).toBeLessThan(0); // nudged upward away from lower-mid product
    expect(prodPatch?.recommendedAnchor).toBe("top-left");

    const safePatch = report.autoRepositionPatches.find((p) => p.defectCode === "safe_zone_breach");
    expect(safePatch?.overlayId).toBe("ov-badge");
    expect(safePatch?.offsetX).toBeLessThan(0); // pulled left out of right action bar
    expect(safePatch?.offsetY).toBeLessThan(0); // lifted out of bottom caption/cart bar

    const captionPatch = report.autoRepositionPatches.find((p) => p.defectCode === "caption_clipped");
    expect(captionPatch?.target).toBe("caption");
    expect(captionPatch?.offsetY).toBeLessThan(0);
    expect(captionPatch?.scaleFactor).toBe(0.88);

    // 1 generative defect -> bounded repair recommendation linked to /api/project/proj-crit-1/repair
    expect(report.repairRecommendations).toHaveLength(1);
    const repair = report.repairRecommendations[0];
    expect(repair.defectCode).toBe("product_label_morph");
    expect(repair.shotId).toBe(3);
    expect(repair.requestedScope).toBe("region");
    expect(repair.window.start).toBeCloseTo(4.45, 2);
    expect(repair.window.end).toBeCloseTo(5.95, 2);
    expect(repair.repairPlanEndpoint).toBe("/api/project/proj-crit-1/repair");
    expect(repair.repairRequestBody.requestedRegion).toEqual({ x: 0.36, y: 0.42, width: 0.28, height: 0.26 });

    // Apply $0 patches and confirm every overlay lands strictly inside Douyin safe zone
    const fixed = applyAutoRepositionPatches(
      [
        { id: "ov-slam", x: 180, y: 420, width: 640, height: 220 },
        { id: "ov-receipt", x: 240, y: 980, width: 480, height: 340 },
        { id: "ov-badge", x: 860, y: 1520, width: 200, height: 120 },
      ],
      report.autoRepositionPatches,
      { platform: "douyin", width: 1080, height: 1920 },
    );
    const safe = getPlatformSafeZone("douyin", 1080, 1920);
    for (const ov of fixed) {
      expect(ov.x).toBeGreaterThanOrEqual(safe.left);
      expect(ov.x + ov.width).toBeLessThanOrEqual(safe.left + safe.width);
      expect(ov.y).toBeGreaterThanOrEqual(safe.top);
      expect(ov.y + ov.height).toBeLessThanOrEqual(safe.top + safe.height);
    }
  });

  it("returns pass verdict on clean contact sheets and degrades gracefully on unparseable output", () => {
    const clean = parseVisualCriticResponse(
      { overallScore: 96, summary: "All frames crisp and safe-zone clean.", defects: [] },
      { platform: "reels" },
    );
    expect(clean.verdict).toBe("pass");
    expect(clean.defects).toEqual([]);
    expect(clean.estimatedFixCostUsd).toBe(0);

    const broken = parseVisualCriticResponse("not json at all", { platform: "shorts" });
    expect(broken.verdict).toBe("warn");
    expect(broken.parseWarnings).toContain("unparseable_vlm_json");
  });
});
