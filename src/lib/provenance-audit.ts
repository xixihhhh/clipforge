/**
 * Shot-Level C2PA / Commercial Provenance Compliance Audit Bundle (`clipforge.provenance.v1`).
 *
 * Aligns with C2PA Content Credentials 2.1 semantics (`c2pa.actions`, `c2pa.hash.data`,
 * IPTC `digitalSourceType`) while providing deterministic offline verification (`verifyProvenanceBundle`)
 * that intercepts tampered SHA-256 hashes, altered shot records, downgraded risk grades, or
 * missing commercial license clearance.
 *
 * Pure & deterministic (zero network / FFmpeg I/O).
 */
import { createHash } from "node:crypto";

export const PROVENANCE_SCHEMA = "clipforge.provenance.v1" as const;
export const C2PA_SPEC_VERSION = "2.1" as const;

export type LicenseTier =
  | "commercial-api"
  | "open-weights-apache2"
  | "open-weights-community"
  | "local-original"
  | "unknown";

export type ComplianceRiskLevel = "green" | "amber" | "red";

export type CommercialClearance = "cleared" | "review_required" | "blocked";

export type C2paDigitalSourceType =
  | "trainedAlgorithmicMedia"
  | "compositeWithTrainedAlgorithmicMedia"
  | "digitalCapture";

export interface ShotProvenanceInput {
  shotId: number;
  assetId?: string | null;
  assetType: "ai_generated" | "product_image" | "user_upload" | "stock_footage" | "unknown";
  provider?: string | null;
  modelId?: string | null;
  modelVersion?: string | null;
  license?: string | null;
  sourceSha256?: string | null;
  outputSha256?: string | null;
  syntheticVisual?: boolean;
  syntheticAudio?: boolean;
  syntheticVoiceover?: boolean;
  sourceUrl?: string | null;
  author?: string | null;
  fileName?: string | null;
}

export interface C2paAssertionSummary {
  label: string;
  action: "c2pa.created" | "c2pa.edited" | "c2pa.transcoded";
  softwareAgent: string;
  digitalSourceType: C2paDigitalSourceType;
  parameters?: Record<string, string | boolean | number>;
}

export interface BilingualReason {
  code: string;
  zh: string;
  en: string;
}

export interface ShotProvenanceRecord {
  shotId: number;
  shotRef: string;
  assetType: ShotProvenanceInput["assetType"];
  modelId: string | null;
  modelVersion: string | null;
  provider: string | null;
  licenseTier: LicenseTier;
  licenseDetail: string;
  commercialClearance: CommercialClearance;
  sourceSha256: string | null;
  outputSha256: string | null;
  syntheticVisual: boolean;
  syntheticAudio: boolean;
  syntheticVoiceover: boolean;
  digitalSourceType: C2paDigitalSourceType;
  c2paAssertions: C2paAssertionSummary[];
  sourceUrl: string | null;
  author: string | null;
  attributionRequired: boolean;
  riskLevel: ComplianceRiskLevel;
  riskReasons: BilingualReason[];
}

export interface PlatformDisclosureAdvice {
  platform: "douyin" | "tiktok" | "youtube";
  required: boolean;
  labelType:
    | "visible_badge_and_gb45438_metadata"
    | "creator_ai_label_and_c2pa"
    | "altered_or_synthetic_disclosure"
    | "optional";
  zh: string;
  en: string;
  checklist: string[];
}

export interface ProvenanceBundleSummary {
  totalShots: number;
  syntheticVisualShots: number;
  syntheticAudioShots: number;
  syntheticVoiceoverShots: number;
  clearedShots: number;
  reviewRequiredShots: number;
  blockedShots: number;
  missingOutputHashShots: number;
  licenseTierCounts: Record<LicenseTier, number>;
  hasSyntheticContent: boolean;
  aigcBadgeBurnedIn: boolean | null;
}

export interface ProvenanceIntegritySeal {
  algorithm: "sha256";
  canonicalPayloadSha256: string;
  shotMerkleRoot: string;
  bundleDigest: string;
}

export interface ProvenanceBundle {
  schema: typeof PROVENANCE_SCHEMA;
  c2paSpecVersion: typeof C2PA_SPEC_VERSION;
  projectId: string;
  projectName: string;
  compositionId: string | null;
  compositionSha256: string | null;
  generatedAt: string;
  generator: {
    name: "ClipForge";
    version: string;
  };
  summary: ProvenanceBundleSummary;
  shots: ShotProvenanceRecord[];
  platformDisclosures: {
    douyin: PlatformDisclosureAdvice;
    tiktok: PlatformDisclosureAdvice;
    youtube: PlatformDisclosureAdvice;
  };
  riskLevel: ComplianceRiskLevel;
  riskReasons: BilingualReason[];
  integrity: ProvenanceIntegritySeal;
}

