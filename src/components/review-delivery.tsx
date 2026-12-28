"use client";

import { useRef, useState } from "react";
import { LuFileInput, LuFolderArchive } from "react-icons/lu";
import { Button } from "@/components/ui/button";
import { useLocale } from "@/lib/i18n";

interface Feedback {
  mediaSha256: string;
  annotations: { note: string; timeSec: number; shotId: number | null; xPct: number; yPct: number }[];
  decision: "approved" | "changes_requested" | "pending";
}

export function ReviewDelivery({ projectId, compositionId, onSeek }: {
  projectId: string;
  compositionId: string;
  onSeek: (time: number) => void;
}) {
  const locale = useLocale();
  const zh = locale === "zh";
  const input = useRef<HTMLInputElement>(null);
  const [result, setResult] = useState<Feedback | null>(null);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const base = "/api/project/" + encodeURIComponent(projectId);
  const query = "?compositionId=" + encodeURIComponent(compositionId);

  async function check(file: File) {
    setError("");
    setResult(null);
    setPending(true);
    try {
      if (file.size > 1024 * 1024) throw new Error(zh ? "意见文件不能超过 1 MB" : "Choose a file under 1 MB");
      const response = await fetch(base + "/review-feedback" + query, {
        method: "POST", headers: { "Content-Type": "application/json", "Accept-Language": zh ? "zh" : "en" },
        body: file,
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error);
      setResult(data);
    } catch (err) {
      setError(err instanceof Error && !(err instanceof TypeError || err instanceof SyntaxError) ? err.message :
        zh ? "暂时无法核对，请稍后重试" : "Unable to check this review. Try again.");
    } finally {
      setPending(false);
    }
  }

  return <section className="glass-card rounded-xl p-5 mb-6 space-y-3">
    <div className="flex flex-wrap items-center justify-between gap-3">
      <h2 className="font-semibold text-sm">{zh ? "离线审片" : "Offline review"}</h2>
      <div className="flex flex-wrap items-center gap-2">
        <a href={base + "/review-html" + query + "&download=1"} download
          className="inline-flex gap-2 items-center text-sm rounded-lg border px-3 py-2 hover:bg-muted">
          <LuFolderArchive />{zh ? "下载审片包" : "Download review ZIP"}
        </a>
        <input type="file" hidden accept=".json,application/json" ref={input} onChange={event => {
          const file = event.target.files?.[0];
          event.target.value = "";
          if (file) void check(file);
        }} />
        <Button variant="outline" disabled={pending} onClick={() => input.current?.click()}>
          <LuFileInput />{pending ? (zh ? "核对中…" : "Checking…") : (zh ? "导入审片意见" : "Import feedback")}
        </Button>
      </div>
    </div>
    <p className="text-xs text-muted-foreground">{zh
      ? "解压后打开 review.html，选择同目录的 final.mp4 核对版本。将导出的 JSON 带回这里，点击意见定位画面，原工程保持不变。"
      : "Extract the ZIP, open review.html and select final.mp4 to verify it. Import the returned JSON here to jump to notes without changing the project."}</p>
    {error && <p className="text-sm text-destructive" role="alert">{error}</p>}
    {result && <div className="space-y-2">
      <p role="status" className="text-sm">{zh ? "仅限此 MP4" : "This MP4 only"} · {result.mediaSha256.slice(0, 12)} · {
        result.decision === "approved" ? (zh ? "审片人选择通过" : "Reviewer marked approved") :
        result.decision === "changes_requested" ? (zh ? "退回修改" : "Changes requested") : (zh ? "未表态" : "No decision")
      } · {result.annotations.length} {zh ? "条批注" : "notes"}</p>
      <p className="text-xs text-muted-foreground">{zh ? "字幕修订需重导并重新审片。" : "Caption revisions require a fresh render and review."}</p>
      {result.annotations.map((pin, index) => <button key={index} onClick={() => onSeek(pin.timeSec)}
        className="block w-full rounded-lg border text-left text-sm p-3 hover:bg-muted break-words">
        <span className="text-muted-foreground tabular-nums mr-3">{pin.timeSec.toFixed(3)}s
          {pin.shotId !== null && " · #" + pin.shotId} · {pin.xPct}% / {pin.yPct}%</span>{pin.note}
      </button>)}
    </div>}
  </section>;
}
