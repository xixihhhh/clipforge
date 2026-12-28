"use client";

import { useState } from "react";
import { LuCaptions, LuChevronDown, LuDownload, LuTriangleAlert, LuUndo2 } from "react-icons/lu";
import { useLocale } from "@/lib/i18n";
import { captionPriceConflict, type CaptionSlot, slotText } from "@/lib/subtitle-export";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";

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
  const conflicts = source?.slots.map((s, i) => captionPriceConflict(s.text, s.price, source.original[i].price));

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
        {source && edits.length > 0 && <Button onClick={() => run(true)} disabled={busy || conflicts?.some(Boolean)}>
          {busy ? (zh ? "正在导出…" : "Exporting…") : zh ? "导出修改 · " + edits.length + " 镜" : "Export changes · " + edits.length}
        </Button>}
        {busy && !source && <p role="status" className="text-sm">{zh ? "正在读取字幕…" : "Loading captions…"}</p>}
        {error && <div role="alert" className="text-sm text-destructive">{error} <button className="underline" onClick={() => run(false)}>{zh ? "重新载入" : "Reload"}</button></div>}
        {delivery && !edits.length && <div className="border-t pt-3 space-y-2 text-sm" role="status">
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
          <p className="text-xs text-muted-foreground">{zh ? "字幕修订 " : "Caption revision "}{delivery.revisionId.slice(0, 12)} · {zh
            ? "ZIP 不含素材。按清单核对文件名和 SHA-256，原片审批不适用于本次修改。"
            : "No media in ZIP. Verify filenames and SHA-256. The original approval does not cover these edits."}</p>
        </div>}
      </div>
    </details>
  );
}
