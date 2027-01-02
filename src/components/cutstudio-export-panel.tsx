"use client";

import { useState } from "react";
import {
  LuCheck,
  LuClapperboard,
  LuCopy,
  LuDownload,
  LuExternalLink,
  LuLoaderCircle,
  LuShieldCheck,
} from "react-icons/lu";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { useLocale } from "@/lib/i18n";
import type { CutStudioExportSummary } from "@/lib/cutstudio-export";

interface CutStudioExportResponse {
  ok: boolean;
  schema: "cutstudio.project.v1";
  projectId: string;
  fileName: string;
  portableVerified: boolean;
  downloadUrl: string;
  summary: CutStudioExportSummary;
}

export function CutStudioExportPanel({
  projectId,
  compositionId,
  disabled = false,
}: {
  projectId: string;
  compositionId?: string;
  disabled?: boolean;
}) {
  const locale = useLocale();
  const isZh = locale !== "en";

  const [fps, setFps] = useState("30");
  const [runVideoQc, setRunVideoQc] = useState(false);
  const [includePatches, setIncludePatches] = useState(true);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [result, setResult] = useState<CutStudioExportResponse | null>(null);
  const [copiedCmd, setCopiedCmd] = useState(false);

  const exportBundle = async () => {
    if (loading) return;
    setLoading(true);
    setError("");
    try {
      const res = await fetch(`/api/project/${encodeURIComponent(projectId)}/export-cutstudio`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          ...(compositionId ? { compositionId } : {}),
          fps: Number(fps) || 30,
          runVideoQc,
          includePatches,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || (isZh ? "CutStudio 工程包导出失败" : "CutStudio bundle export failed"));
      }
      setResult(data as CutStudioExportResponse);
    } catch (e) {
      setError(e instanceof Error ? e.message : isZh ? "导出失败" : "Export failed");
    } finally {
      setLoading(false);
    }
  };

  const runCommand = result ? `cutstudio run ./${result.fileName}` : "";

  const copyCommand = async () => {
    if (!runCommand) return;
    try {
      await navigator.clipboard.writeText(runCommand);
      setCopiedCmd(true);
      setTimeout(() => setCopiedCmd(false), 1800);
    } catch {
      /* ignore */
    }
  };

  return (
    <Card className="glass-card mb-6" id="cutstudio-export-panel" data-testid="cutstudio-export-panel">
      <CardContent className="p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2 min-w-0">
            <LuClapperboard className="size-4 text-primary shrink-0" />
            <h3 className="text-sm font-semibold truncate">
              {isZh
                ? "CutStudio 制片工程包直出（cutstudio.project.v1.json）"
                : "CutStudio Production Bundle (cutstudio.project.v1.json)"}
            </h3>
          </div>
          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <a
              href="https://xixihhhh.github.io/cutstudio/"
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-1 rounded-md border border-border/60 bg-background/60 px-2.5 h-8 text-xs text-muted-foreground hover:text-foreground hover:border-primary/50 transition-colors"
              data-testid="open-cutstudio-web-link"
            >
              <LuExternalLink className="size-3.5" />
              {isZh ? "CutStudio 总台" : "CutStudio Web"}
            </a>
            <Button
              size="sm"
              className="text-xs h-8 brand-gradient text-white shrink-0"
              disabled={loading}
              onClick={() => void exportBundle()}
              data-testid="export-cutstudio-btn"
            >
              {loading ? (
                <>
                  <LuLoaderCircle className="size-3.5 mr-1.5 animate-spin" />
                  {isZh ? "打包中…" : "Bundling…"}
                </>
              ) : isZh ? (
                "生成 CutStudio 工程包"
              ) : (
                "Export CutStudio Bundle"
              )}
            </Button>
          </div>
        </div>

        <p className="text-xs text-muted-foreground leading-relaxed">
          {isZh
            ? "将分镜片段、Video QC 硬质检、C2PA 2.1 血统清单与时间线补丁统一打包为标准 cutstudio.project.v1.json（零本机绝对路径），一键导入 CutStudio 继续多轨导演剪辑与 NLE 交付。"
            : "Package storyboard clips, Video QC findings, C2PA 2.1 provenance, and Timeline Patches into a zero-host-path cutstudio.project.v1.json for CutStudio multi-track director editing and NLE delivery."}
        </p>

        <div className="flex flex-wrap items-center gap-4 text-xs">
          <label className="flex items-center gap-2">
            <span className="text-muted-foreground">{isZh ? "帧率" : "FPS"}</span>
            <select
              value={fps}
              onChange={(e) => setFps(e.target.value)}
              className="rounded-md border border-border/60 bg-background px-2 py-1 text-xs"
              data-testid="cutstudio-fps-select"
            >
              <option value="30">30 fps</option>
              <option value="29.97">29.97 fps (NTSC)</option>
              <option value="25">25 fps (PAL)</option>
              <option value="24">24 fps</option>
              <option value="23.976">23.976 fps</option>
            </select>
          </label>
          <label className="flex items-center gap-1.5 text-muted-foreground cursor-pointer select-none">
            <input
              type="checkbox"
              className="accent-primary"
              checked={includePatches}
              onChange={(e) => setIncludePatches(e.target.checked)}
            />
            {isZh ? "合并时间线补丁（Timeline Patch）" : "Include Timeline Patches"}
          </label>
          <label className="flex items-center gap-1.5 text-muted-foreground cursor-pointer select-none">
            <input
              type="checkbox"
              className="accent-primary"
              disabled={disabled}
              checked={runVideoQc && !disabled}
              onChange={(e) => setRunVideoQc(e.target.checked)}
            />
            {isZh ? "附带实时 Video QC 质检" : "Run live Video QC"}
          </label>
        </div>

        {error && (
          <p role="alert" className="text-xs text-destructive">
            {error}
          </p>
        )}

        {result && (
          <div
            className="space-y-3 rounded-lg border border-border/50 bg-muted/15 p-3.5"
            data-testid="cutstudio-export-result"
          >
            <div className="flex flex-wrap items-center gap-2 text-[11px]">
              <Badge variant="secondary" className="font-mono">
                {result.schema}
              </Badge>
              <Badge variant="secondary" className="font-mono">
                {result.summary.clipsCount} {isZh ? "镜" : "clips"} · {result.summary.totalFrames}f
              </Badge>
              <Badge variant="secondary" className="font-mono">
                C2PA 2.1 · {result.summary.provenanceCount}
              </Badge>
              {result.summary.qcFindingsCount > 0 && (
                <Badge variant="secondary">
                  QC · {result.summary.qcFindingsCount}
                </Badge>
              )}
              {result.summary.appliedPatchCount > 0 && (
                <Badge variant="secondary">
                  Patch · {result.summary.appliedPatchCount}
                </Badge>
              )}
              {result.portableVerified && (
                <Badge variant="outline" className="text-emerald-500 border-emerald-500/40">
                  <LuShieldCheck className="size-3 mr-1" />
                  {isZh ? "零本机路径已核验" : "Zero host paths verified"}
                </Badge>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <a href={result.downloadUrl} download={result.fileName} data-testid="cutstudio-download-link">
                <Button size="sm" variant="outline" className="h-8 text-xs">
                  <LuDownload className="size-3.5 mr-1.5" />
                  {isZh ? `下载 ${result.fileName}` : `Download ${result.fileName}`}
                </Button>
              </a>
            </div>

            <div className="flex items-center justify-between gap-2 rounded-md border border-border/40 bg-background/60 px-2.5 py-1.5 text-[11px]">
              <code className="font-mono text-muted-foreground break-all">{runCommand}</code>
              <button
                type="button"
                onClick={() => void copyCommand()}
                className="shrink-0 inline-flex items-center gap-1 text-primary hover:underline"
              >
                {copiedCmd ? <LuCheck className="size-3" /> : <LuCopy className="size-3" />}
                {copiedCmd ? (isZh ? "已复制" : "Copied") : isZh ? "复制命令" : "Copy"}
              </button>
            </div>
          </div>
        )}
      </CardContent>
    </Card>
  );
}
