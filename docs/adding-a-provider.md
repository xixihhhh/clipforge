# 接入图片和视频平台 · Adding a media provider

先看 [lxmone.ts](../src/lib/providers/lxmone.ts) 和[模型表](../src/lib/lxmone-models.ts)。适用于固定 HTTPS 域名、JSON 生图和异步视频的平台。请在 PR 中说明与平台的关系，附公开接口文档和离线测试结果。

Start with the linked adapter and catalog. Disclose any affiliation, link the API contract and report the offline checks you ran. User-configured relays, multipart uploads and local GPU servers have separate trust boundaries. See the [general provider checklist](CONTRIBUTING-PROVIDERS.md).

## 1. 声明能力 · Declare capabilities

Keep the catalog browser-safe. Use `import type` for [spec types](../src/lib/providers/openai-media-input.ts). Import the [base class](../src/lib/providers/openai-media-base.ts) only on the server.

```ts
import { OpenAIMediaProvider } from "./openai-media-base";
import type { ProviderConfig } from "./types";

export class StudioProvider extends OpenAIMediaProvider {
  constructor(config: ProviderConfig) {
    super(config, {
      name: "studio", displayName: "Studio", baseUrl: "https://studio.example/v1",
      imageSizes: { "1:1": "1024x1024", "9:16": "1080x1920" },
      images: {
        sketch: {
          id: "sketch", name: "Sketch", description: "Text to image",
          maxRefImages: 0, allowsBase64Images: false,
        },
      },
      videos: {},
    });
  }
}
```

| 必填项 | What to declare and test |
| --- | --- |
| 模型与画幅 | Key each table by the exact billed ID. Declare name, description, image sizes and allowed aspect ratios. The first image size is the default. |
| 时长与清晰度 | Set `minSeconds`, `maxSeconds`, `defaultSeconds`, `durationField` (`seconds` or `duration`) and `resolutions`. Prefer 720p. Never silently increase the price tier or truncate a script. |
| 参考素材 | State `maxRefImages`, `maxRefVideos`, `maxRefAudios`, `maxRefTotal`, `allowsBase64Images` and `multiReferenceCapable`. Exercise first/last frames, mixed references and overflow. |
| 声音 | Declare `audioMode` as `toggle`, `always` or `none`. Only toggle models send `generate_audio`. Check unsupported combinations before spending. |

## 2. 安全与计费 · Safety and billing

- **默认关闭，自备密钥。** Register in `providers/index.ts`. Add disabled defaults and migration in `stores/settings-store.ts`, a fixed-host Settings card and neutral zh/en copy. Explain data transfer and possible charges. Make no unverified availability, price or refund claims.
- **锁定域名。** Use the same fixed endpoint for the adapter, read-only key probe and film preview. Ignore caller URLs and headers. Require `redirect: "error"` on JSON requests. A 401 or 403 must report `invalid` without echoing upstream content.
- **一次下单，只读恢复。** Let the base send one billable POST with `Idempotency-Key`. Use [media-orders.ts](../src/lib/media-orders.ts) for dry runs, price confirmation and shot ownership. Commit the remote ID to `ai_tasks` before polling. Back off on 409/429 reads. Reconcile ambiguous submissions with the provider before trying again.
- **下载不带出密钥。** Only the fixed content endpoint may initiate a manual redirect. Require public HTTPS via `assertPublicUrl`, remove authorization across origins, and pass the result through `downloadProviderVideo` for bounded, validated storage. Never log keys or signed download URLs.

## 3. 联调与验收 · Verify integration

同步检查设置迁移、素材页、`video-control-plan` 和 `storyboard-film`。把同一份能力表接到 `model-capabilities.ts`。确认模型选择、参考图上限、口播限制、费用预览、预算和查单恢复一致。

Mock fetch and DNS. Prove zero paid requests for invalid input and dry runs, one POST for a timeout, and GET-only recovery after reopening SQLite. Exercise direct content, CDN redirects and refused private destinations. Keep the original provider suites intact.

```sh
pnpm lint
npx tsc --noEmit
pnpm test
pnpm build
```

Use Node 24 and the pinned pnpm version. Check a fresh Settings profile and an upgraded profile. Never use a live paid key for tests.
