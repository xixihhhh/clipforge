"use client";

import { useEffect, useState } from "react";
import {
  LuCircleCheck,
  LuCircleX,
  LuDownload,
  LuLoaderCircle,
  LuShieldAlert,
  LuShieldCheck,
  LuTriangleAlert,
} from "react-icons/lu";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { useLocale } from "@/lib/i18n";
import type {
  ComplianceRiskLevel,
  LicenseTier,
  ProvenanceBundle,
  VerifyProvenanceResult,
} from "@/lib/provenance-audit";

function riskBadgeStyle(level: ComplianceRiskLevel, isZh: boolean) {
  if (level === "red") {
    return {
      label: isZh ? "红灯 · 禁止投流" : "RED · Blocked",
      className: "border-destructive/50 bg-destructive/15 text-destructive",
    };
  }
  if (level === "amber") {
    return {
      label: isZh ? "黄灯 · 需人工复核" : "AMBER · Review Required",
      className: "border-amber-500/50 bg-amber-500/15 text-amber-500",
    };
  }
  return {
    label: isZh ? "绿灯 · 商用合规" : "GREEN · Commercial Cleared",
    className: "border-emerald-500/50 bg-emerald-500/15 text-emerald-500",
  };
}

function tierBadgeStyle(tier: LicenseTier) {
  switch (tier) {
    case "commercial-api":
      return "border-emerald-500/40 text-emerald-500";
    case "open-weights-apache2":
      return "border-sky-500/40 text-sky-500";
    case "local-original":
      return "border-primary/40 text-primary";
    case "open-weights-community":
      return "border-amber-500/40 text-amber-500";
    default:
      return "border-destructive/50 text-destructive";
  }
}