export interface ProvenanceVerifyIssue {
  code: string;
  shotId?: number;
  zh: string;
  en: string;
}

export interface VerifyProvenanceOptions {
  /** Reject bundles with unknown/blocked commercial license tiers (default true). */
  requireCommercialClearance?: boolean;
  /** Also flag `open-weights-community` as requiring explicit commercial license sign-off (default false -> warning only). */
  strictCommercial?: boolean;
  /** Optional live SHA-256 digests computed from files on disk to catch post-export file tampering. */
  expectedShotHashes?: Record<number, { sourceSha256?: string; outputSha256?: string }>;
  expectedCompositionSha256?: string;
}

export interface VerifyProvenanceResult {
  valid: boolean;
  tampered: boolean;
  commercialClearanceOk: boolean;
  computedPayloadSha256: string;
  computedMerkleRoot: string;
  computedBundleDigest: string;
  expectedRiskLevel: ComplianceRiskLevel;
  errors: ProvenanceVerifyIssue[];
  warnings: ProvenanceVerifyIssue[];
}

const SHA256_RE = /^[a-f0-9]{64}$/;

const COMMERCIAL_API_PROVIDERS = new Set([
  "fal-ai",
  "fal",
  "openrouter",
  "atlas-cloud",
  "atlas",
  "volcengine",
  "ark",
  "alibaba",
  "dashscope",
  "openai",
  "imagineart",
  "lxmone",
  "replicate",
  "muxgate",
  "runway",
  "kling",
  "minimax",
  "google",
  "veo",
  "vidu",
  "luma",
  "pika",
  "sand-ai",
]);

function sha256Hex(text: string): string {
  return createHash("sha256").update(text, "utf8").digest("hex");
}

function stableJson(value: unknown): string {
  if (value === null || typeof value !== "object") {
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) {
    return `[${value.map((v) => stableJson(v)).join(",")}]`;
  }
  const record = value as Record<string, unknown>;
  const keys = Object.keys(record).sort();
  return `{${keys.map((k) => `${JSON.stringify(k)}:${stableJson(record[k])}`).join(",")}}`;
}

function normalizeSha(raw?: string | null): string | null {
  if (typeof raw !== "string") return null;
  const trimmed = raw.trim().toLowerCase();
  return trimmed || null;
}

function inferModelVersion(modelId?: string | null, explicitVersion?: string | null): string | null {
  if (explicitVersion?.trim()) return explicitVersion.trim();
  if (!modelId?.trim()) return null;
  const m = modelId.match(/(?:^|[-/_])v?(\d+(?:\.\d+)+|\d{6,8})(?:[-/_]|$)/i);
  if (m) return m[1];
  const single = modelId.match(/(?:^|[-/_])(v\d+|q\d+|r\d+)(?:[-/_]|$)/i);
  return single ? single[1] : null;
}

