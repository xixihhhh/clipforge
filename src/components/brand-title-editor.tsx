"use client";

import { useEffect, useRef, useState } from "react";
import Image from "next/image";
import { LuDownload, LuUpload } from "react-icons/lu";
import { BRAND_PRESETS, brandTitle, parseBrandStyle, withStrokeWidth, type BrandLine, type BrandStyle } from "@/lib/brand-style";
import { useLocale } from "@/lib/i18n";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";

const labels = ["开场横幅", "新闻字幕条", "播客人名条", "促销胶囊"];
const alignments = ["left", "center", "right"] as const;
const controls = [
  ["fontSize", "字号", "Size", 16, 160],
  ["strokeWidth", "描边", "Stroke", 0, 12],
  ["x", "水平位置", "Horizontal", 0, 1],
  ["y", "垂直位置", "Vertical", 0, 1],
  ["backgroundOpacity", "底块不透明度", "Background opacity", 0, 1],
  ["radius", "圆角", "Radius", 0, 100],
  ["paddingX", "左右留白", "Side padding", 0, 80],
  ["paddingY", "上下留白", "Vertical padding", 0, 80],
  ["shadow", "阴影", "Shadow", 0, 16],
] as const;
const colors = [
  ["color", "文字", "Text"], ["strokeColor", "描边", "Stroke"],
  ["backgroundColor", "底块", "Background"], ["shadowColor", "阴影", "Shadow"],
] as const;

function TitlePreview({ request, frame, ratio }: { request: string; frame?: string; ratio: string }) {
  const zh = useLocale() === "zh";
  const [image, setImage] = useState<{ request: string; url?: string }>();
  useEffect(() => {
    const controller = new AbortController();
    let url = "";
    const timer = setTimeout(async () => {
      try {
        const response = await fetch("/api/brand-style/preview", { method: "POST", body: request,
          headers: { "Content-Type": "application/json" }, signal: controller.signal });
        if (!response.ok) throw new Error();
        const blob = await response.blob();
        if (controller.signal.aborted) return;
        url = URL.createObjectURL(blob);
        setImage({ request, url });
      } catch {
        if (!controller.signal.aborted) setImage({ request });
      }
    }, 200);
    return () => { clearTimeout(timer); controller.abort(); if (url) URL.revokeObjectURL(url); };
  }, [request]);
  return <div className="relative isolate mx-auto overflow-hidden rounded-lg bg-zinc-800"
    style={{ aspectRatio: ratio.replace(":", "/"), width: ratio === "9:16" ? "min(100%, 30vh, 280px)" : "100%" }}>
    {frame?.startsWith("/api/files/") && (/\.(mp4|webm|mov|m4v)$/i.test(frame)
      ? <video className="absolute inset-0 size-full object-cover" src={frame} muted preload="metadata" playsInline />
      : <Image alt="" unoptimized fill src={frame} className="object-cover" />)}
    {image?.request === request && image.url
      ? <Image alt={zh ? "品牌标题预览" : "Brand title preview"} unoptimized fill src={image.url} />
      : <span role="status" className="absolute inset-0 grid place-content-center bg-black/45 px-3 text-sm text-white">
        {image?.request === request ? (zh ? "标题预览失败，请调整后重试" : "Preview failed. Adjust the title to retry.")
          : (zh ? "正在预览…" : "Preparing preview…")}</span>}
  </div>;
}

