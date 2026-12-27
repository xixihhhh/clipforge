"use client";

import Link from "next/link";
import { useRef, useState } from "react";
import { CoffeeCopy } from "./coffee-copy";
import { LuPlus } from "react-icons/lu";
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { coffeeShowcase, getExampleShowcase, getExampleTemplates } from "@/lib/examples";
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

export default function ShowcasePage() {
  const t = useT("showcase");
  const locale = useLocale();
  const [coffee, setCoffee] = useState(true);
  const [editing, setEditing] = useState(false);
  const player = useRef<HTMLVideoElement>(null);
  const sc = coffee ? coffeeShowcase(locale) : getExampleShowcase(locale);
  const zh = locale === "zh";

  return (
    <div className="min-h-screen grid-bg">
      {/* Top navigation */}

      <main className="mx-auto max-w-5xl px-6 py-10">
        {/* Description */}
        <div className="mb-6 space-y-3">
          {!editing && <div className="flex items-center gap-2">
            <Button variant={coffee ? "default" : "outline"} size="sm" aria-pressed={coffee} onClick={() => setCoffee(true)}>
              {zh ? "冷萃咖啡" : "Cold brew"}
            </Button>
            <Button variant={!coffee ? "default" : "outline"} size="sm" aria-pressed={!coffee} onClick={() => setCoffee(false)}>
              {zh ? "云柔抽纸" : "Tissues"}
            </Button>
          </div>}
          <h1 className="text-2xl font-bold tracking-tight mb-2">{sc.title}</h1>
          {coffee ? <>
            <p className="text-sm text-muted-foreground">{zh
              ? "样片由 Seedance 2.5 生成。免费副本沿用四个镜头的节奏，字幕可改。人物动作和原声需另行生成，外部模型要自备密钥，按服务商报价确认后才提交。"
              : "The Seedance 2.5 sample used a paid model. The free copy keeps the pacing and editable captions. Generating actors, motion or speech separately requires your own provider key and cost confirmation."}</p>
            {!editing && <Button size="lg" className="brand-gradient text-white" onClick={() => setEditing(true)}>
              {zh ? "用我的商品做这一版" : "Use my product in this version"}
            </Button>}
          </> : <p className="text-sm text-muted-foreground">
            {t("introLead")}{t("introMeta", { style: sc.styleLabel, shots: sc.shots.length, duration: sc.totalDuration, resolution: sc.resolution, aspectRatio: sc.aspectRatio })}
            {t("introTail")}
          </p>}
        </div>

        {editing ? <CoffeeCopy sample={sc} onBack={() => setEditing(false)} /> :
        <div className="grid grid-cols-1 lg:grid-cols-5 gap-8">
          {/* Left: finished video preview */}
          <div className="lg:col-span-2">
            <Card className="glass-card neon-glow overflow-hidden">
              <CardContent className="p-0">
                <div className="relative aspect-[9/16] bg-black flex items-center justify-center">
                  <video
                    ref={player}
                    key={sc.id}
                    src={sc.videoUrl}
                    poster={sc.cover}
                    controls
                    playsInline
                    className="w-full h-full object-contain"
                  />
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
          <div className="lg:col-span-3">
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
      </main>
    </div>
  );
}
