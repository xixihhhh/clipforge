"use client";

import { useMemo, useState } from "react";
import {
  LuCircleCheck,
  LuCircleX,
  LuLock,
  LuPlay,
  LuShieldAlert,
  LuShieldCheck,
  LuTriangleAlert,
} from "react-icons/lu";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useLocale } from "@/lib/i18n";
import {
  listProviderSandboxProfiles,
  runProviderSandboxCheck,
  type ProviderSandboxCheckResult,
} from "@/lib/provider-sandbox";
import type { GenerationMode, ModelLifecycle } from "@/lib/providers/types";

function lifecycleMeta(lifecycle: ModelLifecycle | undefined, isZh: boolean): {
  label: string;
  className: string;
  key: ModelLifecycle;
} {
  if (lifecycle === "deprecated") {
    return {
      key: "deprecated",
      label: isZh ? "已停服" : "deprecated",
      className: "border-destructive/50 bg-destructive/15 text-destructive",
    };
  }
  if (lifecycle === "legacy") {
    return {
      key: "legacy",
      label: isZh ? "旧版" : "legacy",
      className: "border-amber-500/40 bg-amber-500/15 text-amber-500",
    };
  }
  return {
    key: "active",
    label: isZh ? "一线" : "active",
    className: "border-emerald-500/40 bg-emerald-500/15 text-emerald-500",
  };
}

