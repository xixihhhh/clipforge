"use client";

import Link from "next/link";
import { useRef, useState, useSyncExternalStore } from "react";
import { ExampleCopy } from "./example-copy";
import { LuPlus } from "react-icons/lu";
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { coffeeShowcase, getExampleShowcase, getExampleTemplates, localShowcase } from "@/lib/examples";
import { shotsToVtt } from "@/lib/subtitle-export";
import type { Shot } from "@/lib/db/schema";
import { useT, useLocale } from "@/lib/i18n";

// Shot type labels (label uses a showcase-namespace i18n key, resolved per language)
const shotTypeLabels: Record<Shot["type"], { labelKey: string; color: string }> = {
  hook: { labelKey: "shotTypeHook", color: "bg-red-500/20 text-red-400" },
  pain_point: { labelKey: "shotTypePainPoint", color: "bg-orange-500/20 text-orange-400" },
  product_reveal: { labelKey: "shotTypeProductReveal", color: "bg-blue-500/20 text-blue-400" },
  demo: { labelKey: "shotTypeDemo", color: "bg-green-500/20 text-green-400" },
  social_proof: { labelKey: "shotTypeSocialProof", color: "bg-purple-500/20 text-purple-400" },
  cta: { labelKey: "shotTypeCta", color: "bg-amber-500/20 text-amber-400" },
};

function subscribe(listener: () => void) {
  window.addEventListener("hashchange", listener);
  return () => window.removeEventListener("hashchange", listener);
}

