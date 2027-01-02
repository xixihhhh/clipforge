"use client";

import { useCallback, useEffect, useState } from "react";
import { LuCircleCheck, LuGitBranch, LuLoaderCircle, LuPlay, LuUndo2 } from "react-icons/lu";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { useLocale } from "@/lib/i18n";

type OpKind = "ripple_delete" | "split_at" | "replace_shot" | "attach_dub_track" | "apply_qc_fix";

interface TimelineClipLite {
  id: string;
  shotId?: number;
  name: string;
  timelineStartFrame: number;
  durationFrames: number;
}

interface PatchHistoryItem {
  revision: number;
  patchId: string;
  appliedAt: string;
  actor: string;
  undone: boolean;
  beforeHash: string;
  afterHash: string;
  summary: {
    opsApplied: string[];
    framesDelta: number;
    durationDeltaSec: number;
    clipsBefore: number;
    clipsAfter: number;
  };
}

interface TimelinePatchState {
  revision: number;
  timelineHash: string;
  timeline: {
    totalFrames: number;
    durationSec: number;
    timebase: { rate: number };
    clips: TimelineClipLite[];
    audioClips: Array<{ id: string; name: string; role: string }>;
  };
  history: PatchHistoryItem[];
}

interface LastRunResult {
  dryRun: boolean;
  undo: boolean;
  patchId: string;
  beforeHash: string;
  afterHash: string;
  summary: {
    opsApplied: string[];
    framesDelta: number;
    durationDeltaSec: number;
    clipsBefore: number;
    clipsAfter: number;
  };
  inversePatch: unknown;
}