/** Classify a shot's commercial license tier and clearance deterministically. */
export function classifyShotLicense(input: {
  assetType: ShotProvenanceInput["assetType"];
  provider?: string | null;
  modelId?: string | null;
  license?: string | null;
}): {
  licenseTier: LicenseTier;
  licenseDetail: string;
  commercialClearance: CommercialClearance;
  attributionRequired: boolean;
} {
  const provider = (input.provider ?? "").trim().toLowerCase();
  const modelId = (input.modelId ?? "").trim().toLowerCase();
  const license = (input.license ?? "").trim();
  const licenseLower = license.toLowerCase();

  if (input.assetType === "product_image" || input.assetType === "user_upload") {
    return {
      licenseTier: "local-original",
      licenseDetail:
        input.assetType === "product_image"
          ? "First-party product photography (merchant-owned original)"
          : "User-uploaded original footage",
      commercialClearance: "cleared",
      attributionRequired: false,
    };
  }

  if (input.assetType === "stock_footage") {
    if (!licenseLower) {
      return {
        licenseTier: "unknown",
        licenseDetail: "Stock asset missing explicit license metadata — commercial clearance required",
        commercialClearance: "blocked",
        attributionRequired: false,
      };
    }
    if (/(?:\bnc\b|non-?commercial|\bnd\b|no-?derivatives|editorial)/i.test(licenseLower)) {
      return {
        licenseTier: "unknown",
        licenseDetail: `Restricted stock license (${license}) — not cleared for paid commercial ads`,
        commercialClearance: "blocked",
        attributionRequired: true,
      };
    }
    const needsAttribution = /\bby\b|cc-by|cc by|attribution/i.test(licenseLower) && !/cc0|public domain|pdm/i.test(licenseLower);
    return {
      licenseTier: "commercial-api",
      licenseDetail: `Commercial-safe stock license (${license})`,
      commercialClearance: "cleared",
      attributionRequired: needsAttribution,
    };
  }

  if (input.assetType === "ai_generated") {
    // Explicit license string hints first (e.g. Apache-2.0 / community)
    if (/apache[-\s]?2(\.0)?|\bmit\b/i.test(licenseLower)) {
      return {
        licenseTier: "open-weights-apache2",
        licenseDetail: `Open-weights Apache-2.0 / permissive license (${license || modelId || "local"})`,
        commercialClearance: "cleared",
        attributionRequired: false,
      };
    }
    if (/community|non-?commercial|research/i.test(licenseLower)) {
      return {
        licenseTier: "open-weights-community",
        licenseDetail: `Open-weights community license (${license}) — verify commercial revenue/seat cap`,
        commercialClearance: "review_required",
        attributionRequired: false,
      };
    }

    // Hosted commercial API providers
    if (COMMERCIAL_API_PROVIDERS.has(provider)) {
      return {
        licenseTier: "commercial-api",
        licenseDetail: `Hosted commercial API (${provider}${modelId ? ` · ${modelId}` : ""})`,
        commercialClearance: "cleared",
        attributionRequired: false,
      };
    }

    // Local / open-weights models
    const isLocalHost =
      provider === "local-video" ||
      provider === "comfyui" ||
      provider === "wangp" ||
      provider === "local" ||
      /^(?:comfyui|wangp|local)\//.test(modelId);

    if (isLocalHost || modelId) {
      if (/(?:wan[-_]?2\.[12]|mochi|flux[-.]?1?[-.]?schnell|cogvideox|apache)/i.test(modelId)) {
        return {
          licenseTier: "open-weights-apache2",
          licenseDetail: `Apache-2.0 open weights (${modelId || provider})`,
          commercialClearance: "cleared",
          attributionRequired: false,
        };
      }
      if (/(?:ltx-?2(?:\.5)?|hunyuan|flux[-.]?1?[-.]?dev|svd|skyreels|framepack)/i.test(modelId)) {
        return {
          licenseTier: "open-weights-community",
          licenseDetail: `Open-weights community license (${modelId || provider}) — review commercial threshold before ad spend`,
          commercialClearance: "review_required",
          attributionRequired: false,
        };
      }
    }
  }

  return {
    licenseTier: "unknown",
    licenseDetail: "Unverified source/provider license — commercial clearance required before publishing",
    commercialClearance: "blocked",
    attributionRequired: false,
  };
}

