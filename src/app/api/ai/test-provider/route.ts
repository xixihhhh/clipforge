import { NextRequest, NextResponse } from "next/server";
import { isExplicitlyAllowedRelayHost } from "@/lib/providers/relay-host";
import { assertPublicUrl } from "@/lib/ssrf-guard";
import { probeVideoRelayEndpoint } from "@/lib/providers/relay-probe";
import { errText } from "@/lib/api-error";
import { normalizeChatBase } from "@/lib/llm-models";
import { LXMONE_BASE_URL } from "@/lib/lxmone-models";
import { OPENROUTER_BASE_URL, openRouterHeaders } from "@/lib/openrouter-headers";
import { assertLocalVideoHostAllowed, inferLocalVideoBackend } from "@/lib/providers/local-video";

/**
 * AI 平台 Key 连通性校验（生图/生视频平台）。
 * 各平台用最便宜的「鉴权先过」端点探针：
 * - 2xx → ok（Key 有效）
 * - 401/403 → invalid（Key 无效）
 * - 其它(404/400/5xx/网络) → unknown（无法判定，可直接试生成）
 * 走服务端发起，绕开浏览器 CORS；只读探针，不产生计费生成。
 */

const DEFAULT_BASE: Record<string, string> = {
  "atlas-cloud": "https://api.atlascloud.ai/api/v1",
  "fal-ai": "https://queue.fal.run",
  replicate: "https://api.replicate.com/v1",
  volcengine: "https://ark.cn-beijing.volces.com/api/v3",
  alibaba: "https://dashscope.aliyuncs.com/api/v1",
  siliconflow: "https://api.siliconflow.cn/v1",
  openai: "https://api.openai.com/v1",
  imagineart: "https://api.imagine.art/v1",
  lxmone: LXMONE_BASE_URL,
};

type Probe = { url: string; headers: Record<string, string>; authFirst?: boolean; method?: "GET" | "POST"; body?: string };

function buildProbe(name: string, apiKey: string, baseUrl?: string): Probe {
  // The catalog is public. Only the private /key endpoint proves authentication.
  if (name === "openrouter") return {
    url: OPENROUTER_BASE_URL + "/key",
    headers: { ...openRouterHeaders(OPENROUTER_BASE_URL), Authorization: "Bearer " + apiKey },
  };
  // ImagineArt and lxmone.xyz keys only ever go to their fixed official hosts; ignore any custom baseUrl.
  // Their GET /models endpoints return 401 for an invalid key, so the default probe below works.
  const rawBase = (name === "imagineart" || name === "lxmone" ? DEFAULT_BASE[name] : baseUrl || DEFAULT_BASE[name] || "").replace(/\/+$/, "");
  const base = name === "openai" ? rawBase.replace(/\/(video\/generations|videos)$/, "") : rawBase;
  if (name === "fal-ai") {
    // fal 先校验鉴权再解析 request id：到达 404/422 即说明 Key 有效
    return {
      url: `${base}/fal-ai/flux/requests/00000000-0000-0000-0000-000000000000/status`,
      headers: { Authorization: `Key ${apiKey}` },
      authFirst: true,
    };
  }
  if (name === "replicate") {
    return { url: `${base}/account`, headers: { Authorization: `Bearer ${apiKey}` } };
  }
  if (name === "alibaba") {
    // dashscope 原生无 /models，用 OpenAI 兼容模式的 /models 验 Key
    return { url: `https://dashscope.aliyuncs.com/compatible-mode/v1/models`, headers: { Authorization: `Bearer ${apiKey}` } };
  }
  if (name === "atlas-cloud") {
    // Atlas 的 GET /models 是公开模型目录，无效 Key 也返回 2xx（会误判为有效）。
    // Atlas 没有 /account、/me、/usage 这类只读鉴权端点，只能用 OpenAI 兼容的 chat/completions 做鉴权探针：
    // 选最便宜的聊天模型 + max_tokens:1，仅靠 401/403 判无效，2xx 即鉴权通过；成本/时延可忽略。
    // 必须打聊天网关 /v1：素材网关 /api/v1 上的 chat/completions 对有效 Key 也只回 404，
    // 于是「有效」被降级成「无法判定」，Key 明明能用却从来没被确认过（issue #24）。
    return {
      url: `${normalizeChatBase(base)}/chat/completions`,
      headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json" },
      method: "POST",
      body: JSON.stringify({
        // non-thinking flash tier: a thinking model can burn reasoning tokens even at max_tokens:1
        model: "deepseek-ai/deepseek-v4-flash",
        messages: [{ role: "user", content: "hi" }],
        max_tokens: 1,
      }),
    };
  }
  // siliconflow / volcengine / 自定义 OpenAI 兼容：GET /models
  return { url: `${base}/models`, headers: { Authorization: `Bearer ${apiKey}` } };
}