export function TimelinePatchPanel({
  projectId,
  compositionId,
}: {
  projectId: string;
  compositionId?: string;
}) {
  const locale = useLocale();
  const isZh = locale !== "en";

  const [state, setState] = useState<TimelinePatchState | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [lastResult, setLastResult] = useState<LastRunResult | null>(null);

  const [opKind, setOpKind] = useState<OpKind>("apply_qc_fix");
  const [targetClipId, setTargetClipId] = useState("");
  const [splitAtSec, setSplitAtSec] = useState("1.5");
  const [replacementPath, setReplacementPath] = useState("media/shot-retake.mp4");
  const [dubLang, setDubLang] = useState("en");
  const [dubPath, setDubPath] = useState("media/dub-en.wav");
  const [qcFix, setQcFix] = useState<"trim_tail_freeze" | "normalize_loudness" | "drop_black_frames" | "clamp_safe_zone">(
    "trim_tail_freeze",
  );
  const [trimSec, setTrimSec] = useState("0.4");

  const reloadState = useCallback(async () => {
    try {
      const qs = compositionId ? `?compositionId=${encodeURIComponent(compositionId)}` : "";
      const res = await fetch(`/api/project/${encodeURIComponent(projectId)}/timeline-patch${qs}`);
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || (isZh ? "读取时间线状态失败" : "Failed to load timeline state"));
      setState(data as TimelinePatchState);
      setError("");
      const firstClipId = data?.timeline?.clips?.[0]?.id;
      if (firstClipId) {
        setTargetClipId((prev) => prev || String(firstClipId));
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : isZh ? "加载失败" : "Load failed");
    } finally {
      setLoading(false);
    }
  }, [compositionId, isZh, projectId]);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const qs = compositionId ? `?compositionId=${encodeURIComponent(compositionId)}` : "";
        const res = await fetch(`/api/project/${encodeURIComponent(projectId)}/timeline-patch${qs}`);
        const data = await res.json();
        if (!res.ok) throw new Error(data.error || (isZh ? "读取时间线状态失败" : "Failed to load timeline state"));
        if (!cancelled) {
          setState(data as TimelinePatchState);
          setError("");
          const firstClipId = data?.timeline?.clips?.[0]?.id;
          if (firstClipId) {
            setTargetClipId((prev) => prev || String(firstClipId));
          }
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

  const buildSelectedOp = (): Record<string, unknown> => {
    const clipId = targetClipId || state?.timeline.clips[0]?.id || "shot-1";
    switch (opKind) {
      case "ripple_delete":
        return { op: "ripple_delete", clipId, reason: "Remove weak shot via UI" };
      case "split_at":
        return { op: "split_at", clipId, atSec: Number(splitAtSec) || 1.5, reason: "Split shot for insert" };
      case "replace_shot":
        return {
          op: "replace_shot",
          clipId,
          replacement: { path: replacementPath.trim() || "media/shot-retake.mp4", kind: "video" },
          preserveDuration: true,
          reason: "Swap retaken shot",
        };
      case "attach_dub_track":
        return {
          op: "attach_dub_track",
          language: dubLang.trim() || "en",
          path: dubPath.trim() || "media/dub-en.wav",
          muteSourceAudio: true,
          duckMusicDb: -4,
          reason: "Attach localized dub track",
        };
      case "apply_qc_fix":
        return {
          op: "apply_qc_fix",
          fix: qcFix,
          ...(qcFix === "trim_tail_freeze" ? { clipId, trimSec: Number(trimSec) || 0.4 } : {}),
          ...(qcFix === "normalize_loudness" ? { targetLufs: -14, gainDb: 1.5 } : {}),
          ...(qcFix === "drop_black_frames" ? { startSec: 0, endSec: Number(trimSec) || 0.4 } : {}),
          ...(qcFix === "clamp_safe_zone" ? { platform: "douyin" } : {}),
          reason: `Apply ${qcFix}`,
        };
    }
  };

  const runPatch = async (dryRun: boolean) => {
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      const res = await fetch(`/api/project/${encodeURIComponent(projectId)}/timeline-patch`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          ...(compositionId ? { compositionId } : {}),
          dryRun,
          actor: "human",
          ops: [buildSelectedOp()],
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || (isZh ? "应用时间线补丁失败" : "Failed to apply timeline patch"));
      setLastResult(data as LastRunResult);
      if (!dryRun) {
        await reloadState();
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : isZh ? "操作失败" : "Action failed");
    } finally {
      setBusy(false);
    }
  };

  const undoLatest = async () => {
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      const res = await fetch(`/api/project/${encodeURIComponent(projectId)}/timeline-patch`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ undo: true, actor: "human" }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || (isZh ? "撤销补丁失败" : "Failed to undo patch"));
      setLastResult(data as LastRunResult);
      await reloadState();
    } catch (e) {
      setError(e instanceof Error ? e.message : isZh ? "撤销失败" : "Undo failed");
    } finally {
      setBusy(false);
    }
  };

  const canUndo = Boolean(state?.history.some((h) => !h.undone));

  return (
    <Card className="glass-card mb-6" data-testid="timeline-patch-panel">
      <CardContent className="p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <LuGitBranch className="size-4 text-primary shrink-0" />
            <h3 className="text-sm font-semibold">
              {isZh ? "Agentic 时间线非破坏补丁（CutBridge v0.9.0 互通）" : "Agentic Non-Destructive Timeline Patch (CutBridge v0.9.0)"}
            </h3>
          </div>
          <div className="flex flex-wrap items-center gap-1.5">
            {state && (
              <Badge variant="secondary" className="text-[11px] font-mono">
                rev {state.revision} · {state.timeline.clips.length} {isZh ? "镜" : "clips"} · {state.timeline.durationSec.toFixed(2)}s
              </Badge>
            )}
            <Button
              size="sm"
              variant="outline"
              className="h-7 text-xs"
              disabled={busy || !canUndo}
              onClick={() => void undoLatest()}
              data-testid="timeline-patch-undo-btn"
            >
              <LuUndo2 className="size-3.5 mr-1" />
              {isZh ? "撤销" : "Undo"}
            </Button>
          </div>
        </div>

        <p className="text-xs text-muted-foreground leading-relaxed">
          {isZh
            ? "支持 ripple_delete、split_at、replace_shot、attach_dub_track、apply_qc_fix 五种原子补丁，每次操作自动生成精确可逆的 inversePatch，零破坏原素材。"
            : "Apply five atomic non-destructive timeline ops (ripple_delete, split_at, replace_shot, attach_dub_track, apply_qc_fix) with exact lossless inversePatch undo."}
        </p>

        {loading && !state ? (
          <div className="flex items-center gap-2 text-xs text-muted-foreground py-2">
            <LuLoaderCircle className="size-3.5 animate-spin" />
            {isZh ? "加载时间线状态…" : "Loading timeline state…"}
          </div>
        ) : (
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
            <label className="space-y-1">
              <span className="text-muted-foreground block">{isZh ? "原子操作类型" : "Atomic Operation"}</span>
              <select
                value={opKind}
                onChange={(e) => setOpKind(e.target.value as OpKind)}
                className="w-full rounded-md border border-border/60 bg-background px-2.5 py-1.5 text-xs"
                data-testid="timeline-patch-op-select"
              >
                <option value="apply_qc_fix">apply_qc_fix · {isZh ? "QC 确定性修复" : "Deterministic QC Fix"}</option>
                <option value="ripple_delete">ripple_delete · {isZh ? "波纹删除镜头" : "Ripple Delete"}</option>
                <option value="split_at">split_at · {isZh ? "按秒精准切分" : "Split Clip At Time"}</option>
                <option value="replace_shot">replace_shot · {isZh ? "单镜无损替换" : "Replace Shot Media"}</option>
                <option value="attach_dub_track">attach_dub_track · {isZh ? "挂载多语配音轨" : "Attach Dub Audio Track"}</option>
              </select>
            </label>

            {opKind !== "attach_dub_track" && (
              <label className="space-y-1">
                <span className="text-muted-foreground block">{isZh ? "目标镜头" : "Target Clip"}</span>
                <select
                  value={targetClipId}
                  onChange={(e) => setTargetClipId(e.target.value)}
                  className="w-full rounded-md border border-border/60 bg-background px-2.5 py-1.5 text-xs"
                >
                  {(state?.timeline.clips ?? []).map((clip) => (
                    <option key={clip.id} value={clip.id}>
                      {clip.id} ({clip.name})
                    </option>
                  ))}
                  {(!state || state.timeline.clips.length === 0) && <option value="shot-1">shot-1</option>}
                </select>
              </label>
            )}

            {opKind === "split_at" && (
              <label className="space-y-1">
                <span className="text-muted-foreground block">{isZh ? "切分时间点（秒）" : "Split At (sec)"}</span>
                <Input
                  type="number"
                  step="0.1"
                  value={splitAtSec}
                  onChange={(e) => setSplitAtSec(e.target.value)}
                  className="h-8 text-xs font-mono"
                />
              </label>
            )}

            {opKind === "replace_shot" && (
              <label className="space-y-1">
                <span className="text-muted-foreground block">{isZh ? "替换素材相对路径" : "Replacement Relative Path"}</span>
                <Input
                  value={replacementPath}
                  onChange={(e) => setReplacementPath(e.target.value)}
                  className="h-8 text-xs font-mono"
                />
              </label>
            )}

            {opKind === "attach_dub_track" && (
              <>
                <label className="space-y-1">
                  <span className="text-muted-foreground block">{isZh ? "配音语种" : "Dub Language"}</span>
                  <Input value={dubLang} onChange={(e) => setDubLang(e.target.value)} className="h-8 text-xs font-mono" />
                </label>
                <label className="space-y-1 sm:col-span-2">
                  <span className="text-muted-foreground block">{isZh ? "配音文件相对路径" : "Dub Audio Path"}</span>
                  <Input value={dubPath} onChange={(e) => setDubPath(e.target.value)} className="h-8 text-xs font-mono" />
                </label>
              </>
            )}

            {opKind === "apply_qc_fix" && (
              <>
                <label className="space-y-1">
                  <span className="text-muted-foreground block">{isZh ? "QC 修复策略" : "QC Remediation"}</span>
                  <select
                    value={qcFix}
                    onChange={(e) =>
                      setQcFix(
                        e.target.value as "trim_tail_freeze" | "normalize_loudness" | "drop_black_frames" | "clamp_safe_zone",
                      )
                    }
                    className="w-full rounded-md border border-border/60 bg-background px-2.5 py-1.5 text-xs"
                  >
                    <option value="trim_tail_freeze">trim_tail_freeze ({isZh ? "裁切尾段冻结帧" : "Trim tail freeze"})</option>
                    <option value="normalize_loudness">normalize_loudness (EBU R128 -14 LUFS)</option>
                    <option value="drop_black_frames">drop_black_frames ({isZh ? "剔除黑帧" : "Drop black frames"})</option>
                    <option value="clamp_safe_zone">clamp_safe_zone ({isZh ? "平台安全区防遮挡" : "Clamp safe zone"})</option>
                  </select>
                </label>
                {(qcFix === "trim_tail_freeze" || qcFix === "drop_black_frames") && (
                  <label className="space-y-1">
                    <span className="text-muted-foreground block">{isZh ? "裁切秒数" : "Trim Seconds"}</span>
                    <Input
                      type="number"
                      step="0.1"
                      value={trimSec}
                      onChange={(e) => setTrimSec(e.target.value)}
                      className="h-8 text-xs font-mono"
                    />
                  </label>
                )}
              </>
            )}
          </div>
        )}

        <div className="flex flex-wrap items-center gap-2">
          <Button
            size="sm"
            variant="outline"
            className="h-8 text-xs"
            disabled={busy || !state || state.timeline.clips.length === 0}
            onClick={() => void runPatch(true)}
            data-testid="timeline-patch-dryrun-btn"
          >
            {busy ? <LuLoaderCircle className="size-3.5 mr-1.5 animate-spin" /> : <LuPlay className="size-3.5 mr-1.5" />}
            {isZh ? "预演补丁 (Dry-Run)" : "Preview Patch (Dry-Run)"}
          </Button>
          <Button
            size="sm"
            className="h-8 text-xs brand-gradient text-white"
            disabled={busy || !state || state.timeline.clips.length === 0}
            onClick={() => void runPatch(false)}
            data-testid="timeline-patch-apply-btn"
          >
            {isZh ? "应用补丁并生成撤销包" : "Apply Patch + Inverse"}
          </Button>
        </div>

        {error && (
          <p role="alert" className="text-xs text-destructive break-words">
            {error}
          </p>
        )}

        {lastResult && (
          <div
            className="rounded-lg border border-border/50 bg-muted/15 p-3 space-y-2 text-xs"
            data-testid="timeline-patch-result"
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-1.5 font-medium">
                <LuCircleCheck className="size-3.5 text-emerald-500 shrink-0" />
                <span>
                  {lastResult.undo
                    ? isZh
                      ? "已无损撤销补丁"
                      : "Patch undone losslessly"
                    : lastResult.dryRun
                      ? isZh
                        ? "预演通过（未落盘）"
                        : "Dry-run preview OK (not persisted)"
                      : isZh
                        ? "补丁已应用（可随时撤销）"
                        : "Patch applied (reversible)"}
                </span>
              </div>
              <Badge variant="outline" className="font-mono text-[10px]">
                {lastResult.summary.opsApplied.join(", ")} · {lastResult.summary.framesDelta >= 0 ? "+" : ""}
                {lastResult.summary.framesDelta}f
              </Badge>
            </div>
            <div className="text-[11px] font-mono text-muted-foreground break-all">
              {lastResult.beforeHash.slice(0, 12)} → {lastResult.afterHash.slice(0, 12)}
            </div>
            <details className="text-[11px]">
              <summary className="cursor-pointer text-primary hover:underline">
                {isZh ? "查看自动生成的 inversePatch" : "Inspect generated inversePatch"}
              </summary>
              <pre className="mt-2 rounded-md border border-border/40 bg-background/70 p-2.5 font-mono text-[10px] overflow-x-auto max-h-44">
                {JSON.stringify(lastResult.inversePatch, null, 2)}
              </pre>
            </details>
          </div>
        )}
      </CardContent>
    </Card>
  );
}
