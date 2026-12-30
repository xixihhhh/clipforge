"use client";

import { useState } from "react";
import { LuCheck, LuCopy, LuDownload, LuFolderOutput, LuLoaderCircle } from "react-icons/lu";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { useLocale } from "@/lib/i18n";
import type { NleExportFormatRequest } from "@/lib/nle-export";

interface NleExportResponse {
  success: boolean;
  packageId?: string;
  portable: boolean;
  mediaIncluded?: boolean;
  formats: string[];
  downloadZipUrl?: string;
  verifyCommand?: string;
  files?: Record<string, string>;
  summary?: {
    projectName: string;
    fps: number;
    timebase: number;
    ntsc: boolean;
    width: number;
    height: number;
    totalFrames: number;
    durationSec: number;
    clipsCount: number;
    audioClipsCount: number;
    captionsCount: number;
  };
}

export function NleExportPanel({
  projectId,
  compositionId,
}: {
  projectId: string;
  compositionId?: string;
}) {
  const locale = useLocale();
  const isZh = locale !== "en";

  const [format, setFormat] = useState<NleExportFormatRequest>("all");
  const [fps, setFps] = useState("30");
  const [portable, setPortable] = useState(true);
  const [includeMedia, setIncludeMedia] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [result, setResult] = useState<NleExportResponse | null>(null);
  const [copiedCmd, setCopiedCmd] = useState(false);

  const exportPackage = async () => {
    if (loading) return;
    setLoading(true);
    setError("");
    try {
      const res = await fetch(`/api/project/${encodeURIComponent(projectId)}/export-nle`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          ...(compositionId ? { compositionId } : {}),
          format,
          fps: Number(fps) || 30,
          portable,
          includeMedia: portable && includeMedia,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || (isZh ? "NLE 工程导出失败" : "NLE export failed"));
      setResult(data as NleExportResponse);
    } catch (e) {
      setError(e instanceof Error ? e.message : isZh ? "导出失败" : "Export failed");
    } finally {
      setLoading(false);
    }
  };

  const copyVerifyCmd = async () => {
    if (!result?.verifyCommand) return;
    try {
      await navigator.clipboard.writeText(result.verifyCommand);
      setCopiedCmd(true);
      setTimeout(() => setCopiedCmd(false), 1800);
    } catch {
      /* ignore */
    }
  };

  return (
    <Card className="glass-card mb-6" data-testid="nle-export-panel">
      <CardContent className="p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2 min-w-0">
            <LuFolderOutput className="size-4 text-primary shrink-0" />
            <h3 className="text-sm font-semibold">
              {isZh
                ? "标准 NLE 工程直出（OTIO / FCPXML 1.10 / Premiere XML）"
                : "Standard NLE Export (OTIO / FCPXML 1.10 / Premiere XML)"}
            </h3>
          </div>
          <Button
            size="sm"
            variant="outline"
            className="text-xs h-8 shrink-0"
            disabled={loading}
            onClick={() => void exportPackage()}
            data-testid="export-nle-btn"
          >
            {loading ? (
              <>
                <LuLoaderCircle className="size-3.5 mr-1.5 animate-spin" />
                {isZh ? "生成中…" : "Building…"}
              </>
            ) : isZh ? (
              "生成 NLE 工程包"
            ) : (
              "Export NLE Package"
            )}
          </Button>
        </div>

        <p className="text-xs text-muted-foreground leading-relaxed">
          {isZh
            ? "零帧漂移直出 OpenTimelineIO 0.18 (.otio)、Final Cut Pro XML 1.10 (.fcpxml) 与 Premiere Pro xmeml v4 (.xml)，支持便携相对路径回链包与离线 relink-verify 校验。"
            : "Frame-exact export to OpenTimelineIO 0.18 (.otio), Final Cut Pro XML 1.10 (.fcpxml), and Premiere xmeml v4 (.xml), with zero host paths and offline relink-verify support."}
        </p>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
          <label className="space-y-1">
            <span className="text-muted-foreground block">{isZh ? "导出格式" : "Format"}</span>
            <select
              value={format}
              onChange={(e) => setFormat(e.target.value as NleExportFormatRequest)}
              className="w-full rounded-md border border-border/60 bg-background px-2.5 py-1.5 text-xs"
            >
              <option value="all">{isZh ? "全套工程（.otio + .fcpxml + .xml）" : "All formats (.otio + .fcpxml + .xml)"}</option>
              <option value="otio">OpenTimelineIO 0.18 (.otio)</option>
              <option value="fcpxml">Final Cut Pro XML 1.10 (.fcpxml)</option>
              <option value="xmeml">Premiere / FCP7 xmeml v4 (.xml)</option>
            </select>
          </label>
          <label className="space-y-1">
            <span className="text-muted-foreground block">{isZh ? "时间线帧率（零漂移有理数时基）" : "Timeline FPS (exact rational timebase)"}</span>
            <select
              value={fps}
              onChange={(e) => setFps(e.target.value)}
              className="w-full rounded-md border border-border/60 bg-background px-2.5 py-1.5 text-xs"
            >
              <option value="30">30 fps (NDF)</option>
              <option value="29.97">29.97 fps (NTSC 30000/1001)</option>
              <option value="25">25 fps (PAL)</option>
              <option value="24">24 fps (Cinema)</option>
              <option value="23.976">23.976 fps (NTSC 24000/1001)</option>
              <option value="60">60 fps</option>
            </select>
          </label>
        </div>

        <div className="flex flex-wrap items-center gap-4 text-xs text-muted-foreground">
          <label className="flex items-center gap-1.5 cursor-pointer select-none">
            <input
              type="checkbox"
              className="accent-primary"
              checked={portable}
              onChange={(e) => {
                setPortable(e.target.checked);
                if (!e.target.checked) setIncludeMedia(false);
              }}
            />
            {isZh ? "便携相对路径回链包（含 relink-verify.mjs，零本机路径）" : "Portable relative-path relink bundle (includes relink-verify.mjs)"}
          </label>
          {portable && (
            <label className="flex items-center gap-1.5 cursor-pointer select-none">
              <input
                type="checkbox"
                className="accent-primary"
                checked={includeMedia}
                onChange={(e) => setIncludeMedia(e.target.checked)}
              />
              {isZh ? "附带本地素材（≤128 MiB）" : "Bundle local media (≤128 MiB)"}
            </label>
          )}
        </div>

        {error && (
          <p role="alert" className="text-xs text-destructive">
            {error}
          </p>
        )}

        {result && (
          <div className="space-y-3 rounded-lg border border-border/50 bg-muted/15 p-3.5" data-testid="nle-export-result">
            {result.summary && (
              <div className="flex flex-wrap items-center gap-2 text-[11px]">
                <Badge variant="secondary" className="font-mono">
                  {result.summary.totalFrames} frames
                </Badge>
                <Badge variant="secondary" className="font-mono">
                  {result.summary.fps.toFixed(result.summary.ntsc ? 3 : 0)} fps
                </Badge>
                <Badge variant="secondary" className="font-mono">
                  {result.summary.width}×{result.summary.height}
                </Badge>
                <Badge variant="secondary">
                  {isZh
                    ? `${result.summary.clipsCount} 镜 · ${result.summary.captionsCount} 句字幕`
                    : `${result.summary.clipsCount} clips · ${result.summary.captionsCount} captions`}
                </Badge>
                {result.portable && (
                  <Badge variant="outline" className="text-emerald-500 border-emerald-500/40">
                    {isZh ? "零本机路径已核验" : "Zero host paths verified"}
                  </Badge>
                )}
              </div>
            )}

            <div className="flex flex-wrap items-center gap-2">
              {result.downloadZipUrl && (
                <a href={result.downloadZipUrl} download>
                  <Button size="sm" className="h-8 text-xs brand-gradient text-white">
                    <LuDownload className="size-3.5 mr-1.5" />
                    {isZh ? "下载便携回链包 (.zip)" : "Download Portable ZIP"}
                  </Button>
                </a>
              )}
              {result.files &&
                Object.entries(result.files).map(([name, url]) => (
                  <a
                    key={name}
                    href={`${url}?download=1`}
                    download={name}
                    className="inline-flex items-center gap-1 rounded-md border border-border/50 bg-background/60 px-2.5 py-1 text-[11px] font-mono hover:border-primary/50 transition-colors"
                  >
                    <LuDownload className="size-3 text-primary" />
                    {name}
                  </a>
                ))}
            </div>

            {result.verifyCommand && (
              <div className="flex items-center justify-between gap-2 rounded-md border border-border/40 bg-background/60 px-2.5 py-1.5 text-[11px]">
                <code className="font-mono text-muted-foreground break-all">{result.verifyCommand}</code>
                <button
                  type="button"
                  onClick={() => void copyVerifyCmd()}
                  className="shrink-0 inline-flex items-center gap-1 text-primary hover:underline"
                >
                  {copiedCmd ? <LuCheck className="size-3" /> : <LuCopy className="size-3" />}
                  {copiedCmd ? (isZh ? "已复制" : "Copied") : isZh ? "复制校验命令" : "Copy"}
                </button>
              </div>
            )}
          </div>
        )}
      </CardContent>
    </Card>
  );
}
