// @vitest-environment node
import { describe, expect, it } from "vitest";
import {
  buildProvenanceBundle,
  C2PA_SPEC_VERSION,
  classifyShotLicense,
  PROVENANCE_SCHEMA,
  verifyProvenanceBundle,
  type ProvenanceBundle,
} from "@/lib/provenance-audit";

const HASH_A = "a".repeat(64);
const HASH_B = "b".repeat(64);
const HASH_C = "c".repeat(64);
const HASH_D = "d".repeat(64);
const HASH_COMP = "e".repeat(64);

describe("provenance-audit C2PA / commercial compliance bundle (clipforge.provenance.v1)", () => {
  it("classifies all 5 commercial license tiers accurately", () => {
    expect(
      classifyShotLicense({ assetType: "ai_generated", provider: "fal-ai", modelId: "fal-ai/ltx-2.5/text-to-video/pro" }),
    ).toMatchObject({ licenseTier: "commercial-api", commercialClearance: "cleared" });

    expect(
      classifyShotLicense({ assetType: "ai_generated", provider: "local-video", modelId: "comfyui/wan-2.2" }),
    ).toMatchObject({ licenseTier: "open-weights-apache2", commercialClearance: "cleared" });

    expect(
      classifyShotLicense({ assetType: "ai_generated", provider: "local-video", modelId: "comfyui/ltx-2.5" }),
    ).toMatchObject({ licenseTier: "open-weights-community", commercialClearance: "review_required" });

    expect(classifyShotLicense({ assetType: "product_image" })).toMatchObject({
      licenseTier: "local-original",
      commercialClearance: "cleared",
    });

    expect(classifyShotLicense({ assetType: "stock_footage", license: "CC BY-NC 4.0" })).toMatchObject({
      licenseTier: "unknown",
      commercialClearance: "blocked",
    });

    expect(classifyShotLicense({ assetType: "unknown" })).toMatchObject({
      licenseTier: "unknown",
      commercialClearance: "blocked",
    });
  });

  it("produces a verified GREEN clipforge.provenance.v1 bundle with C2PA assertions and platform AI disclosure guidance", () => {
    const bundle = buildProvenanceBundle({
      projectId: "proj-prov-green",
      projectName: "Commercial Coffee Campaign",
      compositionId: "comp-001",
      compositionSha256: HASH_COMP,
      aigcBadgeBurnedIn: true,
      generatedAt: "2027-01-02T00:00:00.000Z",
      shots: [
        {
          shotId: 1,
          assetType: "product_image",
          sourceSha256: HASH_A,
          outputSha256: HASH_A,
          syntheticVisual: false,
          syntheticAudio: false,
          syntheticVoiceover: false,
        },
        {
          shotId: 2,
          assetType: "ai_generated",
          provider: "fal-ai",
          modelId: "fal-ai/ltx-2.5/text-to-video/fast",
          sourceSha256: HASH_A,
          outputSha256: HASH_B,
          syntheticVisual: true,
          syntheticAudio: true,
          syntheticVoiceover: true,
        },
        {
          shotId: 3,
          assetType: "ai_generated",
          provider: "local-video",
          modelId: "comfyui/wan-2.2",
          sourceSha256: HASH_C,
          outputSha256: HASH_D,
          syntheticVisual: true,
          syntheticAudio: false,
        },
      ],
    });

    expect(bundle.schema).toBe(PROVENANCE_SCHEMA);
    expect(bundle.c2paSpecVersion).toBe(C2PA_SPEC_VERSION);
    expect(bundle.riskLevel).toBe("green");
    expect(bundle.summary).toMatchObject({
      totalShots: 3,
      syntheticVisualShots: 2,
      syntheticAudioShots: 1,
      syntheticVoiceoverShots: 1,
      clearedShots: 3,
      reviewRequiredShots: 0,
      blockedShots: 0,
      hasSyntheticContent: true,
      aigcBadgeBurnedIn: true,
    });
    expect(bundle.shots[0].licenseTier).toBe("local-original");
    expect(bundle.shots[1].licenseTier).toBe("commercial-api");
    expect(bundle.shots[1].modelVersion).toBe("2.5");
    expect(bundle.shots[1].digitalSourceType).toBe("trainedAlgorithmicMedia");
    expect(bundle.shots[2].licenseTier).toBe("open-weights-apache2");

    // Platform AI disclosure recommendations required for Douyin, TikTok, and YouTube
    expect(bundle.platformDisclosures.douyin.required).toBe(true);
    expect(bundle.platformDisclosures.tiktok.required).toBe(true);
    expect(bundle.platformDisclosures.youtube.required).toBe(true);

    const verified = verifyProvenanceBundle(bundle, {
      expectedCompositionSha256: HASH_COMP,
      expectedShotHashes: { 2: { sourceSha256: HASH_A, outputSha256: HASH_B } },
    });
    expect(verified.valid).toBe(true);
    expect(verified.tampered).toBe(false);
    expect(verified.commercialClearanceOk).toBe(true);
    expect(verified.errors).toEqual([]);
  });

  it("grades AMBER for community open-weights or missing visible AIGC badge, and RED for missing commercial license", () => {
    const amberBundle = buildProvenanceBundle({
      projectId: "proj-amber",
      projectName: "Local LTX-2.5 Cut",
      aigcBadgeBurnedIn: false,
      shots: [
        {
          shotId: 1,
          assetType: "ai_generated",
          provider: "local-video",
          modelId: "comfyui/ltx-2.5",
          outputSha256: HASH_A,
          syntheticVisual: true,
          syntheticVoiceover: true,
        },
      ],
    });
    expect(amberBundle.riskLevel).toBe("amber");
    expect(amberBundle.shots[0].licenseTier).toBe("open-weights-community");

    // Default verification warns on community weights; strictCommercial blocks it
    const relaxedVerify = verifyProvenanceBundle(amberBundle);
    expect(relaxedVerify.valid).toBe(true);
    expect(relaxedVerify.warnings.some((w) => w.code === "COMMUNITY_LICENSE_REVIEW_REQUIRED")).toBe(true);

    const strictVerify = verifyProvenanceBundle(amberBundle, { strictCommercial: true });
    expect(strictVerify.valid).toBe(false);
    expect(strictVerify.commercialClearanceOk).toBe(false);
    expect(strictVerify.errors.some((e) => e.code === "COMMUNITY_LICENSE_REVIEW_REQUIRED")).toBe(true);

    // Unknown / missing commercial license -> RED and blocked by verifyProvenanceBundle()
    const redBundle = buildProvenanceBundle({
      projectId: "proj-red",
      projectName: "Unverified Footage",
      shots: [
        {
          shotId: 1,
          assetType: "stock_footage",
          license: "CC BY-NC 4.0",
          outputSha256: HASH_B,
        },
        {
          shotId: 2,
          assetType: "unknown",
          outputSha256: HASH_C,
        },
      ],
    });
    expect(redBundle.riskLevel).toBe("red");
    expect(redBundle.summary.blockedShots).toBe(2);

    const redVerify = verifyProvenanceBundle(redBundle);
    expect(redVerify.valid).toBe(false);
    expect(redVerify.tampered).toBe(false);
    expect(redVerify.commercialClearanceOk).toBe(false);
    expect(redVerify.errors.filter((e) => e.code === "MISSING_COMMERCIAL_LICENSE")).toHaveLength(2);
  });

  it("intercepts tampered SHA-256 hashes, altered shot metadata, downgraded risk grades, and live file hash mismatches", () => {
    const clean = buildProvenanceBundle({
      projectId: "proj-tamper",
      projectName: "Tamper Resistance Test",
      compositionSha256: HASH_COMP,
      aigcBadgeBurnedIn: true,
      shots: [
        {
          shotId: 1,
          assetType: "ai_generated",
          provider: "fal-ai",
          modelId: "fal-ai/ltx-2.5/text-to-video/pro",
          sourceSha256: HASH_A,
          outputSha256: HASH_B,
          syntheticVisual: true,
        },
      ],
    });
    expect(verifyProvenanceBundle(clean).valid).toBe(true);

    // 1) Tamper a shot's outputSha256 after export
    const tamperedHash: ProvenanceBundle = structuredClone(clean);
    tamperedHash.shots[0].outputSha256 = "f".repeat(64);
    const res1 = verifyProvenanceBundle(tamperedHash);
    expect(res1.valid).toBe(false);
    expect(res1.tampered).toBe(true);
    expect(res1.errors.map((e) => e.code)).toEqual(
      expect.arrayContaining(["MERKLE_ROOT_TAMPERED", "PAYLOAD_HASH_TAMPERED", "BUNDLE_DIGEST_TAMPERED"]),
    );

    // 2) Tamper a shot's licenseTier from unknown -> commercial-api or downgrade riskLevel red -> green
    const redBundle = buildProvenanceBundle({
      projectId: "proj-downgrade",
      projectName: "Downgrade Attempt",
      shots: [{ shotId: 1, assetType: "unknown", outputSha256: HASH_A }],
    });
    const downgraded: ProvenanceBundle = structuredClone(redBundle);
    downgraded.riskLevel = "green";
    const res2 = verifyProvenanceBundle(downgraded, { requireCommercialClearance: false });
    expect(res2.valid).toBe(false);
    expect(res2.tampered).toBe(true);
    expect(res2.errors.map((e) => e.code)).toContain("RISK_LEVEL_MISMATCH");

    // 3) Live file on disk differs from recorded outputSha256 (supply-chain replacement after export)
    const res3 = verifyProvenanceBundle(clean, {
      expectedShotHashes: { 1: { outputSha256: "9".repeat(64) } },
    });
    expect(res3.valid).toBe(false);
    expect(res3.tampered).toBe(true);
    expect(res3.errors.map((e) => e.code)).toContain("OUTPUT_HASH_MISMATCH");

    // 4) Malformed hash string intercepted
    const badFormat: ProvenanceBundle = structuredClone(clean);
    badFormat.shots[0].outputSha256 = "not-a-sha256";
    const res4 = verifyProvenanceBundle(badFormat);
    expect(res4.valid).toBe(false);
    expect(res4.tampered).toBe(true);
    expect(res4.errors.map((e) => e.code)).toContain("INVALID_OUTPUT_HASH");
  });
});
