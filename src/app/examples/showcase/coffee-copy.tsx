"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { LuImage, LuPause, LuPlay } from "react-icons/lu";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { COFFEE_CUTS, type ExampleShowcase } from "@/lib/examples";
import { useLocale } from "@/lib/i18n";

type Saved = { projectId: string; scriptId: string; templateId: string };

export function CoffeeCopy({ sample, onBack }: { sample: ExampleShowcase; onBack: () => void }) {
  const router = useRouter();
  const locale = useLocale();
  const zh = locale === "zh";
  const [name, setName] = useState("");
  const [captions, setCaptions] = useState(() => sample.shots.map(s => s.voiceover));
  const [photo, setPhoto] = useState<{ file: File; url: string }>();
  const [time, setTime] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [busy, setBusy] = useState(false);
  const [saved, setSaved] = useState<Saved>();
  const [error, setError] = useState("");
  const startTime = useRef(0);
  const index = Math.max(0, COFFEE_CUTS.slice(1).findIndex(end => time < end));
  const valid = photo && name.trim() && captions.every(c => c.trim());
  useEffect(() => () => { if (photo) URL.revokeObjectURL(photo.url); }, [photo]);
  useEffect(() => {
    if (!playing) return;
    const timer = window.setInterval(() => {
      const elapsed = (performance.now() - startTime.current) / 1000;
      if (elapsed >= sample.totalDuration) setPlaying(false);
      setTime(Math.min(sample.totalDuration - 0.001, elapsed));
    }, 50);
    return () => window.clearInterval(timer);
  }, [playing, sample.totalDuration]);

  function seek(seconds: number) {
    setTime(seconds);
    setPlaying(false);
  }

  function choose(file?: File) {
    if (!file) return;
    setSaved(undefined);
    setPhoto(undefined);
    setError("");
    seek(0);
    if (file.size > 20 * 1024 * 1024 || !["image/jpeg", "image/png", "image/webp"].includes(file.type)) {
      setError(zh ? "请选择 20 MB 以内的 JPG、PNG 或 WebP 图片。" : "Choose a JPG, PNG or WebP under 20 MB.");
      return;
    }
    setPhoto({ file, url: URL.createObjectURL(file) });
  }

  async function save(render: boolean) {
    if (!photo || !valid || busy) return;
    setBusy(true);
    setError("");
    setPlaying(false);
    try {
      const headers = { "Accept-Language": locale };
      let copy = saved;
      if (!copy) {
        const form = new FormData();
        form.set("name", name);
        form.set("image", photo.file);
        form.set("locale", locale);
        for (const caption of captions) form.append("caption", caption);
        const response = await fetch("/api/examples/coffee", { method: "POST", headers, body: form });
        const data = await response.json();
        if (!response.ok) throw new Error(data.error);
        copy = data as Saved;
        setSaved(copy);
        try { localStorage.setItem("clipforge-ad-template:" + copy.projectId, copy.templateId); } catch {}
      }
      const root = "/project/" + copy.projectId;
      if (!render) {
        router.push(root + "/script");
        return;
      }
      const url = "/api" + root + "/compose";
      const response = await fetch(url, {
        method: "POST", headers: { ...headers, "Content-Type": "application/json" },
        body: JSON.stringify({
          scriptId: copy.scriptId, aspectRatio: "9:16", resolution: "720p", renderPreset: "fast",
          captionPreset: "minimal", freeTts: { enabled: false }, freeBgm: false, aigcBadge: false,
        }),
      });
      const data = await response.json();
      if (!response.ok || !data.compositionId) throw new Error(data.error || (zh ? "合成未开始" : "Render did not start"));
      const query = "?compositionId=" + encodeURIComponent(data.compositionId);
      for (let i = 0; i < 300; i++) {
        await new Promise(resolve => setTimeout(resolve, 1000));
        const status = await fetch(url + query, { cache: "no-store" });
        const result = (await status.json()).composition;
        if (result?.status === "done") {
          router.push(root + "/export" + query);
          return;
        }
        if (result?.status === "failed") throw new Error(zh ? "合成失败，副本已保留，可回到工程检查素材。" : "Render failed. Check the saved project.");
      }
      throw new Error(zh ? "合成仍在进行，请到工程中查看进度。" : "The render is still running. Open the project for progress.");
    } catch (e) {
      setError(e instanceof Error && !(e instanceof TypeError || e instanceof SyntaxError) ? e.message :
        zh ? "暂时无法连接 ClipForge，请检查服务。" : "Check your connection to ClipForge.");
      setBusy(false);
    }
  }

  return <section className="grid grid-cols-1 lg:grid-cols-5 gap-8">
    <div className="lg:col-span-2">
      <div className="relative aspect-[9/16] rounded-xl border bg-neutral-950 overflow-hidden max-h-[68vh] mx-auto">
        {photo ? <>
          {/* The local file stays in the browser until Save. */}
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={photo.url} alt={name} onError={() => {
            setError(zh ? "这张图片无法打开，请重新选择。" : "Could not open this photo. Choose another one.");
            setPhoto(undefined);
          }} className="size-full object-contain motion-safe:transition-transform motion-safe:duration-300"
            style={{ transform: ["scale(1.04)", "scale(1.17) translateX(-3%)", "scale(1.1)", "scale(1)"][index] }}/>
          <div className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/85 to-transparent pt-20 pb-16 px-6 text-center text-white font-semibold break-words">
            {captions[index]}
          </div>
          <span className="absolute top-3 left-3 rounded-full bg-black/70 text-white text-xs px-3 py-1">{zh ? "本地预览" : "Local preview"}</span>
        </> : <label className="flex size-full flex-col items-center justify-center text-sm text-white gap-3 cursor-pointer" htmlFor="coffee-image">
          <LuImage className="size-9" />{zh ? "选择自己的商品图" : "Choose your product photo"}
        </label>}
      </div>
      <div className="mt-3 flex items-center gap-3">
        <Button variant="outline" size="sm" disabled={!photo} aria-label={zh ? "播放或暂停预览" : "Play or pause preview"} onClick={() => {
          startTime.current = performance.now() - (time >= 14.999 ? 0 : time * 1000);
          setPlaying(!playing);
        }}>{playing ? <LuPause /> : <LuPlay />}</Button>
        <input type="range" className="flex-1 accent-primary" min={0} max={14.999} step={0.001} value={time}
          aria-label={zh ? "预览时间" : "Preview time"} onChange={event => seek(Number(event.target.value))} />
        <span className="text-xs tabular-nums">{time.toFixed(1)} / 15s</span>
      </div>
    </div>
    <div className="lg:col-span-3 space-y-4">
      <div className="flex justify-between gap-3 items-center">
        <h2 className="font-semibold">{zh ? "我的四镜副本" : "My four-shot copy"}</h2>
        <Button size="sm" variant="ghost" disabled={busy} onClick={onBack}>{zh ? "返回样片" : "Back to sample"}</Button>
      </div>
      <p className="text-sm text-muted-foreground">{zh
        ? "用自有或已获授权的商品图预览。保存时才传到当前 ClipForge 实例，免费合成使用本地图和字幕，不配音。"
        : "Preview with a photo you own or have permission to use. Saving sends it to this ClipForge instance. Free rendering uses the photo and captions, without audio."}</p>
      <fieldset disabled={busy} className="space-y-3">
        <Input id="coffee-image" type="file" accept="image/jpeg,image/png,image/webp" aria-label={zh ? "商品图" : "Product photo"}
          onChange={event => choose(event.target.files?.[0])} />
        <Input value={name} maxLength={80} aria-label={zh ? "商品名" : "Product name"} placeholder={zh ? "商品名" : "Product name"}
          onChange={event => { setName(event.target.value); setSaved(undefined); }} />
        {sample.shots.map((shot, i) => <label key={shot.shotId} className="block">
          <span className={index === i ? "text-xs text-primary" : "text-xs text-muted-foreground"}>
            {String(i + 1).padStart(2, "0")} · {COFFEE_CUTS[i].toFixed(1)}–{COFFEE_CUTS[i + 1].toFixed(1)}s
          </span>
          <Input aria-label={(zh ? "镜头字幕 " : "Caption ") + (i + 1)} maxLength={100} value={captions[i]}
            onFocus={() => seek(COFFEE_CUTS[i])} onChange={event => {
              setCaptions(captions.map((c, n) => n === i ? event.target.value : c));
              setSaved(undefined);
            }} />
        </label>)}
        <div className="flex gap-3 flex-wrap pt-2">
          <Button className="brand-gradient text-white" disabled={!valid} onClick={() => save(true)}>
            {busy ? (zh ? "正在处理…" : "Working…") : (zh ? "保存并免费合成" : "Save and render for free")}
          </Button>
          <Button variant="outline" disabled={!valid} onClick={() => save(false)}>{zh ? "保存到脚本编辑器" : "Save to script editor"}</Button>
        </div>
      </fieldset>
      {error && <div role="alert" className="text-sm text-destructive">{error} {saved && <Link className="underline" href={"/project/" + saved.projectId + "/script"}>{zh ? "打开副本" : "Open copy"}</Link>}</div>}
    </div>
  </section>;
}