export function ProviderSandboxPanel() {
  const locale = useLocale();
  const isZh = locale !== "en";
  const profiles = useMemo(() => listProviderSandboxProfiles(), []);

  const [providerId, setProviderId] = useState(profiles[0]?.id ?? "lxmone");
  const activeProfile = profiles.find((p) => p.id === providerId) ?? profiles[0];

  const [modelId, setModelId] = useState(activeProfile.models[2]?.id ?? activeProfile.models[0]?.id ?? "");
  const activeModel = activeProfile.models.find((m) => m.id === modelId) ?? activeProfile.models[0];

  const [mode, setMode] = useState<GenerationMode>(activeModel?.modes[0] ?? "text-to-video");
  const [prompt, setPrompt] = useState("Sunlit ceramic coffee dripper on minimalist oak counter, smooth tracking shot");
  const [durationSec, setDurationSec] = useState("5");
  const [width, setWidth] = useState("720");
  const [height, setHeight] = useState("1280");
  const [audioEnabled, setAudioEnabled] = useState(true);
  const [customBaseUrl, setCustomBaseUrl] = useState("");
  const [firstFrameUrl, setFirstFrameUrl] = useState("");
  const [idempotencyKey, setIdempotencyKey] = useState("");
  const [result, setResult] = useState<ProviderSandboxCheckResult | null>(null);

  const handleProviderChange = (nextProviderId: string) => {
    setProviderId(nextProviderId);
    const nextProfile = profiles.find((p) => p.id === nextProviderId) ?? profiles[0];
    const nextModel = nextProfile.models.find((m) => m.mediaType === "video") ?? nextProfile.models[0];
    if (nextModel) {
      setModelId(nextModel.id);
      setMode(nextModel.modes[0] ?? "text-to-video");
      if (nextModel.defaultSeconds) setDurationSec(String(nextModel.defaultSeconds));
    }
    setCustomBaseUrl("");
    setResult(null);
  };

  const handleModelChange = (nextModelId: string) => {
    setModelId(nextModelId);
    const nextModel = activeProfile.models.find((m) => m.id === nextModelId);
    if (nextModel) {
      setMode(nextModel.modes[0] ?? "text-to-video");
      if (nextModel.defaultSeconds) setDurationSec(String(nextModel.defaultSeconds));
    }
    setResult(null);
  };

  const runDryCheck = () => {
    if (!activeModel) return;
    const output = runProviderSandboxCheck({
      providerId: activeProfile.id,
      mediaType: activeModel.mediaType,
      modelId: activeModel.id,
      mode,
      prompt,
      ...(activeModel.mediaType === "video" ? { durationSec: Number(durationSec) } : {}),
      width: Number(width) || undefined,
      height: Number(height) || undefined,
      ...(activeModel.mediaType === "video" && activeModel.audioMode !== "none" ? { audioEnabled } : {}),
      ...(firstFrameUrl.trim() ? { firstFrameUrl: firstFrameUrl.trim() } : {}),
      ...(customBaseUrl.trim() ? { customBaseUrl: customBaseUrl.trim() } : {}),
      ...(idempotencyKey.trim() ? { idempotencyKey: idempotencyKey.trim() } : {}),
    });
    setResult(output);
  };

  return (
    <div className="space-y-6" data-testid="provider-sandbox-panel">
      {/* Section 1: Provider Security & Capability Matrix */}
      <Card className="glass-card">
        <CardContent className="p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <LuShieldCheck className="size-4 text-primary shrink-0" />
              <h2 className="text-sm font-semibold">
                {isZh ? "供应商安全策略与能力矩阵（100% 离线）" : "Provider Security & Capability Matrix (100% Offline)"}
              </h2>
            </div>
            <Badge variant="secondary" className="text-[11px] font-mono bg-emerald-500/15 text-emerald-500">
              {isZh ? "0 网络请求 · $0.00 扣费" : "0 Network Calls · $0.00 Spend"}
            </Badge>
          </div>

          <p className="text-xs text-muted-foreground leading-relaxed">
            {isZh
              ? "基于 OpenAIMediaProvider 统一安全基座，集中核对各供应商固定域名锁、重定向认证剥离、幂等键保护与模型参数边界。"
              : "Inspect fixed-host domain locks, redirect auth-stripping, billing idempotency protection, and model parameter ranges across providers completely offline."}
          </p>

          <div className="grid grid-cols-1 gap-3">
            {profiles.map((p) => (
              <div
                key={p.id}
                className={`rounded-xl border p-3.5 space-y-2 transition-colors ${
                  p.id === activeProfile.id ? "border-primary/50 bg-primary/5" : "border-border/50 bg-muted/10"
                }`}
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-2 min-w-0">
                    <span className="text-sm font-semibold">{p.displayName}</span>
                    {p.fixedHostLock ? (
                      <Badge variant="outline" className="text-[10px] text-emerald-500 border-emerald-500/40">
                        <LuLock className="size-2.5 mr-1" />
                        {isZh ? "固定域名锁" : "Fixed-Host Lock"}
                      </Badge>
                    ) : (
                      <Badge variant="outline" className="text-[10px]">
                        {p.hostPolicy}
                      </Badge>
                    )}
                    {p.idempotency.idempotencyKeyHeader && (
                      <Badge variant="secondary" className="text-[10px] font-mono">
                        Idempotency-Key
                      </Badge>
                    )}
                    <Badge variant="secondary" className="text-[10px]">
                      {isZh ? "POST 零重试" : "No POST Retry"}
                    </Badge>
                  </div>
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    className="h-7 text-xs shrink-0"
                    onClick={() => handleProviderChange(p.id)}
                  >
                    {isZh ? "选入预检器" : "Select in Sandbox"}
                  </Button>
                </div>

                <div className="text-[11px] font-mono text-muted-foreground break-all">
                  {isZh ? "端点策略：" : "Endpoint: "}
                  {p.pinnedBaseUrl}
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-[11px] text-muted-foreground">
                  <p className="break-words">
                    <span className="font-medium text-foreground/80">{isZh ? "重定向剥离：" : "Redirects: "}</span>
                    {isZh ? p.redirectPolicy.summary.zh : p.redirectPolicy.summary.en}
                  </p>
                  <p className="break-words">
                    <span className="font-medium text-foreground/80">{isZh ? "幂等防重：" : "Idempotency: "}</span>
                    {isZh ? p.idempotency.summary.zh : p.idempotency.summary.en}
                  </p>
                </div>

                <div className="flex flex-wrap gap-1.5 pt-1">
                  {p.models.map((m) => {
                    const lc = lifecycleMeta(m.lifecycle, isZh);
                    return (
                      <span
                        key={m.id}
                        data-lifecycle={lc.key}
                        className="inline-flex flex-wrap items-center gap-1 rounded-md border border-border/50 bg-background/60 px-2 py-0.5 text-[11px] font-mono text-muted-foreground max-w-full break-all"
                      >
                        <span
                          className={`rounded px-1 py-0 text-[9px] font-sans font-medium border ${lc.className}`}
                        >
                          {lc.label}
                        </span>
                        <span>
                          {m.id}
                          {m.minSeconds !== undefined && m.maxSeconds !== undefined
                            ? ` (${m.minSeconds}-${m.maxSeconds}s · ${m.resolutions.join("/")}${m.fps ? ` · ${m.fps}fps` : ""})`
                            : ` (${m.maxRefImages > 0 ? `≤${m.maxRefImages} ref` : "t2i"})`}
                        </span>
                      </span>
                    );
                  })}
                </div>
              </div>
            ))}
          </div>
        </CardContent>
      </Card>

      {/* Section 2: Interactive Zero-Spend Offline Preflight Dry-Run */}
      <Card className="glass-card">
        <CardContent className="p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="text-sm font-semibold">
              {isZh ? "离线参数校验与域名锁试跑（Zero-Spend Sandbox）" : "Offline Parameter & Domain-Lock Preflight"}
            </h3>
            <Button
              type="button"
              size="sm"
              className="brand-gradient text-white h-8 text-xs"
              onClick={runDryCheck}
              data-testid="run-sandbox-preflight-btn"
            >
              <LuPlay className="size-3.5 mr-1.5" />
              {isZh ? "离线试跑预检（不发请求）" : "Run Offline Preflight ($0)"}
            </Button>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
            <div>
              <Label className="text-xs text-muted-foreground mb-1 block">{isZh ? "供应商" : "Provider"}</Label>
              <select
                value={activeProfile.id}
                onChange={(e) => handleProviderChange(e.target.value)}
                className="w-full rounded-md border border-border/60 bg-background px-2.5 py-2 text-xs"
                data-testid="sandbox-provider-select"
              >
                {profiles.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.displayName}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <Label className="text-xs text-muted-foreground mb-1 block">{isZh ? "模型" : "Model"}</Label>
              <select
                value={activeModel?.id ?? ""}
                onChange={(e) => handleModelChange(e.target.value)}
                className="w-full rounded-md border border-border/60 bg-background px-2.5 py-2 text-xs"
                data-testid="sandbox-model-select"
              >
                {activeProfile.models.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.name} ({m.mediaType})
                  </option>
                ))}
              </select>
            </div>
            <div>
              <Label className="text-xs text-muted-foreground mb-1 block">{isZh ? "生成模式" : "Mode"}</Label>
              <select
                value={mode}
                onChange={(e) => setMode(e.target.value as GenerationMode)}
                className="w-full rounded-md border border-border/60 bg-background px-2.5 py-2 text-xs"
              >
                {(activeModel?.modes ?? ["text-to-video"]).map((m) => (
                  <option key={m} value={m}>
                    {m}
                  </option>
                ))}
              </select>
            </div>
          </div>

          {activeModel && (
            <div className="rounded-lg border border-border/40 bg-muted/10 px-3 py-2 text-[11px] text-muted-foreground space-y-1">
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                {(() => {
                  const lc = lifecycleMeta(activeModel.lifecycle, isZh);
                  return (
                    <Badge
                      variant="outline"
                      data-testid="sandbox-active-model-lifecycle"
                      data-lifecycle={lc.key}
                      className={`text-[10px] ${lc.className}`}
                    >
                      {lc.label}
                      {activeModel.asOf ? ` · asOf ${activeModel.asOf}` : ""}
                    </Badge>
                  );
                })()}
                <span>
                  {isZh ? "分辨率：" : "Resolutions: "}
                  <strong className="text-foreground">{activeModel.resolutions.join(", ")}</strong>
                </span>
                {activeModel.fps && (
                  <span>
                    FPS: <strong className="text-foreground">{activeModel.fps}</strong>
                  </span>
                )}
                <span>
                  {isZh ? "画幅：" : "Ratios: "}
                  <strong className="text-foreground">{activeModel.aspectRatios.join(", ")}</strong>
                </span>
                {activeModel.minSeconds !== undefined && (
                  <span>
                    {isZh ? "时长范围：" : "Duration: "}
                    <strong className="text-foreground">
                      {activeModel.minSeconds}–{activeModel.maxSeconds}s
                    </strong>
                  </span>
                )}
                <span>
                  {isZh ? "参考上限：" : "Max refs: "}
                  <strong className="text-foreground">
                    {activeModel.maxRefVideos > 0 || activeModel.maxRefAudios > 0
                      ? `${activeModel.maxRefImages} img / ${activeModel.maxRefVideos} vid / ${activeModel.maxRefAudios} aud (≤${activeModel.maxRefTotal})`
                      : `${activeModel.maxRefImages} img`}
                  </strong>
                </span>
                <span>
                  Base64: <strong className="text-foreground">{activeModel.allowsBase64Images ? "Yes" : "HTTPS only"}</strong>
                </span>
                <span>
                  {isZh ? "音频：" : "Audio: "}
                  <strong className="text-foreground">{activeModel.audioMode}</strong>
                </span>
              </div>
              <p className="break-words">{isZh ? activeModel.notes.zh : activeModel.notes.en}</p>
              {activeModel.deprecationNote && (
                <p className="text-destructive break-words">
                  {isZh ? activeModel.deprecationNote.zh : activeModel.deprecationNote.en}
                </p>
              )}
              {activeModel.replacementModelId && (
                <p className="font-mono text-[10px] text-foreground/80 break-all">
                  {isZh ? "推荐替代模型：" : "Recommended replacement: "}
                  {activeModel.replacementModelId}
                </p>
              )}
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
            <div className="sm:col-span-2">
              <Label className="text-xs text-muted-foreground mb-1 block">{isZh ? "测试提示词" : "Test Prompt"}</Label>
              <Input
                value={prompt}
                onChange={(e) => setPrompt(e.target.value)}
                className="text-xs"
                placeholder={isZh ? "输入任意提示词验证载荷编译" : "Enter prompt to compile payload offline"}
              />
            </div>

            {activeModel?.mediaType === "video" && (
              <div>
                <Label className="text-xs text-muted-foreground mb-1 block">{isZh ? "时长（秒）" : "Duration (sec)"}</Label>
                <Input
                  type="number"
                  value={durationSec}
                  onChange={(e) => setDurationSec(e.target.value)}
                  className="text-xs font-mono"
                  data-testid="sandbox-duration-input"
                />
              </div>
            )}

            <div className="grid grid-cols-2 gap-2">
              <div>
                <Label className="text-xs text-muted-foreground mb-1 block">{isZh ? "宽 px" : "Width px"}</Label>
                <Input type="number" value={width} onChange={(e) => setWidth(e.target.value)} className="text-xs font-mono" />
              </div>
              <div>
                <Label className="text-xs text-muted-foreground mb-1 block">{isZh ? "高 px" : "Height px"}</Label>
                <Input type="number" value={height} onChange={(e) => setHeight(e.target.value)} className="text-xs font-mono" />
              </div>
            </div>

            <div>
              <Label className="text-xs text-muted-foreground mb-1 block">
                {isZh ? "自定义 Base URL 测试（验证域名锁/SSRF 拦截）" : "Test Custom Base URL (Domain Lock / SSRF test)"}
              </Label>
              <Input
                value={customBaseUrl}
                onChange={(e) => setCustomBaseUrl(e.target.value)}
                placeholder={activeProfile.pinnedBaseUrl}
                className="text-xs font-mono"
                data-testid="sandbox-custom-url-input"
              />
            </div>

            <div>
              <Label className="text-xs text-muted-foreground mb-1 block">
                {isZh ? "首帧/参考图链接（选填，测试 HTTPS/Base64 约束）" : "First Frame / Ref URL (optional HTTPS/Base64 check)"}
              </Label>
              <Input
                value={firstFrameUrl}
                onChange={(e) => setFirstFrameUrl(e.target.value)}
                placeholder="https://example.com/product.jpg"
                className="text-xs font-mono"
              />
            </div>

            <div>
              <Label className="text-xs text-muted-foreground mb-1 block">
                {isZh ? "幂等键 Idempotency-Key（留空自动生成）" : "Idempotency-Key (auto-generated if empty)"}
              </Label>
              <Input
                value={idempotencyKey}
                onChange={(e) => setIdempotencyKey(e.target.value)}
                placeholder="dryrun-..."
                className="text-xs font-mono"
              />
            </div>

            {activeModel?.mediaType === "video" && activeModel.audioMode !== "none" && (
              <div className="flex items-end pb-2">
                <label className="flex items-center gap-2 text-xs text-muted-foreground cursor-pointer select-none">
                  <input
                    type="checkbox"
                    className="accent-primary"
                    checked={audioEnabled}
                    onChange={(e) => setAudioEnabled(e.target.checked)}
                  />
                  {isZh ? "生成音频 (generate_audio)" : "Generate audio (generate_audio)"}
                </label>
              </div>
            )}
          </div>

          {result && (
            <div className="space-y-3 pt-2" data-testid="sandbox-preflight-result">
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border/50 bg-muted/15 px-3.5 py-2.5 text-xs">
                <div className="flex items-center gap-2 min-w-0">
                  {result.ok ? (
                    <LuCircleCheck className="size-4 text-emerald-500 shrink-0" />
                  ) : (
                    <LuShieldAlert className="size-4 text-destructive shrink-0" />
                  )}
                  <span className="font-medium break-words">
                    {result.ok
                      ? isZh
                        ? "离线预检通过 — 载荷合法，安全防护已就绪"
                        : "Offline Preflight PASS — payload valid & guards verified"
                      : isZh
                        ? result.errorMessage?.zh || "预检拦截"
                        : result.errorMessage?.en || "Preflight blocked"}
                  </span>
                </div>
                <Badge variant="secondary" className="font-mono text-[10px] shrink-0">
                  net:{result.networkCalls} · ${result.estimatedSpendUsd} · {result.previewFingerprint.slice(0, 12)}
                </Badge>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                {result.checks.map((c) => (
                  <div key={c.id} className="rounded-lg border border-border/40 bg-background/40 p-2.5 text-xs space-y-1">
                    <div className="flex items-center gap-1.5 font-medium">
                      {c.status === "pass" ? (
                        <LuCircleCheck className="size-3.5 text-emerald-500 shrink-0" />
                      ) : c.status === "warn" ? (
                        <LuTriangleAlert className="size-3.5 text-amber-500 shrink-0" />
                      ) : (
                        <LuCircleX className="size-3.5 text-destructive shrink-0" />
                      )}
                      <span>{isZh ? c.title.zh : c.title.en}</span>
                    </div>
                    <p className="text-[11px] text-muted-foreground break-words">
                      {isZh ? c.detail.zh : c.detail.en}
                    </p>
                  </div>
                ))}
              </div>

              {result.compiledPayload && (
                <div className="space-y-1">
                  <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-muted-foreground">
                    <span>{isZh ? "离线编译出的精确请求载荷（未发送）" : "Compiled Request Payload (Offline Preview)"}</span>
                    <span className="font-mono">Idempotency-Key: {result.idempotencyKey}</span>
                  </div>
                  <pre className="rounded-lg border border-border/40 bg-background/70 p-3 text-[11px] font-mono overflow-x-auto max-h-60">
                    {JSON.stringify(
                      {
                        endpoint: result.effectiveEndpoint,
                        redirect: "error",
                        idempotencyKey: result.idempotencyKey,
                        body: result.compiledPayload,
                      },
                      null,
                      2,
                    )}
                  </pre>
                </div>
              )}
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
