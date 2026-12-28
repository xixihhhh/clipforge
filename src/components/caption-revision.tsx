"use client";

import { useEffect, useState } from "react";
import { LuCaptions, LuChevronDown, LuDownload, LuTriangleAlert, LuUndo2 } from "react-icons/lu";
import { useLocale } from "@/lib/i18n";
import { captionPriceConflict, type CaptionSlot, slotText } from "@/lib/subtitle-export";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import type { ShotAudio } from "@/lib/video-composer/revision-audio";

type AudioReview = "unconfirmed" | "confirmed" | "needs_redub";
type Risk = {
  level: "high" | "unknown" | "none";
  reviewKey: string;
  reviewStatus: AudioReview | "not_required";
  affectedShots: ShotAudio[];
};

interface Source {
  original: CaptionSlot[];
  slots: CaptionSlot[];
  sourceKey: string;
  revisionId?: string;
}
interface Delivery extends Source {
  revisionId: string;
  downloadUrl: string;
  files: Record<string, string>;
  revisionDiff: { affectedShotIds: number[]; changes: { shotId: number; oldText: string; newText: string }[];
    spokenAudioRisk: Risk; mediaIncluded: boolean };
}

export function CaptionRevision({ projectId, compositionId, onListen }: {
  projectId: string; compositionId: string; onListen: (seconds: number) => void;
}) {
  const locale = useLocale();
  const zh = locale === "zh";
  const [source, setSource] = useState<Source>();
  const [delivery, setDelivery] = useState<Delivery>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [preview, setPreview] = useState<{ request: string; risk: Risk }>();
  const [audioReview, setAudioReview] = useState<AudioReview>("unconfirmed");
  const [includeMedia, setIncludeMedia] = useState(false);
  const url = "/api/project/" + projectId + "/subtitle";
  const edits = source?.slots.flatMap((slot, i) => {
    const previous = source.original[i];
    return previous.text === slot.text && previous.price === slot.price ? [] :
      [{ shotId: slot.shotId, text: slot.text, price: slot.price }];
  }) ?? [];
  const fallback = source?.slots.some(s => s.source === "composition");
  const conflicts = source?.slots.map((s, i) => captionPriceConflict(s.text, s.price, source.original[i].price));
  const request = source && edits.length && !conflicts?.some(Boolean) ? JSON.stringify({
    compositionId, sourceKey: source.sourceKey, baseRevisionId: source.revisionId, edits, portable: true, dryRun: true,
  }) : "";
  const risk = request && preview?.request === request ? preview.risk : undefined;
  const needsReview = risk && risk.level !== "none";
  const incomplete = risk?.affectedShots.some(c => [c.sourceAudio, c.renderedAudio].includes("unknown"));

  useEffect(() => {
    if (!request) return;
    const controller = new AbortController();
    const timer = setTimeout(async () => {
      try {
        const response = await fetch(url, { method: "POST", body: request, signal: controller.signal,
          headers: { "Content-Type": "application/json", "Accept-Language": locale } });
        const result = await response.json();
        if (controller.signal.aborted) return;
        if (!response.ok) { setError(result.error); return; }
        if (!result.revisionDiff?.spokenAudioRisk) throw new Error();
        setPreview({ request, risk: result.revisionDiff.spokenAudioRisk });
      } catch {
        if (!controller.signal.aborted) setError(zh ? "暂时无法检查声音，请重试。" : "Could not check the audio. Try again.");
      }
    }, 400);
    return () => { clearTimeout(timer); controller.abort(); };
  }, [request, url, zh, locale]);

  async function run(save: boolean) {
    if (busy || (save && (!risk || (needsReview && audioReview === "unconfirmed")))) return;
    setBusy(true);
    setError("");
    try {
      const response = await fetch(save ? url : url + "?format=revision&compositionId=" + encodeURIComponent(compositionId), {
        method: save ? "POST" : "GET", headers: { "Content-Type": "application/json", "Accept-Language": locale },
        ...(save && { body: JSON.stringify({ compositionId, sourceKey: source?.sourceKey, baseRevisionId: source?.revisionId,
          edits, portable: true, includeMedia, audioReview, audioReviewKey: risk?.reviewKey }) }),
      });
      const result = await response.json();
      if (!response.ok) { setError(result.error); return; }
      setSource({ ...result, original: save ? result.slots : result.original });
      setDelivery(save ? result : undefined);
      setAudioReview("unconfirmed");
      setPreview(undefined);
      setIncludeMedia(false);
    } catch {
      setError(zh ? "暂时无法读取字幕，请重试。" : "Could not load captions. Try again.");
    } finally {
      setBusy(false);
    }
  }

  function change(index: number, fields: Partial<Pick<CaptionSlot, "text" | "price">>) {
    if (!source) return;
    setAudioReview("unconfirmed");
    setPreview(undefined);
    setSource({ ...source, slots: source.slots.map((s, i) => index === i ? { ...s, ...fields } : s) });
    setError("");
  }

  return (
    <details className="glass-card rounded-xl mb-5 group" onToggle={e => {
      if (e.currentTarget.open && !source && !busy) void run(false);
    }}>
      <summary className="cursor-pointer list-none flex items-center gap-2 p-4 text-sm font-semibold">
        <LuCaptions className="size-5 text-primary" />
        {zh ? "改字幕和价格" : "Revise captions and prices"}
        <span className="text-emerald-500 ml-auto text-xs">{zh ? "本地导出" : "Local export"} · $0.00</span>
        <LuChevronDown className="size-4 group-open:rotate-180" />
      </summary>
      <div className="px-4 pb-5 space-y-4">
        <aside className="rounded-lg border border-amber-500/40 bg-amber-500/10 p-3 text-sm leading-6" role="note">
          <strong className="flex gap-2 items-center"><LuTriangleAlert className="size-4 shrink-0" />{zh
            ? "只改外挂字幕和剪映草稿，原 MP4 不变"
            : "Only captions and the draft change. The original MP4 stays intact."}</strong>
          <p>{zh
            ? "旧口播不会重录，画面烧录字不会消失。异机需按清单重链素材。请逐镜听校口播、核对画面和价格，修正后重导新 MP4 并重新审片。"
            : "Speech is not re-recorded and burned-in text stays visible. On another device, relink the media using the manifest. Listen to each shot and check on-screen prices. Correct any mismatch, then render and review a new MP4."}</p>
        </aside>
        {fallback && <p className="text-xs text-amber-600 dark:text-amber-400">{zh
          ? "部分镜头缺少原素材，草稿会引用成片对应片段。请在剪映中检查是否叠字。"
          : "Some source takes are missing. The draft uses slices of the final video. Check for overlapping text."}</p>}
        <fieldset disabled={busy} className="space-y-3">
          {source?.slots.map((s, i) => {
            const old = source.original[i];
            const changed = s.text !== old.text || s.price !== old.price;
            const label = zh ? "镜头 " + s.shotId : "Shot " + s.shotId;
            return <div key={s.shotId} className="grid grid-cols-[minmax(0,1fr)_7rem] sm:grid-cols-[7rem_minmax(0,1fr)_8rem] gap-2 items-center">
              <span className="text-xs text-muted-foreground tabular-nums col-span-2 sm:col-span-1">{label} · {(s.startMs / 1000).toFixed(2)}s</span>
              <Input aria-label={label + (zh ? " 字幕" : " caption")} value={s.text} maxLength={1000}
                onChange={e => change(i, { text: e.target.value })} placeholder={zh ? "字幕" : "Caption"} />
              <Input aria-label={label + (zh ? " 价格" : " price")} value={s.price} maxLength={80}
                aria-invalid={conflicts?.[i] || undefined}
                onChange={e => change(i, { price: e.target.value })} placeholder={zh ? "价格行" : "Price line"} />
              {conflicts?.[i] && <p className="col-span-2 sm:col-start-2 text-sm text-destructive" role="alert">{zh
                ? label + " 的价格不一致，请同时修改字幕和价格行。"
                : label + " has conflicting prices. Update the caption and price line together."}</p>}
              {changed && <div className="col-span-2 sm:col-start-2 text-xs flex gap-2 items-center">
                <del className="break-all text-muted-foreground">{slotText(old) || "—"}</del>
                <button type="button" className="text-primary p-1" aria-label={(zh ? "还原" : "Undo ") + label}
                  onClick={() => change(i, { text: old.text, price: old.price })}><LuUndo2 /></button>
              </div>}
            </div>;
          })}
        </fieldset>
        {request && !risk && !error && <p role="status" className="text-sm">{zh
          ? "正在检查源素材和成片声音…" : "Checking the source and rendered audio…"}</p>}
        {needsReview && <aside className="space-y-3 rounded-lg border border-red-500/60 bg-red-500/10 p-4 text-sm" role="alert">
          <strong className="flex items-center gap-2 text-red-700 dark:text-red-300"><LuTriangleAlert className="size-5 shrink-0" />
            {risk.level === "high" ? (zh ? "这些镜头有声音，可能还在说旧价格或旧文案" : "Audio may still say the old price or copy")
              : zh ? "无法确认这些镜头是否静音" : "Some audio could not be checked"}</strong>
          <div className="space-y-1">
            {risk.affectedShots.map(s => <div key={s.shotId} className="flex flex-wrap items-center gap-x-3 tabular-nums">
              <button type="button" onClick={() => onListen(s.startMs / 1000)} className="underline underline-offset-2 py-1">
                {zh ? "听原片 · 镜头 " : "Play original · Shot "}{s.shotId} · {(s.startMs / 1000).toFixed(3)}–{(s.endMs / 1000).toFixed(3)}s
              </button>
              <span className="text-xs">{[s.sourceAudio, s.renderedAudio].includes("unknown") ? (zh ? "检测不完整" : "Incomplete check") :
                s.sourceAudio === "non_silent" ? (zh ? "源素材有声" : "Source audio") : (zh ? "成片有声" : "Rendered audio")}</span>
            </div>)}
          </div>
          <p>{zh ? "检测只判断有无声音。请逐镜听校原片和源素材，有旧口播就重配或静音，再导出新片。"
            : "This checks for sound, not words. Listen to the original and source takes. Redub or mute stale speech before rendering again."}</p>
          <fieldset className="space-y-2" disabled={busy}>
            {!incomplete && <label className="flex items-start gap-2"><input type="checkbox" className="mt-1" checked={audioReview === "confirmed"}
              onChange={e => setAudioReview(e.target.checked ? "confirmed" : "unconfirmed")} />
              {zh ? "我已听校以上镜头，确认口播与修改一致" : "I listened to these shots and confirmed the speech matches the edits"}</label>}
            <label className="flex items-start gap-2"><input type="checkbox" className="mt-1" checked={audioReview === "needs_redub"}
              onChange={e => setAudioReview(e.target.checked ? "needs_redub" : "unconfirmed")} />
              {zh ? "标记为需重配音或静音，仅导出待修改草稿" : "Mark for redub or muting and export a working draft only"}</label>
          </fieldset>
        </aside>}
        {source && edits.length > 0 && <label className="flex items-start gap-2 text-sm">
          <input type="checkbox" className="mt-1" disabled={busy} checked={includeMedia} onChange={e => setIncludeMedia(e.target.checked)} />
          {zh ? "附带本地素材，合计最多 128 MiB。我有权分享这些文件。" : "Include local media up to 128 MiB. I have permission to share these files."}
        </label>}
        {source && edits.length > 0 && <Button onClick={() => run(true)} disabled={busy || !risk || (needsReview && audioReview === "unconfirmed")}>
          {busy ? (zh ? "正在导出…" : "Exporting…") : zh ? "导出修改 · " + edits.length + " 镜" : "Export changes · " + edits.length}
        </Button>}
        {busy && !source && <p role="status" className="text-sm">{zh ? "正在读取字幕…" : "Loading captions…"}</p>}
        {error && <div role="alert" className="text-sm text-destructive">{error} <button className="underline" onClick={() => run(false)}>{zh ? "重新载入" : "Reload"}</button></div>}
        {delivery && !edits.length && <div className="border-t pt-3 space-y-2 text-sm" role="status">
          {delivery.revisionDiff.spokenAudioRisk.reviewStatus === "needs_redub" && <p className="font-semibold text-destructive">
            {zh ? "待重配音或静音，勿交付客户" : "Redub or mute before delivery"} · {delivery.revisionDiff.spokenAudioRisk.affectedShots.map(s => "#" + s.shotId).join(", ")}
          </p>}
          <div className="flex flex-wrap gap-3 items-center">
            <a className="inline-flex items-center gap-1 text-primary font-medium" href={delivery.downloadUrl} download>
              <LuDownload />{zh ? "下载字幕和剪映草稿 ZIP" : "Download captions and draft ZIP"}
            </a>
            {["subtitles.srt", "subtitles.vtt", "revision-diff.json", "relink-manifest.json"].map((file, i) =>
              <a key={file} href={delivery.files[file] + "?download=1"} download={file} className="underline underline-offset-4 text-xs">
                {["SRT", "VTT", "revision-diff.json", zh ? "素材重链清单" : "Relink manifest"][i]}
              </a>)}
          </div>
          {delivery.revisionDiff.changes.map(c => <p key={c.shotId} className="text-xs break-words">
            #{c.shotId}　<del className="text-muted-foreground">{c.oldText || "—"}</del> → {c.newText || "—"}
          </p>)}
          <p className="text-xs text-muted-foreground">{zh ? "字幕修订 " : "Caption revision "}{delivery.revisionId.slice(0, 12)} · {delivery.revisionDiff.mediaIncluded
            ? (zh ? "ZIP 已含素材。" : "Media included. ") : (zh ? "ZIP 不含素材。" : "No media in ZIP. ")}
            {zh ? "解压后用 relink-verify 核对素材和听校状态，原片审批不适用于本次修改。"
              : "Unzip and run relink-verify. The original approval does not cover these edits."}</p>
        </div>}
      </div>
    </details>
  );
}
