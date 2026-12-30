"use client";

import { useState } from "react";
import {
  LuCircleCheck,
  LuCircleX,
  LuDownload,
  LuLoaderCircle,
  LuShieldCheck,
  LuTriangleAlert,
  LuWrench,
} from "react-icons/lu";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { useLocale } from "@/lib/i18n";
import type { VideoQcPlatform, VideoQcScorecard } from "@/lib/video-qc";

const PLATFORMS: Array<{ id: VideoQcPlatform; zh: string; en: string }> = [
  { id: "douyin", zh: "抖音", en: "Douyin" },
  { id: "xiaohongshu", zh: "小红书", en: "Xiaohongshu" },
  { id: "shorts", zh: "YouTube Shorts", en: "YouTube Shorts" },
  { id: "reels", zh: "Instagram Reels", en: "Instagram Reels" },
  { id: "tiktok", zh: "TikTok", en: "TikTok" },
];

export function VideoQcPanel({
  projectId,
  compositionId,
  disabled,
}: {
  projectId: string;
  compositionId?: string;
  disabled?: boolean;
}) {
  const locale = useLocale();
  const isZh = locale !== "en";

  const [platform, setPlatform] = useState<VideoQcPlatform>("douyin");
  const [checkAllPlatforms, setCheckAllPlatforms] = useState(true);
  const [running, setRunning] = useState(false);
  const [fixingAction, setFixingAction] = useState<string | null>(null);
  const [error, setError] = useState("");
  const [scorecard, setScorecard] = useState<VideoQcScorecard | null>(null);
  const [fixedResult, setFixedResult] = useState<{ url: string; fileName: string; action: string } | null>(null);

  const runGate = async () => {
    if (running || disabled) return;
    setRunning(true);
    setError("");
    setFixedResult(null);
    try {
      const res = await fetch(`/api/project/${encodeURIComponent(projectId)}/video-qc`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          ...(compositionId ? { compositionId } : {}),
          platform,
          ...(checkAllPlatforms ? { checkPlatforms: "all" } : {}),
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || (isZh ? "质检失败" : "QC failed"));
      setScorecard(data.scorecard as VideoQcScorecard);
    } catch (e) {
      setError(e instanceof Error ? e.message : isZh ? "质检运行失败" : "Video QC failed");
    } finally {
      setRunning(false);
    }
  };

  const applyFix = async (action: "trim_tail_freeze" | "normalize_loudness", trimEndSec?: number) => {
    if (fixingAction || disabled) return;
    setFixingAction(action);
    setError("");
    try {
      const res = await fetch(`/api/project/${encodeURIComponent(projectId)}/video-qc`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          ...(compositionId ? { compositionId } : {}),
          platform,
          ...(checkAllPlatforms ? { checkPlatforms: "all" } : {}),
          applyFix: action,
          ...(typeof trimEndSec === "number" ? { trimEndSec } : {}),
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || (isZh ? "一键修复失败" : "Auto-fix failed"));
      setScorecard(data.scorecard as VideoQcScorecard);
      if (data.fixedUrl) {
        setFixedResult({ url: data.fixedUrl, fileName: data.fixedFileName || "fixed.mp4", action });
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : isZh ? "修复执行失败" : "Fix failed");
    } finally {
      setFixingAction(null);
    }
  };

  return (
    <Card className="glass-card mb-6" data-testid="video-qc-panel">
      <CardContent className="p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2 min-w-0">
            <LuShieldCheck className="size-4 text-primary shrink-0" />
            <h3 className="text-sm font-semibold">
              {isZh ? "确定性出片硬质检网关（零付费 API）" : "Deterministic Video QC Gate ($0 Local FFmpeg)"}
            </h3>
          </div>
          <Button
            size="sm"
            variant="outline"
            className="text-xs h-8 shrink-0"
            disabled={running || Boolean(fixingAction) || disabled}
            onClick={() => void runGate()}
            data-testid="run-video-qc-btn"
          >
            {running ? (
              <>
                <LuLoaderCircle className="size-3.5 mr-1.5 animate-spin" />
                {isZh ? "检测中…" : "Scanning…"}
              </>
            ) : isZh ? (
              "运行硬质检"
            ) : (
              "Run Video QC"
            )}
          </Button>
        </div>

        <p className="text-xs text-muted-foreground leading-relaxed">
          {isZh
            ? "纯本地 FFmpeg 确定性检测黑帧、AI 尾段冻结帧、死寂静音与爆音削波、帧率/音轨完整性，以及抖音/小红书/Shorts/Reels 界面安全区与字幕遮挡。"
            : "Pure local FFmpeg scan for black frames, AI tail freezes, dead silence, audio clipping, stream integrity, and Douyin/Xiaohongshu/Shorts/Reels HUD safe-zone collisions."}
        </p>

        <div className="flex flex-wrap items-center gap-3 text-xs">
          <label className="flex items-center gap-2">
            <span className="text-muted-foreground">{isZh ? "主检平台" : "Primary platform"}</span>
            <select
              value={platform}
              onChange={(e) => setPlatform(e.target.value as VideoQcPlatform)}
              className="rounded-md border border-border/60 bg-background px-2.5 py-1.5 text-xs"
            >
              {PLATFORMS.map((p) => (
                <option key={p.id} value={p.id}>
                  {isZh ? p.zh : p.en}
                </option>
              ))}
            </select>
          </label>
          <label className="flex items-center gap-1.5 text-muted-foreground cursor-pointer select-none">
            <input
              type="checkbox"
              className="accent-primary"
              checked={checkAllPlatforms}
              onChange={(e) => setCheckAllPlatforms(e.target.checked)}
            />
            {isZh ? "同时核查四大平台安全区（抖音/小红书/Shorts/Reels）" : "Audit all 4 platform safe zones"}
          </label>
        </div>

        {error && (
          <p role="alert" className="text-xs text-destructive">
            {error}
          </p>
        )}

        {scorecard && (
          <div className="space-y-3 pt-1" data-testid="video-qc-scorecard">
            {/* Verdict banner */}
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border/50 bg-muted/15 px-3.5 py-2.5">
              <div className="flex items-center gap-2 min-w-0">
                {scorecard.verdict === "PASS" ? (
                  <LuCircleCheck className="size-4 text-emerald-500 shrink-0" />
                ) : scorecard.verdict === "WARN" ? (
                  <LuTriangleAlert className="size-4 text-amber-500 shrink-0" />
                ) : (
                  <LuCircleX className="size-4 text-destructive shrink-0" />
                )}
                <span className="text-xs font-medium break-words">
                  {isZh ? scorecard.summary.zh : scorecard.summary.en}
                </span>
              </div>
              <Badge
                variant="secondary"
                className={`text-xs font-mono shrink-0 ${
                  scorecard.verdict === "PASS"
                    ? "bg-emerald-500/15 text-emerald-500"
                    : scorecard.verdict === "WARN"
                      ? "bg-amber-500/15 text-amber-500"
                      : "bg-destructive/15 text-destructive"
                }`}
              >
                {scorecard.verdict} · {scorecard.score}/100
              </Badge>
            </div>

            {/* Telemetry strip */}
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-[11px]">
              <div className="rounded-md border border-border/40 bg-muted/10 px-2.5 py-1.5">
                <div className="text-muted-foreground">{isZh ? "分辨率 / 帧率" : "Video"}</div>
                <div className="font-mono font-medium">
                  {scorecard.probe.width}×{scorecard.probe.height} · {scorecard.probe.fps}fps
                </div>
              </div>
              <div className="rounded-md border border-border/40 bg-muted/10 px-2.5 py-1.5">
                <div className="text-muted-foreground">{isZh ? "时长" : "Duration"}</div>
                <div className="font-mono font-medium">{scorecard.probe.durationSec.toFixed(2)}s</div>
              </div>
              <div className="rounded-md border border-border/40 bg-muted/10 px-2.5 py-1.5">
                <div className="text-muted-foreground">{isZh ? "综合响度" : "Loudness"}</div>
                <div className="font-mono font-medium">
                  {scorecard.signals.loudnessLufs !== null ? `${scorecard.signals.loudnessLufs.toFixed(1)} LUFS` : "—"}
                </div>
              </div>
              <div className="rounded-md border border-border/40 bg-muted/10 px-2.5 py-1.5">
                <div className="text-muted-foreground">{isZh ? "真峰值" : "True Peak"}</div>
                <div className="font-mono font-medium">
                  {scorecard.signals.truePeakDbfs !== null ? `${scorecard.signals.truePeakDbfs.toFixed(1)} dBFS` : "—"}
                </div>
              </div>
            </div>

            {/* Safe-zone platform badges */}
            {scorecard.safeZones.length > 0 && (
              <div className="flex flex-wrap gap-1.5">
                {scorecard.safeZones.map((sz) => (
                  <span
                    key={sz.platform}
                    className={`inline-flex items-center gap-1 rounded-md border px-2 py-0.5 text-[11px] ${
                      sz.status === "PASS"
                        ? "border-emerald-500/30 bg-emerald-500/10 text-emerald-500"
                        : sz.status === "WARN"
                          ? "border-amber-500/30 bg-amber-500/10 text-amber-500"
                          : "border-destructive/30 bg-destructive/10 text-destructive"
                    }`}
                  >
                    {sz.platformName}: {sz.status} ({isZh ? `底区 ${sz.bottomOcclusionPct}%` : `bottom ${sz.bottomOcclusionPct}%`})
                  </span>
                ))}
              </div>
            )}

            {/* Timestamped issues */}
            {scorecard.issues.length > 0 && (
              <div className="space-y-1.5">
                <p className="text-[11px] font-medium text-muted-foreground">
                  {isZh ? `检出缺陷（${scorecard.issues.length}）` : `Detected issues (${scorecard.issues.length})`}
                </p>
                <ul className="space-y-1.5">
                  {scorecard.issues.map((issue) => (
                    <li
                      key={issue.id}
                      className="rounded-md border border-border/40 bg-background/40 px-3 py-2 text-xs space-y-1"
                    >
                      <div className="flex flex-wrap items-center gap-1.5">
                        <Badge variant="outline" className="text-[10px] font-mono uppercase">
                          {issue.severity}
                        </Badge>
                        <span className="font-mono text-[11px] text-muted-foreground">{issue.code}</span>
                        {issue.startSec !== undefined && (
                          <span className="font-mono text-[11px] text-primary">
                            @{issue.startSec.toFixed(2)}s
                            {issue.endSec !== undefined ? `–${issue.endSec.toFixed(2)}s` : ""}
                          </span>
                        )}
                      </div>
                      <p className="text-foreground/90 break-words">
                        {isZh ? issue.message.zh : issue.message.en}
                      </p>
                    </li>
                  ))}
                </ul>
              </div>
            )}

            {/* Deterministic $0 remediations */}
            {scorecard.remediations.length > 0 && (
              <div className="space-y-2">
                <p className="text-[11px] font-medium text-muted-foreground">
                  {isZh ? "确定性零费用修复建议" : "Deterministic $0 Remediations"}
                </p>
                {scorecard.remediations.map((rem) => (
                  <div
                    key={rem.id}
                    className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-primary/25 bg-primary/5 px-3 py-2"
                  >
                    <div className="min-w-0 flex-1">
                      <p className="text-xs font-medium flex items-center gap-1.5">
                        <LuWrench className="size-3 text-primary shrink-0" />
                        <span>{isZh ? rem.title.zh : rem.title.en}</span>
                      </p>
                      <p className="text-[11px] text-muted-foreground mt-0.5 break-words">
                        {isZh ? rem.description.zh : rem.description.en}
                      </p>
                    </div>
                    {rem.autoFixable && (rem.action === "trim_tail_freeze" || rem.action === "normalize_loudness") && (
                      <Button
                        size="sm"
                        variant="outline"
                        className="text-xs h-7 shrink-0"
                        disabled={Boolean(fixingAction)}
                        onClick={() =>
                          void applyFix(
                            rem.action as "trim_tail_freeze" | "normalize_loudness",
                            typeof rem.fixParams?.trimEndSec === "number" ? rem.fixParams.trimEndSec : undefined,
                          )
                        }
                      >
                        {fixingAction === rem.action ? (
                          <LuLoaderCircle className="size-3 mr-1 animate-spin" />
                        ) : null}
                        {isZh ? "一键本地修复" : "Apply $0 Fix"}
                      </Button>
                    )}
                  </div>
                ))}
              </div>
            )}

            {fixedResult && (
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-emerald-500/30 bg-emerald-500/10 px-3 py-2 text-xs">
                <span className="text-emerald-500 font-medium">
                  {isZh
                    ? `已完成本地修复并复检（${fixedResult.fileName}）`
                    : `Local fix rendered and re-verified (${fixedResult.fileName})`}
                </span>
                <a href={`${fixedResult.url}?download=1`} download={fixedResult.fileName}>
                  <Button size="sm" variant="outline" className="h-7 text-xs">
                    <LuDownload className="size-3 mr-1" />
                    {isZh ? "下载修复版 MP4" : "Download Fixed MP4"}
                  </Button>
                </a>
              </div>
            )}
          </div>
        )}
      </CardContent>
    </Card>
  );
}