export function BrandTitleEditor({ value, onChange, project, frame, aspectRatio, resolution }: {
  value?: BrandStyle; onChange: (style?: BrandStyle) => void; project: string; frame?: string;
  aspectRatio: string; resolution: string;
}) {
  const zh = useLocale() === "zh";
  const file = useRef<HTMLInputElement>(null);
  const [error, setError] = useState(false);
  const [key, setKey] = useState<"title" | "subtitle">("title");
  const line = value?.[key];
  function update(part: Partial<BrandLine>) {
    if (value && line) onChange({ ...value, [key]: { ...line, ...part } });
  }
  function choose(style?: BrandStyle) {
    setKey("title");
    setError(false);
    onChange(style);
  }
  async function load(input: File) {
    try {
      const style = input.size <= 16384 ? parseBrandStyle(await input.text()) : null;
      if (style) choose(style);
      else setError(true);
    } catch { setError(true); }
  }
  function download() {
    const url = URL.createObjectURL(new Blob([JSON.stringify(value, null, 2) + "\n"], { type: "application/json" }));
    const a = document.createElement("a");
    a.href = url;
    a.download = "clipforge.brand-style.json";
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
  const request = JSON.stringify({ brandStyle: value, project: project.slice(0, 512), aspectRatio, resolution });
  return <Card className="glass-card min-w-0 mt-5">
    <CardContent className="px-4 space-y-4">
      <div className="flex items-center gap-2">
        <h3 className="text-sm font-medium mr-auto">{zh ? "品牌标题" : "Brand title"}</h3>
        <input hidden ref={file} type="file" accept=".json,application/json" aria-label={zh ? "导入品牌样式" : "Import brand style"}
          onChange={e => { const f = e.target.files?.[0]; e.target.value = ""; if (f) void load(f); }} />
        <Button type="button" variant="outline" size="sm" className="text-xs" onClick={() => file.current?.click()}>
          <LuUpload />{zh ? "导入" : "Import"}</Button>
        {value && <Button type="button" variant="outline" size="sm" className="text-xs" onClick={download}>
          <LuDownload />{zh ? "导出" : "Export"}</Button>}
      </div>
      {error && <p role="alert" className="text-sm text-destructive">{zh
        ? "无法读取样式，请选择 HotClip 或 ClipForge 导出的品牌样式 JSON 文件。"
        : "Choose a brand style JSON file exported by HotClip or ClipForge."}</p>}
      <div className="grid grid-cols-2 xl:grid-cols-4 gap-2">
        {BRAND_PRESETS.map((preset, i) => <button type="button" key={preset.preset} aria-pressed={value?.preset === preset.preset}
          className="flex gap-1.5 items-center rounded-md border border-border/60 px-2 py-2 text-left text-xs aria-pressed:border-primary aria-pressed:bg-primary/10 hover:bg-muted/40"
          onClick={() => choose(preset)}>
          <span aria-hidden className="shrink-0 rounded-md px-1.5 py-1 font-semibold" style={{
            background: preset.title.backgroundColor, color: preset.title.color, borderRadius: Math.min(12, preset.title.radius / 4),
          }}>Aa</span>
          {zh ? labels[i] : preset.name}
        </button>)}
      </div>
      {value && line && <>
        <div className="flex items-center justify-between gap-2 text-xs">
          <span className="min-w-0 truncate">{value.name}</span>
          <button type="button" className="shrink-0 text-primary" onClick={() => choose()}>{zh ? "恢复原片标题" : "Use original titles"}</button>
        </div>
        <div className="grid gap-5 md:grid-cols-[minmax(0,1fr)_minmax(17rem,1fr)]">
          <div className="flex flex-col justify-center gap-3">
            <TitlePreview request={request} frame={frame} ratio={aspectRatio} />
            <p className="text-xs leading-relaxed text-muted-foreground">{zh
              ? "全程替换分镜标题。原画面里的字会保留，请避开叠字。"
              : "Replaces shot titles throughout the cut. Check for overlap with text in the footage."}</p>
          </div>
          <div className="min-w-0 space-y-3">
            <div className="flex gap-2">
              {(["title", "subtitle"] as const).map((field, i) => <button type="button" key={field} aria-pressed={key === field}
                className="flex-1 rounded-md py-1.5 text-xs bg-muted/40 aria-pressed:text-primary aria-pressed:bg-primary/15"
                onClick={() => setKey(field)}>{(zh ? ["主标题", "副标题"] : ["Title", "Subtitle"])[i]}</button>)}
            </div>
            <Input value={line.text} aria-label={zh ? "标题文字" : "Title text"}
              onChange={e => update({ text: [...e.target.value.replace(/[\p{Cc}\p{Cs}\u2028\u2029]/gu, "")].slice(0, 120).join("") })}
              placeholder={key === "title" ? brandTitle(value, project) : zh ? "留空隐藏" : "Leave blank to hide"} />
            <div className="flex gap-2">
              {alignments.map((align, i) => <button type="button" key={align} onClick={() => update({ align })} aria-pressed={line.align === align}
                className="flex-1 text-xs rounded-md border py-1.5 aria-pressed:border-primary aria-pressed:text-primary">
                {(zh ? ["居左", "居中", "居右"] : ["Left", "Center", "Right"])[i]}</button>)}
            </div>
            <div className="grid grid-cols-4 gap-2">
              {colors.map(([field, cn, en]) => <label key={field} className="text-xs text-center">
                <input type="color" className="block w-full h-8 cursor-pointer" value={line[field]}
                  onChange={e => update({ [field]: e.target.value.toUpperCase() })} />
                {zh ? cn + "颜色" : en + " color"}</label>)}
            </div>
            {controls.map(([field, cn, en, min, max]) => <label key={field} className="grid grid-cols-[6rem_1fr_3.5rem] items-center gap-2 text-xs">
              {zh ? cn : en}
              <input type="range" min={min} max={max} step={max === 1 ? 0.001 : 1} value={line[field]}
                className="w-full min-w-0 accent-primary" aria-label={zh ? cn : en}
                onChange={e => update(field === "strokeWidth" ? withStrokeWidth(line, Number(e.target.value)) : { [field]: Number(e.target.value) })} />
              <span className="text-right tabular-nums">{max === 1 ? +(line[field] * 100).toFixed(1) + "%" : line[field]}</span>
            </label>)}
            <label className="grid grid-cols-[6rem_1fr_3.5rem] items-center gap-2 text-xs">
              {zh ? "安全边距" : "Safe margin"}
              <input type="range" min={0} max={200} value={value.safeMargin} aria-label={zh ? "安全边距" : "Safe margin"}
                className="w-full min-w-0 accent-primary" onChange={e => onChange({ ...value, safeMargin: Number(e.target.value) })} />
              <span className="text-right tabular-nums">{value.safeMargin}</span>
            </label>
          </div>
        </div>
      </>}
    </CardContent>
  </Card>;
}