function buildPlatformDisclosures(
  hasSyntheticVisual: boolean,
  hasSyntheticAudioOrVoice: boolean,
  aigcBadgeBurnedIn: boolean | null,
): ProvenanceBundle["platformDisclosures"] {
  const anySynthetic = hasSyntheticVisual || hasSyntheticAudioOrVoice;

  const douyin: PlatformDisclosureAdvice = anySynthetic
    ? {
        platform: "douyin",
        required: true,
        labelType: "visible_badge_and_gb45438_metadata",
        zh:
          aigcBadgeBurnedIn === false
            ? "高风险：检测到合成音画或 AI 配音，但片头未烧录显式 AIGC 角标。抖音 2026-07 规范要求同时具备 GB45438 隐式元数据与可见「内容由 AI 生成」标注，否则存在限流或下架风险。"
            : "必做：成片包含合成视觉或 AI 配音，请保持片头 ≥2 秒「内容由 AI 生成」显式角标、GB45438 隐式文件元数据，并在抖音发布页勾选「内容由 AI 生成」。",
        en:
          aigcBadgeBurnedIn === false
            ? "High risk: synthetic visuals or AI voiceover detected without a burned-in visible AIGC badge. Douyin requires GB45438 implicit metadata plus visible AI disclosure to avoid throttling."
            : "Required: keep the ≥2s visible AI-generated badge, preserve GB45438 file metadata, and toggle Douyin's AI-generated content label on upload.",
        checklist: [
          "Burn visible '内容由 AI 生成' badge (≥2s at opening)",
          "Keep GB45438 implicit metadata embedded in MP4 container",
          "Enable Douyin creator-side AI-generated content toggle before publishing",
        ],
      }
    : {
        platform: "douyin",
        required: false,
        labelType: "optional",
        zh: "当前成片全部为实拍/自有原图且不含 AI 合成音画，无需强制勾选抖音 AIGC 标注。",
        en: "No synthetic visuals or AI audio detected; Douyin AI disclosure is optional.",
        checklist: ["Retain original asset SHA-256 provenance archive for ad review"],
      };

  const tiktok: PlatformDisclosureAdvice = anySynthetic
    ? {
        platform: "tiktok",
        required: true,
        labelType: "creator_ai_label_and_c2pa",
        zh: "必做：TikTok 会自动读取 C2PA Content Credentials 并要求创作者对逼真 AI 音画开启「AI-generated content」开关，请在上传时保留元数据并开启 AI 标注。",
        en: "Required: TikTok auto-detects C2PA Content Credentials and requires creators to enable the 'AI-generated content' toggle for realistic synthetic media.",
        checklist: [
          "Enable 'AI-generated content' toggle in TikTok Post settings",
          "Keep clipforge.provenance.v1 C2PA bundle archived for ad/shop appeals",
          "Avoid stripping container metadata during re-encoding",
        ],
      }
    : {
        platform: "tiktok",
        required: false,
        labelType: "optional",
        zh: "未检测到合成音画内容，TikTok AI 标注为可选项。",
        en: "No synthetic media detected; TikTok AI-generated content label is optional.",
        checklist: ["Archive provenance JSON for TikTok Shop originality verification"],
      };

  const youtube: PlatformDisclosureAdvice = anySynthetic
    ? {
        platform: "youtube",
        required: hasSyntheticVisual || hasSyntheticAudioOrVoice,
        labelType: "altered_or_synthetic_disclosure",
        zh: "建议/必做：YouTube Studio 对逼真合成人物、商品场景或合成人声要求勾选「Altered or synthetic content（修改或合成内容）」披露。",
        en: "Required for realistic synthetic scenes or voices: select 'Altered or synthetic content' in YouTube Studio upload details.",
        checklist: [
          "Check 'Altered or synthetic content' in YouTube Studio if visuals/voice appear realistic",
          "Attach provenance bundle to brand compliance folder for Shorts monetization review",
        ],
      }
    : {
        platform: "youtube",
        required: false,
        labelType: "optional",
        zh: "未检测到合成音画，YouTube 合成内容披露为可选项。",
        en: "No synthetic visuals or audio detected; YouTube altered-content disclosure is optional.",
        checklist: ["Keep original footage SHA-256 manifest on file"],
      };

  return { douyin, tiktok, youtube };
}

function computeShotDigest(shot: ShotProvenanceRecord): string {
  return sha256Hex(stableJson(shot));
}

function computeMerkleRoot(shots: ShotProvenanceRecord[]): string {
  if (shots.length === 0) return sha256Hex("clipforge.provenance.v1:empty");
  let level = shots.map((s) => computeShotDigest(s));
  while (level.length > 1) {
    const next: string[] = [];
    for (let i = 0; i < level.length; i += 2) {
      const left = level[i];
      const right = level[i + 1] ?? left;
      next.push(sha256Hex(`${left}:${right}`));
    }
    level = next;
  }
  return level[0];
}

