"use client";

import { useState } from "react";
import { LuCaptions, LuChevronDown, LuDownload, LuUndo2 } from "react-icons/lu";
import { useLocale } from "@/lib/i18n";
import { type CaptionSlot, slotText } from "@/lib/subtitle-export";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";

interface Source {
  original: CaptionSlot[];
  slots: CaptionSlot[];
  sourceKey: string;
  revisionId?: string;
}
interface Delivery extends Source {
  downloadUrl: string;
  files: Record<string, string>;
  revisionDiff: { affectedShotIds: number[]; changes: { shotId: number; oldText: string; newText: string }[] };
}

export function CaptionRevision({ projectId, compositionId }: { projectId: string; compositionId: string }) {
  const locale = useLocale();
  const zh = locale === "zh";
  const [source, setSource] = useState<Source>();
  const [delivery, setDelivery] = useState<Delivery>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const url = "/api/project/" + projectId + "/subtitle";
  const edits = source?.slots.flatMap((slot, i) => {
    const previous = source.original[i];
    return previous.text === slot.text && previous.price === slot.price ? [] :
      [{ shotId: slot.shotId, text: slot.text, price: slot.price }];
  }) ?? [];
  const fallback = source?.slots.some(s => s.source === "composition");

  async function run(save: boolean) {
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      const response = await fetch(save ? url : url + "?format=revision&compositionId=" + encodeURIComponent(compositionId), {
        method: save ? "POST" : "GET", headers: { "Content-Type": "application/json", "Accept-Language": locale },
        ...(save && { body: JSON.stringify({ compositionId, sourceKey: source?.sourceKey, baseRevisionId: source?.revisionId, edits }) }),
      });
      const result = await response.json();
      if (!response.ok) { setError(result.error); return; }
      setSource({ ...result, original: save ? result.slots : result.original });
      setDelivery(save ? result : undefined);
    } catch {
      setError(zh ? "暂时无法读取字幕，请重试。" : "Could not load captions. Try again.");
    } finally {
      setBusy(false);
    }
  }

  function change(index: number, fields: Partial<Pick<CaptionSlot, "text" | "price">>) {
    if (!source) return;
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
        <p className="text-xs leading-5 text-muted-foreground">{zh
          ? "复用原镜头，导出字幕、剪映草稿和变更回执。原片、配音和脚本保持不变，已压入画面的字不会消失。"
          : "Reuse the original shots and export captions, an editable draft and a change log. The MP4, audio, script and any burned-in text stay unchanged."}</p>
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
                onChange={e => change(i, { price: e.target.value })} placeholder={zh ? "价格行" : "Price line"} />
              {changed && <div className="col-span-2 sm:col-start-2 text-xs flex gap-2 items-center">
                <del className="break-all text-muted-foreground">{slotText(old) || "—"}</del>
                <button type="button" className="text-primary p-1" aria-label={(zh ? "还原" : "Undo ") + label}
                  onClick={() => change(i, { text: old.text, price: old.price })}><LuUndo2 /></button>
              </div>}
            </div>;
          })}
        </fieldset>
        {source && <Button onClick={() => run(true)} disabled={busy || !edits.length}>
          {busy ? (zh ? "正在导出…" : "Exporting…") : zh ? "导出修改 · " + edits.length + " 镜" : "Export changes · " + edits.length}
        </Button>}
        {busy && !source && <p role="status" className="text-sm">{zh ? "正在读取字幕…" : "Loading captions…"}</p>}
        {error && <div role="alert" className="text-sm text-destructive">{error} <button className="underline" onClick={() => run(false)}>{zh ? "重新载入" : "Reload"}</button></div>}
        {delivery && <div className="border-t pt-3 space-y-2 text-sm" role="status">
          <div className="flex flex-wrap gap-3 items-center">
            <a className="inline-flex items-center gap-1 text-primary font-medium" href={delivery.downloadUrl} download>
              <LuDownload />{zh ? "下载字幕和剪映草稿 ZIP" : "Download captions and draft ZIP"}
            </a>
            {["subtitles.srt", "subtitles.vtt", "revision-diff.json"].map((file, i) =>
              <a key={file} href={delivery.files[file] + "?download=1"} download={file} className="underline underline-offset-4 text-xs">
                {["SRT", "VTT", "revision-diff.json"][i]}
              </a>)}
          </div>
          {delivery.revisionDiff.changes.map(c => <p key={c.shotId} className="text-xs break-words">
            #{c.shotId}　<del className="text-muted-foreground">{c.oldText || "—"}</del> → {c.newText || "—"}
          </p>)}
          <p className="text-xs text-muted-foreground">{zh ? "草稿引用这台设备上的素材。可在此版本上继续改。" : "The draft links to media on this device. Further edits build on this version."}</p>
        </div>}
      </div>
    </details>
  );
}
