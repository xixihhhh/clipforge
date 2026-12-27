"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useRef, useState } from "react";
import { LuImage, LuPause, LuPlay } from "react-icons/lu";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { type ExampleShowcase } from "@/lib/examples";
import { exampleScene } from "@/lib/example-scenes";
import { useLocale } from "@/lib/i18n";

type Saved = { projectId: string; scriptId: string; templateId: string };

export function ExampleCopy({ sample, onBack, quick = false }: { sample: ExampleShowcase; onBack?: () => void; quick?: boolean }) {
  const router = useRouter();
  const locale = useLocale();
  const zh = locale === "zh";
  const graphic = sample.pack === "saas" || sample.pack === "podcast" ? sample.pack : undefined;
  const wide = graphic === "saas";
  const imageLabel = wide ? zh ? "产品截图" : "Product screenshot" : graphic ? zh ? "播客封面" : "Podcast cover" : zh ? "商品图" : "Product photo";
  const nameLabel = wide ? zh ? "产品名" : "Product name" : graphic ? zh ? "播客名称" : "Podcast name" : zh ? "商品名" : "Product name";
  const cuts = sample.shots.reduce((list, shot) => [...list, list[list.length - 1] + shot.duration], [0]);
  const [name, setName] = useState(graphic ? sample.productName : "");
  const [captions, setCaptions] = useState(() => sample.shots.map(s => s.voiceover));
  const [photo, setPhoto] = useState<{ file: File; url: string }>();
  const [decoding, setDecoding] = useState(false);
  const [time, setTime] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [busy, setBusy] = useState(false);
  const [saved, setSaved] = useState<Saved>();
  const [error, setError] = useState("");
  const startTime = useRef(0);
  const index = Math.max(0, cuts.slice(1).findIndex(end => time < end));
  const valid = !decoding && (graphic || photo) && name.trim() && captions.every(c => c.trim());
  const progress = (time - cuts[index]) / sample.shots[index].duration;
  const artwork = useMemo(() => !quick && graphic ? "data:image/svg+xml;charset=utf-8," +
    encodeURIComponent(exampleScene(graphic, index, progress, name.trim(), photo?.url)) : "",
  [quick, graphic, index, progress, name, photo]);
  useEffect(() => () => { if (photo?.url.startsWith("blob:")) URL.revokeObjectURL(photo.url); }, [photo]);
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

  async function choose(file?: File) {
    if (!file) return;
    setSaved(undefined);
    setPhoto(undefined);
    setError("");
    seek(0);
    if (file.size > 20 * 1024 * 1024 || !["image/jpeg", "image/png", "image/webp"].includes(file.type)) {
      setError(zh ? "请选择 20 MB 以内的 JPG、PNG 或 WebP 图片。" : "Choose a JPG, PNG or WebP under 20 MB.");
      return;
    }
    if (!graphic) { setPhoto({ file, url: URL.createObjectURL(file) }); return; }
    setDecoding(true);
    try {
      const bitmap = await createImageBitmap(file);
      try {
        if (bitmap.width * bitmap.height > 64_000_000) throw new Error();
        const scale = Math.min(1, 720 / Math.max(bitmap.width, bitmap.height));
        const canvas = document.createElement("canvas");
        canvas.width = Math.max(1, Math.round(bitmap.width * scale));
        canvas.height = Math.max(1, Math.round(bitmap.height * scale));
        const context = canvas.getContext("2d")!;
        context.fillStyle = "#fff";
        context.fillRect(0, 0, canvas.width, canvas.height);
        context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
        setPhoto({ file, url: canvas.toDataURL("image/jpeg", 0.9) });
      } finally { bitmap.close(); }
    } catch {
      setError(zh ? "这张图无法打开，请换一张。" : "Could not open this image. Choose another.");
    } finally { setDecoding(false); }
  }

  async function save(render: boolean) {
    if (!valid || busy) return;
    setBusy(true);
    setError("");
    setPlaying(false);
    try {
      const headers = { "Accept-Language": locale };
      let copy = saved;
      if (!copy) {
        const form = new FormData();
        form.set("name", name);
        if (photo) form.set("image", photo.file);
        form.set("locale", locale);
        for (const caption of captions) form.append("caption", caption);
        const response = await fetch("/api/examples/" + sample.pack, { method: "POST", headers, body: form });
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
          scriptId: copy.scriptId, aspectRatio: sample.aspectRatio, resolution: "720p", renderPreset: "fast",
          captionPreset: graphic === "podcast" ? "bold" : "minimal", freeTts: { enabled: false }, freeBgm: false, aigcBadge: false,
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

  if (quick) return <>
    <Button variant="outline" size="lg" disabled={busy} onClick={() => save(true)}>
      {busy ? (zh ? "正在本地合成…" : "Rendering locally…") : (zh ? "一键克隆并免费合成" : "Clone and render for free")}
    </Button>
    {error && <span role="alert" className="text-destructive text-sm">{error} {saved &&
      <Link className="underline" href={"/project/" + saved.projectId + "/script"}>{zh ? "打开副本" : "Open copy"}</Link>}</span>}
  </>;

  return <section className="grid grid-cols-1 lg:grid-cols-5 gap-8">
    <div className={wide ? "lg:col-span-3" : "lg:col-span-2"}>
      <div className={"relative rounded-xl border bg-neutral-950 overflow-hidden max-h-[68vh] mx-auto " + (wide ? "aspect-video" : "aspect-[9/16]")}>
        {graphic ? <>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={artwork} alt={name} className="size-full object-contain" />
          <div className="absolute inset-x-0 bottom-[9%] px-5 text-center text-white font-semibold text-sm sm:text-lg break-words drop-shadow-md">
            {captions[index]}
          </div>
        </> : photo ? <>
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
        </> : <label className="flex size-full flex-col items-center justify-center text-sm text-white gap-3 cursor-pointer" htmlFor="example-image">
          <LuImage className="size-9" />{zh ? "选择自己的商品图" : "Choose your product photo"}
        </label>}
      </div>
      <div className="mt-3 flex items-center gap-3">
        <Button variant="outline" size="sm" disabled={!graphic && !photo} aria-label={zh ? "播放或暂停预览" : "Play or pause preview"} onClick={() => {
          startTime.current = performance.now() - (time >= sample.totalDuration - 0.001 ? 0 : time * 1000);
          setPlaying(!playing);
        }}>{playing ? <LuPause /> : <LuPlay />}</Button>
        <input type="range" className="flex-1 accent-primary" min={0} max={sample.totalDuration - 0.001} step={0.001} value={time}
          aria-label={zh ? "预览时间" : "Preview time"} onChange={event => seek(Number(event.target.value))} />
        <span className="text-xs tabular-nums">{time.toFixed(1)} / {sample.totalDuration}s</span>
      </div>
    </div>
    <div className={"space-y-4 " + (wide ? "lg:col-span-2" : "lg:col-span-3")}>
      <div className="flex justify-between gap-3 items-center">
        <h2 className="font-semibold">{graphic ? zh ? "我的副本" : "My copy" : zh ? "我的四镜副本" : "My four-shot copy"}</h2>
        <Button size="sm" variant="ghost" disabled={busy} onClick={onBack}>{zh ? "返回样片" : "Back to sample"}</Button>
      </div>
      <p className="text-sm text-muted-foreground">{graphic ? zh
        ? "直接改字幕，或换成你有权使用的图片。保存后在本机合成，保留原动画。"
        : "Edit the captions or choose an image you have permission to use. Local rendering preserves the animation."
        : zh
        ? "用自有或已获授权的商品图预览。保存时才传到当前 ClipForge 实例，免费合成使用本地图和字幕，不配音。"
        : "Preview with a photo you own or have permission to use. Saving sends it to this ClipForge instance. Free rendering uses the photo and captions, without audio."}</p>
      <fieldset disabled={busy} className="space-y-3">
        <label className="block text-xs text-muted-foreground" htmlFor="example-image">{imageLabel}{graphic && (zh ? " · 可选" : " · Optional")}</label>
        <Input id="example-image" type="file" accept="image/jpeg,image/png,image/webp" aria-label={imageLabel}
          disabled={decoding} onChange={event => choose(event.target.files?.[0])} />
        {graphic && photo && <button type="button" className="text-xs underline" onClick={() => {
          setPhoto(undefined); setSaved(undefined); (document.getElementById("example-image") as HTMLInputElement).value = "";
        }}>{zh ? "恢复示例图片" : "Restore example artwork"}</button>}
        <Input value={name} maxLength={graphic ? 22 : 80} aria-label={nameLabel} placeholder={nameLabel}
          onChange={event => { setName(event.target.value); setSaved(undefined); }} />
        {sample.shots.map((shot, i) => <label key={shot.shotId} className="block">
          <span className={index === i ? "text-xs text-primary" : "text-xs text-muted-foreground"}>
            {String(i + 1).padStart(2, "0")} · {cuts[i].toFixed(1)}–{cuts[i + 1].toFixed(1)}s
          </span>
          <Input aria-label={(zh ? "镜头字幕 " : "Caption ") + (i + 1)} maxLength={100} value={captions[i]}
            onFocus={() => seek(cuts[i])} onChange={event => {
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