export function ProvenanceAuditPanel({
  projectId,
  compositionId,
}: {
  projectId: string;
  compositionId?: string;
}) {
  const locale = useLocale();
  const isZh = locale !== "en";

  const [loading, setLoading] = useState(true);
  const [verifying, setVerifying] = useState(false);
  const [error, setError] = useState("");
  const [bundle, setBundle] = useState<ProvenanceBundle | null>(null);
  const [verification, setVerification] = useState<VerifyProvenanceResult | null>(null);
  const [downloadUrl, setDownloadUrl] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const qs = compositionId ? `?compositionId=${encodeURIComponent(compositionId)}` : "";
        const res = await fetch(`/api/project/${encodeURIComponent(projectId)}/provenance${qs}`);
        const data = await res.json();
        if (!res.ok) throw new Error(data.error || (isZh ? "生成血统合规审计包失败" : "Failed to load provenance audit"));
        if (!cancelled) {
          setBundle(data.bundle as ProvenanceBundle);
          setVerification(data.verification as VerifyProvenanceResult);
          setDownloadUrl(typeof data.downloadUrl === "string" ? data.downloadUrl : null);
          setError("");
        }
      } catch (e) {
        if (!cancelled) {
          setError(e instanceof Error ? e.message : isZh ? "加载失败" : "Load failed");
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [compositionId, isZh, projectId]);

  const reverifyBundle = async () => {
    if (!bundle || verifying) return;
    setVerifying(true);
    setError("");
    try {
      const res = await fetch(`/api/project/${encodeURIComponent(projectId)}/provenance`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "verify", bundle }),
      });
      const data = await res.json();
      if (data.verification) {
        setVerification(data.verification as VerifyProvenanceResult);
      } else if (!res.ok) {
        throw new Error(data.error || (isZh ? "完整性核验失败" : "Verification failed"));
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : isZh ? "校验失败" : "Verify failed");
    } finally {
      setVerifying(false);
    }
  };

  const riskBadge = bundle ? riskBadgeStyle(bundle.riskLevel, isZh) : null;

  return (
    <Card className="glass-card mb-6" data-testid="provenance-audit-panel">
      <CardContent className="p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <LuShieldCheck className="size-4 text-primary shrink-0" />
            <h3 className="text-sm font-semibold">
              {isZh
                ? "镜头级 C2PA / 商用血统合规审计包（clipforge.provenance.v1）"
                : "Shot-Level C2PA / Commercial Provenance Audit (clipforge.provenance.v1)"}
            </h3>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {riskBadge && (
              <Badge variant="outline" className={`text-[11px] ${riskBadge.className}`} data-testid="provenance-risk-badge">
                {riskBadge.label}
              </Badge>
            )}
            <Button
              size="sm"
              variant="outline"
              className="h-7 text-xs"
              disabled={loading || verifying || !bundle}
              onClick={() => void reverifyBundle()}
              data-testid="provenance-verify-btn"
            >
              {verifying ? <LuLoaderCircle className="size-3.5 mr-1 animate-spin" /> : null}
              {isZh ? "复验哈希封印" : "Verify Seal"}
            </Button>
            {downloadUrl && (
              <a href={downloadUrl} download={`provenance-${projectId}.c2pa.json`}>
                <Button size="sm" variant="outline" className="h-7 text-xs">
                  <LuDownload className="size-3.5 mr-1" />
                  {isZh ? "导出 C2PA JSON" : "Export JSON"}
                </Button>
              </a>
            )}
          </div>
        </div>

        <p className="text-xs text-muted-foreground leading-relaxed">
          {isZh
            ? "对齐 C2PA Content Credentials 2.1 语义，逐镜记录模型版本、提供方、许可等级、源/产物 SHA-256、合成音画标识与抖音 / TikTok / YouTube AI 披露建议。"
            : "C2PA Content Credentials 2.1-aligned per-shot provenance: model version, provider, commercial license tier, source/output SHA-256 digests, synthetic flags, and Douyin / TikTok / YouTube disclosure guidance."}
        </p>

        {loading && !bundle && (
          <div className="flex items-center gap-2 text-xs text-muted-foreground py-2">
            <LuLoaderCircle className="size-3.5 animate-spin" />
            {isZh ? "正在计算镜头血统与 SHA-256 封印…" : "Computing per-shot provenance & SHA-256 seal…"}
          </div>
        )}

        {error && (
          <p role="alert" className="text-xs text-destructive break-words">
            {error}
          </p>
        )}

        {bundle && (
          <div className="space-y-4">
            {/* Integrity & Summary strip */}
            <div className="flex flex-wrap items-center gap-2 text-[11px]">
              <Badge variant="secondary" className="font-mono">
                {bundle.summary.totalShots} {isZh ? "镜" : "shots"}
              </Badge>
              <Badge variant="secondary">
                {isZh
                  ? `商用放行 ${bundle.summary.clearedShots} · 复核 ${bundle.summary.reviewRequiredShots} · 阻断 ${bundle.summary.blockedShots}`
                  : `Cleared ${bundle.summary.clearedShots} · Review ${bundle.summary.reviewRequiredShots} · Blocked ${bundle.summary.blockedShots}`}
              </Badge>
              {verification && (
                <Badge
                  variant="outline"
                  data-testid="provenance-verify-status"
                  className={
                    verification.valid
                      ? "border-emerald-500/40 text-emerald-500"
                      : verification.tampered
                        ? "border-destructive/50 text-destructive"
                        : "border-amber-500/50 text-amber-500"
                  }
                >
                  {verification.valid ? (
                    <LuCircleCheck className="size-3 mr-1" />
                  ) : verification.tampered ? (
                    <LuShieldAlert className="size-3 mr-1" />
                  ) : (
                    <LuTriangleAlert className="size-3 mr-1" />
                  )}
                  {verification.valid
                    ? isZh
                      ? `SHA-256 封印通过 (${bundle.integrity.bundleDigest.slice(0, 10)})`
                      : `SHA-256 Seal OK (${bundle.integrity.bundleDigest.slice(0, 10)})`
                    : isZh
                      ? `核验拦截 (${verification.errors.length})`
                      : `Check Blocked (${verification.errors.length})`}
                </Badge>
              )}
            </div>

            {/* Overall risk reasons */}
            {bundle.riskReasons.length > 0 && (
              <ul className="space-y-1 text-xs text-muted-foreground">
                {bundle.riskReasons.map((r, i) => (
                  <li key={`${r.code}-${i}`} className="flex items-start gap-1.5 break-words">
                    {bundle.riskLevel === "green" ? (
                      <LuCircleCheck className="size-3.5 text-emerald-500 mt-0.5 shrink-0" />
                    ) : bundle.riskLevel === "amber" ? (
                      <LuTriangleAlert className="size-3.5 text-amber-500 mt-0.5 shrink-0" />
                    ) : (
                      <LuCircleX className="size-3.5 text-destructive mt-0.5 shrink-0" />
                    )}
                    <span>{isZh ? r.zh : r.en}</span>
                  </li>
                ))}
              </ul>
            )}

            {/* Per-shot provenance cards (responsive at 390px and 1440px) */}
            {bundle.shots.length > 0 && (
              <div className="space-y-2">
                <p className="text-[11px] font-medium text-muted-foreground">
                  {isZh ? "逐镜血统与许可明细" : "Per-Shot Provenance & License Ledger"}
                </p>
                <div className="grid grid-cols-1 gap-2">
                  {bundle.shots.map((shot) => (
                    <div
                      key={shot.shotRef}
                      className="rounded-lg border border-border/50 bg-muted/10 p-3 text-xs space-y-1.5"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-1.5">
                        <div className="flex flex-wrap items-center gap-1.5 min-w-0">
                          <span className="font-mono font-semibold">{shot.shotRef}</span>
                          <Badge variant="outline" className={`text-[10px] font-mono ${tierBadgeStyle(shot.licenseTier)}`}>
                            {shot.licenseTier}
                          </Badge>
                          {shot.syntheticVisual && (
                            <Badge variant="secondary" className="text-[10px]">
                              {isZh ? "AI 画面" : "AI Visual"}
                            </Badge>
                          )}
                          {(shot.syntheticAudio || shot.syntheticVoiceover) && (
                            <Badge variant="secondary" className="text-[10px]">
                              {isZh ? "AI 音画/配音" : "AI Audio/Voice"}
                            </Badge>
                          )}
                        </div>
                        <span className="text-[11px] font-mono text-muted-foreground break-all">
                          {shot.provider || "local"}
                          {shot.modelId ? ` · ${shot.modelId}` : ""}
                          {shot.modelVersion ? ` (${shot.modelVersion})` : ""}
                        </span>
                      </div>
                      <p className="text-[11px] text-muted-foreground break-words">{shot.licenseDetail}</p>
                      <div className="flex flex-wrap gap-x-4 gap-y-1 text-[10px] font-mono text-muted-foreground/80">
                        <span className="break-all">
                          src: {shot.sourceSha256 ? shot.sourceSha256.slice(0, 16) : "—"}
                        </span>
                        <span className="break-all">
                          out: {shot.outputSha256 ? shot.outputSha256.slice(0, 16) : "—"}
                        </span>
                        <span>c2pa: {shot.digitalSourceType}</span>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {/* Platform AI disclosure guidance */}
            <div className="space-y-2">
              <p className="text-[11px] font-medium text-muted-foreground">
                {isZh ? "平台 AI 披露建议（Douyin / TikTok / YouTube）" : "Platform AI Disclosure Guidance"}
              </p>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                {(["douyin", "tiktok", "youtube"] as const).map((plat) => {
                  const item = bundle.platformDisclosures[plat];
                  return (
                    <div key={plat} className="rounded-lg border border-border/40 bg-background/50 p-2.5 text-[11px] space-y-1">
                      <div className="flex items-center justify-between gap-1">
                        <span className="font-semibold uppercase">{plat}</span>
                        <Badge
                          variant="outline"
                          className={
                            item.required
                              ? "text-[10px] border-amber-500/40 text-amber-500"
                              : "text-[10px] border-emerald-500/40 text-emerald-500"
                          }
                        >
                          {item.required ? (isZh ? "须披露" : "Required") : isZh ? "可选" : "Optional"}
                        </Badge>
                      </div>
                      <p className="text-muted-foreground leading-relaxed break-words">{isZh ? item.zh : item.en}</p>
                    </div>
                  );
                })}
              </div>
            </div>
          </div>
        )}
      </CardContent>
    </Card>
  );
}