function computeOverallRisk(
  shots: ShotProvenanceRecord[],
  hasSyntheticContent: boolean,
  aigcBadgeBurnedIn: boolean | null,
): { riskLevel: ComplianceRiskLevel; riskReasons: BilingualReason[] } {
  const reasons: BilingualReason[] = [];
  let level: ComplianceRiskLevel = "green";

  const promote = (next: ComplianceRiskLevel) => {
    if (next === "red" || (next === "amber" && level === "green")) {
      level = next;
    }
  };

  if (shots.length === 0) {
    promote("amber");
    reasons.push({
      code: "NO_SHOTS",
      zh: "当前项目暂无镜头血统记录，请先生成分镜或关联素材。",
      en: "No shot provenance entries recorded yet.",
    });
    return { riskLevel: level, riskReasons: reasons };
  }

  const unknownShots = shots.filter((s) => s.licenseTier === "unknown" || s.commercialClearance === "blocked");
  if (unknownShots.length > 0) {
    promote("red");
    reasons.push({
      code: "UNVERIFIED_COMMERCIAL_LICENSE",
      zh: `${unknownShots.length} 个镜头缺少明确商用许可或命中受限协议（镜头：${unknownShots.map((s) => `#${s.shotId}`).join(", ")}），禁止直接投流。`,
      en: `${unknownShots.length} shot(s) lack commercial clearance or carry restricted licenses (${unknownShots.map((s) => `#${s.shotId}`).join(", ")}); do not run paid ads before clearing.`,
    });
  }

  const communityShots = shots.filter((s) => s.licenseTier === "open-weights-community");
  if (communityShots.length > 0) {
    promote("amber");
    reasons.push({
      code: "COMMUNITY_OPEN_WEIGHTS_REVIEW",
      zh: `${communityShots.length} 个镜头使用社区许可开源权重（${communityShots.map((s) => `#${s.shotId}`).join(", ")}），商用投流前请核对社区协议商业营收/主体条款。`,
      en: `${communityShots.length} shot(s) use community-licensed open weights (${communityShots.map((s) => `#${s.shotId}`).join(", ")}); verify commercial revenue/entity terms prior to paid distribution.`,
    });
  }

  const attributionShots = shots.filter((s) => s.attributionRequired);
  if (attributionShots.length > 0) {
    promote("amber");
    reasons.push({
      code: "ATTRIBUTION_REQUIRED",
      zh: `${attributionShots.length} 个素材需要发布署名（镜头：${attributionShots.map((s) => `#${s.shotId}`).join(", ")}）。`,
      en: `${attributionShots.length} asset(s) require attribution credits (${attributionShots.map((s) => `#${s.shotId}`).join(", ")}).`,
    });
  }

  const missingHashes = shots.filter((s) => !s.outputSha256);
  if (missingHashes.length > 0) {
    promote("amber");
    reasons.push({
      code: "MISSING_OUTPUT_HASH",
      zh: `${missingHashes.length} 个镜头缺少本地产物 SHA-256 摘要（可能尚未落盘或仅有外链），建议落盘后再出合规包。`,
      en: `${missingHashes.length} shot(s) lack local output SHA-256 digests; persist local renders before final legal sign-off.`,
    });
  }

  if (hasSyntheticContent && aigcBadgeBurnedIn === false) {
    promote("amber");
    reasons.push({
      code: "MISSING_VISIBLE_AIGC_BADGE",
      zh: "成片包含合成视觉或 AI 配音，但未烧录可见 AIGC 标注角标，抖音等平台存在限流风险。",
      en: "Synthetic visuals or AI voiceover detected without a burned-in visible AIGC badge; platforms like Douyin may throttle reach.",
    });
  }

  if (reasons.length === 0) {
    reasons.push({
      code: "COMMERCIAL_CLEARANCE_OK",
      zh: "全部镜头具备明确商用许可、完整 SHA-256 摘要与合规 AI 披露建议。",
      en: "All shots carry cleared commercial licensing, verified SHA-256 digests, and platform AI disclosure guidance.",
    });
  }

  return { riskLevel: level, riskReasons: reasons };
}

function buildIntegritySeal(
  payload: Omit<ProvenanceBundle, "integrity">,
): ProvenanceIntegritySeal {
  const canonicalPayloadSha256 = sha256Hex(stableJson(payload));
  const shotMerkleRoot = computeMerkleRoot(payload.shots);
  const bundleDigest = sha256Hex(`${PROVENANCE_SCHEMA}:${canonicalPayloadSha256}:${shotMerkleRoot}`);
  return {
    algorithm: "sha256",
    canonicalPayloadSha256,
    shotMerkleRoot,
    bundleDigest,
  };
}