export async function POST(req: NextRequest) {
  let body: { name?: string; apiKey?: string; baseUrl?: string; backend?: string; allowLan?: boolean; allowRemoteHost?: boolean } = {};
  try {
    body = await req.json();
  } catch {
    /* 空 body */
  }
  const { name, apiKey, baseUrl, backend, allowLan, allowRemoteHost } = body;

  // Local zero-API-cost video server (ComfyUI / LTX-2.5 / FreeVideo):
  // API key is optional; baseUrl is mandatory and strictly validated against metadata/SSRF hosts.
  if (name === "local-video") {
    let normalizedBaseUrl: string;
    try {
      ({ normalizedBaseUrl } = assertLocalVideoHostAllowed(baseUrl, { allowLan, allowRemoteHost }));
    } catch (error) {
      return NextResponse.json(
        { status: "invalid", message: error instanceof Error ? error.message : "无效的本地视频服务地址" },
        { status: 400 }
      );
    }

    const detected = inferLocalVideoBackend(normalizedBaseUrl, { backend });
    const authHeaders: Record<string, string> = apiKey?.trim()
      ? { Authorization: `Bearer ${apiKey.trim()}` }
      : {};
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 10000);
    try {
      if (detected === "comfyui") {
        const res = await fetch(`${normalizedBaseUrl}/system_stats`, {
          method: "GET",
          headers: authHeaders,
          redirect: "error",
          signal: controller.signal,
        });
        if (res.status === 401 || res.status === 403) {
          return NextResponse.json({ status: "invalid", message: "本地服务鉴权失败（Token 无效或无权限）", backend: "comfyui" });
        }
        if (res.ok) {
          return NextResponse.json({ status: "ok", message: "ComfyUI 本地服务连接正常", backend: "comfyui" });
        }
        if (res.status === 404) {
          // Server may be an OpenAI-compatible local video endpoint without /v1 suffix in baseUrl
          const fallback = await fetch(`${normalizedBaseUrl}/v1/models`, {
            method: "GET",
            headers: authHeaders,
            redirect: "error",
            signal: controller.signal,
          });
          if (fallback.status === 401 || fallback.status === 403) {
            return NextResponse.json({ status: "invalid", message: "本地服务鉴权失败（Token 无效或无权限）", backend: "openai-local" });
          }
          if (fallback.ok) {
            return NextResponse.json({ status: "ok", message: "本地 OpenAI 兼容视频服务连接正常", backend: "openai-local" });
          }
        }
        return NextResponse.json({
          status: "unknown",
          message: `无法判定（HTTP ${res.status}），请确认 ComfyUI 或本地视频服务已启动`,
          backend: "comfyui",
        });
      }

      if (detected === "wangp") {
        const root = normalizedBaseUrl.replace(/\/api\/v1\/generate$|\/wangp$/, "");
        const res = await fetch(`${root}/api/v1/health`, {
          method: "GET",
          headers: authHeaders,
          redirect: "error",
          signal: controller.signal,
        });
        if (res.status === 401 || res.status === 403) {
          return NextResponse.json({ status: "invalid", message: "本地服务鉴权失败（Token 无效或无权限）", backend: "wangp" });
        }
        if (res.ok) {
          return NextResponse.json({ status: "ok", message: "WanGP 本地视频服务连接正常", backend: "wangp" });
        }
        return NextResponse.json({
          status: "unknown",
          message: `无法判定（HTTP ${res.status}），请确认 WanGP 服务已启动`,
          backend: "wangp",
        });
      }

      const root = normalizedBaseUrl.replace(/\/v1(?:\/(?:video\/generations|videos))?$|\/(?:video\/generations|videos)$/, "");
      const res = await fetch(`${root}/v1/models`, {
        method: "GET",
        headers: authHeaders,
        redirect: "error",
        signal: controller.signal,
      });
      if (res.status === 401 || res.status === 403) {
        return NextResponse.json({ status: "invalid", message: "本地服务鉴权失败（Token 无效或无权限）", backend: "openai-local" });
      }
      if (res.ok) {
        return NextResponse.json({ status: "ok", message: "本地 OpenAI 兼容视频服务连接正常", backend: "openai-local" });
      }
      return NextResponse.json({
        status: "unknown",
        message: `无法判定（HTTP ${res.status}），可直接试生成`,
        backend: "openai-local",
      });
    } catch (e) {
      const aborted = e instanceof Error && e.name === "AbortError";
      return NextResponse.json({
        status: "unknown",
        message: aborted ? "连接本地服务超时，请确认服务已启动" : "无法连接本地服务，请确认地址与端口正确",
        backend: detected,
      });
    } finally {
      clearTimeout(timer);
    }
  }

  if (!name || !apiKey) {
    return NextResponse.json({ status: "unknown", message: "缺少平台或 Key" }, { status: 400 });
  }

  if (name === "muxgate" || (name === "openai" && baseUrl && !/^https:\/\/api\.openai\.com\/v1\/?$/i.test(baseUrl))) {
    try {
      const url = new URL(baseUrl || "");
      if (!isExplicitlyAllowedRelayHost(url.hostname)) {
        if (url.protocol !== "https:") throw new Error();
        await assertPublicUrl(url.href);
      }
      const result = await probeVideoRelayEndpoint({ baseUrl: url.href, apiKey, timeoutMs: 4000 });
      const invalid = result.authStatus === "invalid";
      const listed = result.capabilities.models === "models_listed";
      const message = invalid ? errText(req, "密钥无效或无权限", "Key rejected") :
        listed ? errText(req, "可读取模型列表，视频创建、查询和下载尚未验证。", "Models listed. Video creation, status and download remain unverified.") :
        errText(req, "未读到模型列表，请检查网关地址和权限。", "No catalog found. Check your gateway URL and permissions.");
      return NextResponse.json({ ...result, status: invalid ? "invalid" : "unknown", message });
    } catch {
      return NextResponse.json({ status: "unknown", message: errText(req, "请检查网关地址和允许列表", "Check the gateway URL and allowlist") });
    }
  }
  const probe = buildProbe(name, apiKey, baseUrl);
  const strictProbe = name === "openrouter" || name === "lxmone";
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 10000);
  try {
    const r = await fetch(probe.url, { method: probe.method ?? "GET", headers: probe.headers, body: probe.body, signal: controller.signal,
      ...(strictProbe && { redirect: "error" as const, cache: "no-store" as const }) });
    if (strictProbe && (r.status === 401 || r.status === 403)) {
      return NextResponse.json({ status: "invalid", message: errText(req, "密钥无效或无权限", "Key rejected or missing permissions") }, { status: r.status });
    }
    if (name === "volcengine") {
      if (r.status === 401 || r.status === 403) {
        return NextResponse.json({ status: "invalid", message: "Ark rejected this key or its permissions. Use an Ark image/video API key and check its project permissions; Agent Plan credentials are separate." });
      }
      return NextResponse.json({
        status: "unknown",
        message: r.ok
          ? "Ark is reachable. This model-list probe does not verify Seedream/Seedance generation permissions. Check the selected model and this API key's project access in the Ark console."
          : `Generation permissions could not be verified (HTTP ${r.status}). Check the Ark API key, project access and image/video Base URL: https://ark.cn-beijing.volces.com/api/v3.`,
      });
    }
    if (r.status === 401 || r.status === 403) {
      return NextResponse.json({ status: "invalid", message: "Key 无效或无权限" });
    }
    if (r.ok || probe.authFirst) {
      // authFirst 平台：非 401/403 即视为鉴权通过
      return NextResponse.json({ status: "ok", message: "连接正常" });
    }
    return NextResponse.json({ status: "unknown", message: `无法判定（HTTP ${r.status}），可直接试生成` });
  } catch (e) {
    const aborted = e instanceof Error && e.name === "AbortError";
    return NextResponse.json({ status: "unknown", message: aborted ? "超时，无法判定" : "网络异常，无法判定" });
  } finally {
    clearTimeout(timer);
  }
}