export default function ShowcasePage() {
  const t = useT("showcase");
  const locale = useLocale();
  const hash = useSyncExternalStore(subscribe, () => window.location.hash.slice(1), () => "coffee");
  const pack = hash === "saas" || hash === "podcast" || hash === "tissue" ? hash : "coffee";
  const coffee = pack === "coffee";
  const [editor, setEditor] = useState("");
  const editing = editor === pack;
  const player = useRef<HTMLVideoElement>(null);
  const sc = pack === "coffee" ? coffeeShowcase(locale) : pack === "tissue" ? getExampleShowcase(locale) : localShowcase(pack, locale);
  const wide = sc.aspectRatio === "16:9";
  const zh = locale === "zh";

  return (
    <div className="min-h-screen grid-bg">
      {/* Top navigation */}

      <main className="mx-auto max-w-5xl px-6 py-10">
        {/* Description */}
        <div className="mb-6 space-y-3">
          {!editing && <nav className="flex flex-wrap items-center gap-2" aria-label={zh ? "选择样片" : "Choose a sample"}>
            {[
              ["coffee", zh ? "冷萃咖啡" : "Cold brew"],
              ["saas", zh ? "SaaS 产品发布预告" : "SaaS product launch"],
              ["podcast", zh ? "播客金句竖屏卡" : "Podcast quote card"],
              ["tissue", zh ? "云柔抽纸" : "Tissues"],
            ].map(([id, label]) => (
              <Button key={id} variant={pack === id ? "default" : "outline"} size="sm" aria-pressed={pack === id}
                onClick={() => { setEditor(""); window.location.hash = id; }}>{label}</Button>
            ))}
          </nav>}
          <h1 className="text-2xl font-bold tracking-tight mb-2">{sc.title}</h1>
          {coffee ? <>
            <p className="text-sm text-muted-foreground">{zh
              ? "样片由 Seedance 2.5 生成。免费副本沿用四个镜头的节奏，字幕可改。人物动作和原声需另行生成，外部模型要自备密钥，按服务商报价确认后才提交。"
              : "The Seedance 2.5 sample used a paid model. The free copy keeps the pacing and editable captions. Generating actors, motion or speech separately requires your own provider key and cost confirmation."}</p>
            {!editing && <Button size="lg" className="brand-gradient text-white" onClick={() => setEditor(pack)}>
              {zh ? "用我的商品做这一版" : "Use my product in this version"}
            </Button>}
          </> : sc.pack ? <>
            <p className="text-sm text-muted-foreground">{zh
              ? "内置无声动画，可离线换图、改字幕并免费合成，无需密钥。另选 AI 生视频或配音时，服务商可能收费。"
              : "Remix the bundled silent animation, images and captions offline for free. No key required. Optional AI video or voice generation may cost money."}</p>
            {!editing && <div className="flex gap-2 flex-wrap">
              <Button size="lg" className="brand-gradient text-white" onClick={() => setEditor(pack)}>
                {zh ? "换图改字幕" : "Change image and captions"}
              </Button>
              <ExampleCopy key={sc.id + locale} sample={sc} quick />
            </div>}
          </> : <p className="text-sm text-muted-foreground">
            {t("introLead")}{t("introMeta", { style: sc.styleLabel, shots: sc.shots.length, duration: sc.totalDuration, resolution: sc.resolution, aspectRatio: sc.aspectRatio })}
            {t("introTail")}
          </p>}
        </div>

        {editing ? <ExampleCopy key={sc.id} sample={sc} onBack={() => setEditor("")} /> :
        <div className="grid grid-cols-1 lg:grid-cols-5 gap-8">
          {/* Left: finished video preview */}
          <div className={wide ? "lg:col-span-3" : "lg:col-span-2"}>
            <Card className="glass-card neon-glow overflow-hidden py-0">
              <CardContent className="p-0">
                <div className={"relative bg-black flex items-center justify-center " + (wide ? "aspect-video" : "aspect-[9/16]")}>
                  <video
                    ref={player}
                    key={sc.id + locale}
                    src={sc.videoUrl}
                    poster={sc.cover}
                    controls
                    playsInline
                    className="w-full h-full object-contain"
                  >
                    {sc.pack && !coffee && <track default kind="captions" srcLang={locale} label={zh ? "中文" : "English"}
                      src={"data:text/vtt;charset=utf-8," + encodeURIComponent(shotsToVtt(sc.shots))} />}
                  </video>
                </div>
                <div className="px-4 py-3 border-t border-border/30 flex items-center gap-3 text-xs text-muted-foreground">
                  <span>{sc.resolution}</span>
                  <span className="w-1 h-1 rounded-full bg-muted-foreground/30" />
                  <span>{sc.aspectRatio}</span>
                  <span className="w-1 h-1 rounded-full bg-muted-foreground/30" />
                  <span>{sc.totalDuration}s</span>
                  <span className="w-1 h-1 rounded-full bg-muted-foreground/30" />
                  <span>MP4</span>
                </div>
              </CardContent>
            </Card>
          </div>

          {/* Right: shot-by-shot script */}
          <div className={wide ? "lg:col-span-2" : "lg:col-span-3"}>
            <h2 className="text-base font-semibold mb-4">{coffee ? (zh ? "四镜结构与示例字幕" : "Shot structure and example captions") : t("scriptTitle")}</h2>
            <div className="space-y-3">
              {sc.shots.map((shot, idx) => {
                // Pure cumulative time calculation — avoids mutating outer variables during render
                const start = sc.shots.slice(0, idx).reduce((s, sh) => s + sh.duration, 0);
                const end = start + shot.duration;
                const meta = shotTypeLabels[shot.type];
                return (
                  <div key={shot.shotId} className="rounded-lg border border-border/50 bg-muted/10 p-4">
                    <div className="flex items-center gap-2 mb-2">
                      <span className="text-xs font-mono text-muted-foreground">{String(idx + 1).padStart(2, "0")}</span>
                      <Badge className={`${meta.color} border-0 text-[10px]`}>{t(meta.labelKey)}</Badge>
                      <button type="button" className="font-mono text-xs underline underline-offset-4" onClick={() => {
                        if (player.current) { player.current.pause(); player.current.currentTime = start; }
                      }}>{Number(start.toFixed(2))}–{Number(end.toFixed(2))}s</button>
                      <span className="text-xs text-muted-foreground ml-auto">{shot.camera}</span>
                    </div>
                    <p className="text-sm mb-1">{shot.description}</p>
                    {shot.voiceover && (
                      <p className="text-xs text-muted-foreground">🎙 {shot.voiceover}</p>
                    )}
                  </div>
                );
              })}
            </div>
          </div>
        </div>}

        {!editing && <>
        {/* Reference script structures */}
        <div className="mt-12">
          <div className="flex items-center gap-2 mb-1">
            <h2 className="text-base font-semibold">{t("templatesTitle")}</h2>
            <Badge variant="secondary" className="text-[10px]">{t("templatesBadge")}</Badge>
          </div>
          <p className="text-xs text-muted-foreground mb-4">{t("templatesDesc")}</p>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            {getExampleTemplates(locale).map((tpl) => (
              <Card key={tpl.id} className="glass-card">
                <CardContent className="p-4">
                  <div className="flex items-center justify-between mb-2">
                    <h3 className="text-sm font-medium">{tpl.name}</h3>
                    <Badge variant="secondary" className="text-[10px]">{tpl.styleLabel}</Badge>
                  </div>
                  <p className="text-xs text-muted-foreground mb-3 leading-relaxed">{tpl.description}</p>
                  <div className="flex flex-wrap gap-1">
                    {tpl.shots.map((s) => (
                      <Badge key={s.shotId} className={`${shotTypeLabels[s.type].color} border-0 text-[10px]`}>
                        {t(shotTypeLabels[s.type].labelKey)}
                      </Badge>
                    ))}
                  </div>
                  <p className="text-[11px] text-muted-foreground mt-2">{t("templateShotsMeta", { shots: tpl.shots.length, duration: tpl.totalDuration })}</p>
                </CardContent>
              </Card>
            ))}
          </div>
        </div>

        {/* Bottom CTA */}
        <div className="mt-12 flex justify-center">
          <Link href="/project/new">
            <Button size="lg" className="brand-gradient text-white px-10">
              <LuPlus className="w-5 h-5 mr-2" />
              {t("bottomCta")}
            </Button>
          </Link>
        </div>
        </>}
      </main>
    </div>
  );
}
