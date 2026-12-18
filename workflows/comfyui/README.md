# ClipForge E-Commerce ComfyUI Workflow Packs

Turnkey, zero-API-cost (`$0`) parameterized ComfyUI API-format workflows tailored for e-commerce product photography, virtual try-on, reference-locked product video, and long-form talking-head presenters.

## Included Workflow Presets

| Workflow ID | File | Pipeline | Min VRAM | Primary Use Case |
| --- | --- | --- | --- | --- |
| `product-cutout-relight` | [product-cutout-relight.json](./product-cutout-relight.json) | **BiRefNet + IC-Light** | 8 GB | Clean product matting + directional studio relighting while preserving label micro-texture |
| `apparel-virtual-tryon` | [apparel-virtual-tryon.json](./apparel-virtual-tryon.json) | **CatVTON (FP16)** | < 8 GB | Virtual garment try-on from flat-lay/packshot onto any presenter photo |
| `product-swap-vace-i2v` | [product-swap-vace-i2v.json](./product-swap-vace-i2v.json) | **Wan 2.2 + VACE (FP8)** | 12 GB (8 GB via WanGP) | Reference-locked hero product video preserving logo, geometry, and brand packaging |
| `presenter-infinitetalk-lipsync` | [presenter-infinitetalk-lipsync.json](./presenter-infinitetalk-lipsync.json) | **InfiniteTalk / LatentSync** | 8 GB (with CPU offload) | Unlimited-length (30–90s+) talking-head product pitch or multilingual video re-dub lip-sync |

## Required Custom Nodes

- **Common**: `ComfyUI-VideoHelperSuite` (`VHS_VideoCombine`, `VHS_LoadAudio`), `ComfyUI-KJNodes` (`ImageResizeKJ`)
- **`product-cutout-relight`**: `ComfyUI-BiRefNet`, `ComfyUI-IC-Light`, `ComfyUI-Detail-Daemon` / `DetailTransfer`
- **`apparel-virtual-tryon`**: `ComfyUI_CatVTON_Wrapper`
- **`product-swap-vace-i2v`**: ComfyUI core Wan 2.2 + VACE nodes (`WanVaceToVideo`)
- **`presenter-infinitetalk-lipsync`**: `ComfyUI-InfiniteTalk` (or `ComfyUI-LatentSyncWrapper`) + `wav2vec2` audio encoder

## Programmatic Usage in ClipForge

```ts
import {
  listBuiltinComfyWorkflows,
  loadBuiltinComfyWorkflow,
  LocalVideoProvider,
} from "@/lib/providers/local-video";

const catalog = listBuiltinComfyWorkflows();

const graph = loadBuiltinComfyWorkflow("product-swap-vace-i2v", {
  IMAGE: "serum_bottle_hero.png",
  SCENE_IMAGE: "marble_countertop.png",
  PROMPT: "Slow macro dolly around frosted glass serum bottle in warm sunlight",
  WIDTH: 720,
  HEIGHT: 1280,
  FRAMES: 121,
  SEED: 2026,
});

const provider = new LocalVideoProvider({
  backend: "comfyui",
  baseUrl: "http://127.0.0.1:8188",
  workflowTemplate: graph,
});
```

## GPU-Poor Mode (`WanGP` Backend — 6–12 GB Consumer GPUs)

If your local machine has an RTX 3060 / 4060 / 4070 (6–12 GB VRAM), point `LocalVideoProvider` at a local **WanGP** server (`backend: "wangp"`) instead of raw ComfyUI. ClipForge automatically enables quantized weights (`int8` / `fp8`) and block-level CPU offloading for:

- `wangp/wan2.2-i2v` — Wan 2.2 image-to-video
- `wangp/ltx-2.5` — LTX-2.5 with native audio
- `wangp/minimax-h3` — MiniMax H3 / Hailuo local profile
- `wangp/infinitetalk` — InfiniteTalk talking-head presenter
- `wangp/mmaudio` — MMAudio tactile product Foley SFX