/** Build a deterministic, C2PA-aligned `clipforge.provenance.v1` compliance audit bundle. */
export function buildProvenanceBundle(input: {
  projectId: string;
  projectName: string;
  compositionId?: string | null;
  compositionSha256?: string | null;
  aigcBadgeBurnedIn?: boolean | null;
  generatorVersion?: string;
  generatedAt?: string;
  shots: ShotProvenanceInput[];
}): ProvenanceBundle {
  const version = input.generatorVersion?.trim() || "0.20.1";
  const softwareAgent = `ClipForge/${version}`;

  const shots: ShotProvenanceRecord[] = [...input.shots]
    .sort((a, b) => a.shotId - b.shotId)
    .map((raw) => {
      const classified = classifyShotLicense({
        assetType: raw.assetType,
        provider: raw.provider,
        modelId: raw.modelId,
        license: raw.license,
      });

      const syntheticVisual =
        raw.syntheticVisual !== undefined ? raw.syntheticVisual : raw.assetType === "ai_generated";
      const syntheticVoiceover = raw.syntheticVoiceover === true;
      const syntheticAudio = raw.syntheticAudio === true || syntheticVoiceover;

      const digitalSourceType: C2paDigitalSourceType = syntheticVisual
        ? "trainedAlgorithmicMedia"
        : syntheticAudio
          ? "compositeWithTrainedAlgorithmicMedia"
          : "digitalCapture";

      const modelId = raw.modelId?.trim() || null;
      const modelVersion = inferModelVersion(modelId, raw.modelVersion);
      const provider = raw.provider?.trim() || null;
      const sourceSha256 = normalizeSha(raw.sourceSha256);
      const outputSha256 = normalizeSha(raw.outputSha256);

      const riskReasons: BilingualReason[] = [];
      let shotRisk: ComplianceRiskLevel = "green";
      if (classified.licenseTier === "unknown" || classified.commercialClearance === "blocked") {
        shotRisk = "red";
        riskReasons.push({
          code: "MISSING_COMMERCIAL_LICENSE",
          zh: classified.licenseDetail,
          en: classified.licenseDetail,
        });
      } else if (classified.licenseTier === "open-weights-community" || classified.attributionRequired || !outputSha256) {
        shotRisk = "amber";
        if (classified.licenseTier === "open-weights-community") {
          riskReasons.push({
            code: "COMMUNITY_LICENSE_REVIEW",
            zh: "社区开源权重：投流前需核对模型商用条款",
            en: "Community open weights: verify commercial license terms before paid ads",
          });
        }
        if (classified.attributionRequired) {
          riskReasons.push({
            code: "ATTRIBUTION_REQUIRED",
            zh: `需按许可保留署名（${raw.author || "原作者"}）`,
            en: `Attribution credit required (${raw.author || "original author"})`,
          });
        }
        if (!outputSha256) {
          riskReasons.push({
            code: "MISSING_OUTPUT_HASH",
            zh: "缺少产物 SHA-256 哈希",
            en: "Missing output file SHA-256 digest",
          });
        }
      }

      const assertions: C2paAssertionSummary[] = [
        {
          label: "c2pa.actions",
          action: syntheticVisual ? "c2pa.created" : "c2pa.edited",
          softwareAgent,
          digitalSourceType,
          parameters: {
            ...(provider ? { provider } : {}),
            ...(modelId ? { modelId } : {}),
            ...(modelVersion ? { modelVersion } : {}),
            licenseTier: classified.licenseTier,
            syntheticVisual,
            syntheticAudio,
          },
        },
      ];
      if (outputSha256) {
        assertions.push({
          label: "c2pa.hash.data",
          action: "c2pa.transcoded",
          softwareAgent,
          digitalSourceType,
          parameters: {
            algorithm: "sha256",
            outputSha256,
            ...(sourceSha256 ? { sourceSha256 } : {}),
          },
        });
      }

      return {
        shotId: raw.shotId,
        shotRef: `shot-${String(raw.shotId).padStart(3, "0")}`,
        assetType: raw.assetType,
        modelId,
        modelVersion,
        provider,
        licenseTier: classified.licenseTier,
        licenseDetail: classified.licenseDetail,
        commercialClearance: classified.commercialClearance,
        sourceSha256,
        outputSha256,
        syntheticVisual,
        syntheticAudio,
        syntheticVoiceover,
        digitalSourceType,
        c2paAssertions: assertions,
        sourceUrl: raw.sourceUrl?.trim() || null,
        author: raw.author?.trim() || null,
        attributionRequired: classified.attributionRequired,
        riskLevel: shotRisk,
        riskReasons,
      };
    });

  const licenseTierCounts: Record<LicenseTier, number> = {
    "commercial-api": 0,
    "open-weights-apache2": 0,
    "open-weights-community": 0,
    "local-original": 0,
    unknown: 0,
  };
  for (const s of shots) {
    licenseTierCounts[s.licenseTier]++;
  }

  const syntheticVisualShots = shots.filter((s) => s.syntheticVisual).length;
  const syntheticAudioShots = shots.filter((s) => s.syntheticAudio).length;
  const syntheticVoiceoverShots = shots.filter((s) => s.syntheticVoiceover).length;
  const hasSyntheticContent = syntheticVisualShots > 0 || syntheticAudioShots > 0 || syntheticVoiceoverShots > 0;
  const aigcBadgeBurnedIn = input.aigcBadgeBurnedIn ?? null;

  const summary: ProvenanceBundleSummary = {
    totalShots: shots.length,
    syntheticVisualShots,
    syntheticAudioShots,
    syntheticVoiceoverShots,
    clearedShots: shots.filter((s) => s.commercialClearance === "cleared").length,
    reviewRequiredShots: shots.filter((s) => s.commercialClearance === "review_required").length,
    blockedShots: shots.filter((s) => s.commercialClearance === "blocked").length,
    missingOutputHashShots: shots.filter((s) => !s.outputSha256).length,
    licenseTierCounts,
    hasSyntheticContent,
    aigcBadgeBurnedIn,
  };

  const platformDisclosures = buildPlatformDisclosures(
    syntheticVisualShots > 0,
    syntheticAudioShots > 0 || syntheticVoiceoverShots > 0,
    aigcBadgeBurnedIn,
  );

  const { riskLevel, riskReasons } = computeOverallRisk(shots, hasSyntheticContent, aigcBadgeBurnedIn);

  const unsignedPayload: Omit<ProvenanceBundle, "integrity"> = {
    schema: PROVENANCE_SCHEMA,
    c2paSpecVersion: C2PA_SPEC_VERSION,
    projectId: input.projectId,
    projectName: input.projectName,
    compositionId: input.compositionId ?? null,
    compositionSha256: normalizeSha(input.compositionSha256),
    generatedAt: input.generatedAt ?? new Date().toISOString(),
    generator: {
      name: "ClipForge",
      version,
    },
    summary,
    shots,
    platformDisclosures,
    riskLevel,
    riskReasons,
  };

  return {
    ...unsignedPayload,
    integrity: buildIntegritySeal(unsignedPayload),
  };
}

/**
 * Deterministic offline provenance bundle verifier.
 * Catches:
 *   - Tampered SHA-256 hashes, altered shot records, or broken Merkle/bundle digests
 *   - Downgraded compliance risk grades (`red` tampered to `green`)
 *   - Missing or non-commercial license sources (`licenseTier === "unknown"` or `commercialClearance === "blocked"`)
 *   - Mismatches against live disk SHA-256 digests (`expectedShotHashes` / `expectedCompositionSha256`)
 */
export function verifyProvenanceBundle(
  bundle: ProvenanceBundle,
  options: VerifyProvenanceOptions = {},
): VerifyProvenanceResult {
  const errors: ProvenanceVerifyIssue[] = [];
  const warnings: ProvenanceVerifyIssue[] = [];
  let tampered = false;

  if (!bundle || typeof bundle !== "object" || bundle.schema !== PROVENANCE_SCHEMA) {
    return {
      valid: false,
      tampered: true,
      commercialClearanceOk: false,
      computedPayloadSha256: "",
      computedMerkleRoot: "",
      computedBundleDigest: "",
      expectedRiskLevel: "red",
      errors: [
        {
          code: "INVALID_SCHEMA",
          zh: `血统审计包 schema 无效，期望 ${PROVENANCE_SCHEMA}`,
          en: `Invalid provenance schema; expected ${PROVENANCE_SCHEMA}`,
        },
      ],
      warnings: [],
    };
  }

  const { integrity, ...unsignedPayload } = bundle;
  const computed = buildIntegritySeal(unsignedPayload);

  // 1) Cryptographic integrity & tamper checks
  if (!integrity || integrity.algorithm !== "sha256") {
    tampered = true;
    errors.push({
      code: "MISSING_INTEGRITY_SEAL",
      zh: "血统包缺少 SHA-256 完整性封印",
      en: "Provenance bundle is missing a SHA-256 integrity seal",
    });
  } else {
    if (integrity.shotMerkleRoot !== computed.shotMerkleRoot) {
      tampered = true;
      errors.push({
        code: "MERKLE_ROOT_TAMPERED",
        zh: "检测到逐镜血统 Merkle 根哈希被篡改",
        en: "Shot provenance Merkle root mismatch — shot records were tampered with",
      });
    }
    if (integrity.canonicalPayloadSha256 !== computed.canonicalPayloadSha256) {
      tampered = true;
      errors.push({
        code: "PAYLOAD_HASH_TAMPERED",
        zh: "检测到审计包正文 SHA-256 与记录不符（内容可能被篡改）",
        en: "Canonical payload SHA-256 mismatch — bundle contents were tampered with",
      });
    }
    if (integrity.bundleDigest !== computed.bundleDigest) {
      tampered = true;
      errors.push({
        code: "BUNDLE_DIGEST_TAMPERED",
        zh: "检测到审计包总摘要被篡改",
        en: "Provenance bundle digest mismatch — seal verification failed",
      });
    }
  }

  // 2) Hash format validation & optional live file hash verification
  if (bundle.compositionSha256 !== null && !SHA256_RE.test(bundle.compositionSha256)) {
    tampered = true;
    errors.push({
      code: "INVALID_COMPOSITION_HASH",
      zh: "成片 SHA-256 格式无效（必须为 64 位小写十六进制）",
      en: "Invalid compositionSha256 format (expected 64-char lowercase hex)",
    });
  }
  if (
    options.expectedCompositionSha256 &&
    bundle.compositionSha256 &&
    options.expectedCompositionSha256.toLowerCase() !== bundle.compositionSha256.toLowerCase()
  ) {
    tampered = true;
    errors.push({
      code: "COMPOSITION_HASH_MISMATCH",
      zh: "成片文件实测 SHA-256 与血统包记录不一致（成片可能已被替换或篡改）",
      en: "Live composition SHA-256 does not match provenance bundle record",
    });
  }

  const shots = Array.isArray(bundle.shots) ? bundle.shots : [];
  for (const shot of shots) {
    if (shot.sourceSha256 !== null && !SHA256_RE.test(shot.sourceSha256)) {
      tampered = true;
      errors.push({
        code: "INVALID_SOURCE_HASH",
        shotId: shot.shotId,
        zh: `镜头 #${shot.shotId} 的 sourceSha256 格式无效`,
        en: `Shot #${shot.shotId} has invalid sourceSha256 format`,
      });
    }
    if (shot.outputSha256 !== null && !SHA256_RE.test(shot.outputSha256)) {
      tampered = true;
      errors.push({
        code: "INVALID_OUTPUT_HASH",
        shotId: shot.shotId,
        zh: `镜头 #${shot.shotId} 的 outputSha256 格式无效`,
        en: `Shot #${shot.shotId} has invalid outputSha256 format`,
      });
    }
    const expected = options.expectedShotHashes?.[shot.shotId];
    if (expected?.sourceSha256 && shot.sourceSha256 && expected.sourceSha256.toLowerCase() !== shot.sourceSha256) {
      tampered = true;
      errors.push({
        code: "SOURCE_HASH_MISMATCH",
        shotId: shot.shotId,
        zh: `镜头 #${shot.shotId} 源素材实测哈希与血统包不一致`,
        en: `Shot #${shot.shotId} source SHA-256 mismatch against disk file`,
      });
    }
    if (expected?.outputSha256 && shot.outputSha256 && expected.outputSha256.toLowerCase() !== shot.outputSha256) {
      tampered = true;
      errors.push({
        code: "OUTPUT_HASH_MISMATCH",
        shotId: shot.shotId,
        zh: `镜头 #${shot.shotId} 产物实测哈希与血统包不一致`,
        en: `Shot #${shot.shotId} output SHA-256 mismatch against disk file`,
      });
    }
  }

  // 3) Commercial license clearance check
  const requireCommercialClearance = options.requireCommercialClearance !== false;
  let commercialClearanceOk = true;
  for (const shot of shots) {
    if (shot.licenseTier === "unknown" || shot.commercialClearance === "blocked") {
      commercialClearanceOk = false;
      const issue: ProvenanceVerifyIssue = {
        code: "MISSING_COMMERCIAL_LICENSE",
        shotId: shot.shotId,
        zh: `镜头 #${shot.shotId} 缺失商用许可来源（licenseTier=${shot.licenseTier}）`,
        en: `Shot #${shot.shotId} is missing commercial license clearance (licenseTier=${shot.licenseTier})`,
      };
      if (requireCommercialClearance) {
        errors.push(issue);
      } else {
        warnings.push(issue);
      }
    } else if (shot.licenseTier === "open-weights-community") {
      const issue: ProvenanceVerifyIssue = {
        code: "COMMUNITY_LICENSE_REVIEW_REQUIRED",
        shotId: shot.shotId,
        zh: `镜头 #${shot.shotId} 使用社区开源权重，商用投流前须确认协议条款`,
        en: `Shot #${shot.shotId} uses community-licensed open weights; commercial sign-off required`,
      };
      if (options.strictCommercial) {
        commercialClearanceOk = false;
        errors.push(issue);
      } else {
        warnings.push(issue);
      }
    }
  }

  // 4) Semantic risk-grade consistency check (prevents silent risk downgrade)
  const expectedRisk = computeOverallRisk(
    shots,
    bundle.summary?.hasSyntheticContent ?? shots.some((s) => s.syntheticVisual || s.syntheticAudio),
    bundle.summary?.aigcBadgeBurnedIn ?? null,
  );
  if (bundle.riskLevel !== expectedRisk.riskLevel) {
    tampered = true;
    errors.push({
      code: "RISK_LEVEL_MISMATCH",
      zh: `合规风险分级被异常修改（声明为 ${bundle.riskLevel}，应为 ${expectedRisk.riskLevel}）`,
      en: `Declared riskLevel (${bundle.riskLevel}) does not match computed riskLevel (${expectedRisk.riskLevel})`,
    });
  }

  return {
    valid: errors.length === 0,
    tampered,
    commercialClearanceOk,
    computedPayloadSha256: computed.canonicalPayloadSha256,
    computedMerkleRoot: computed.shotMerkleRoot,
    computedBundleDigest: computed.bundleDigest,
    expectedRiskLevel: expectedRisk.riskLevel,
    errors,
    warnings,
  };
}
