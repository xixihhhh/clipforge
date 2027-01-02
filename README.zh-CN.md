<p align="center"><strong>Open AI Video Suite</strong>：<a href="https://xixihhhh.github.io/">Hub</a> · <a href="https://github.com/xixihhhh/hotclip">HotClip (切片)</a> · <a href="https://github.com/xixihhhh/ai-short-drama-skill">Dramake (短剧导演)</a> · <strong>ClipForge (带货工厂)</strong></p>
> For AI Agents: read [install.md](install.md)

<p align="center"><img src="docs/banner.webp" alt="ClipForge — 开源 AI 带货短视频工厂，一张商品图自动产出抖音小店/快手/小红书/TikTok Shop 卖货短视频" width="820"/></p>

<div align="center">

**[English](README.md) | [简体中文](README.zh-CN.md) | [日本語](README.ja.md) | [한국어](README.ko.md) | [Español](README.es.md)** · **[中文官网](https://xixihhhh.github.io/clipforge/)** · **[交互视觉画廊](https://xixihhhh.github.io/clipforge/gallery.html)** · **[小白教程](TUTORIAL.md)**

<p>
  <img src="https://github.com/xixihhhh/clipforge/actions/workflows/ci.yml/badge.svg" alt="CI" />
  <img src="https://img.shields.io/badge/License-AGPL%20v3-blue?style=flat-square" alt="License: AGPL v3" />
  <img src="https://img.shields.io/badge/Next.js-16-black?style=flat-square&logo=next.js" alt="Next.js 16" />
  <img src="https://img.shields.io/badge/FFmpeg-视频合成-007808?style=flat-square&logo=ffmpeg" alt="FFmpeg" />
  <img src="https://img.shields.io/badge/AI-35%2B精选%20%2F%20200%2B动态模型-FF6F00?style=flat-square" alt="AI 多模型聚合" />
  <img src="https://img.shields.io/badge/MCP-clipforge--mcp%20v0.6.2%20(47工具)-7C3AED?style=flat-square" alt="clipforge-mcp v0.6.2" />
  <a href="https://skills.sh/xixihhhh/clipforge"><img src="https://skills.sh/b/xixihhhh/clipforge" alt="Agent Skill 安装量" /></a>
</p>

</div>

# ClipForge — 开源短视频剪辑工具

**路径 1 · 免密钥，本地免费试改字幕与草稿。** 启动后打开[本地样片](http://localhost:3000/examples/showcase#saas)，复制无声的 SaaS 预告并在本地合成。进入「导出 → 改字幕和价格」，复用现有镜头，零模型费用，不重跑 AI 视频。

**路径 2 · 可选接入模型 API 生成新镜头。** 在设置中选择服务商。提交的提示词或素材会发给对应服务商，脚本、生图、视频或配音均可能计费，请先核对报价。

> <sub>原『**带货剪手** / daihuo-jianshou』，仓库、Star 与历史全部延续。</sub>

### 零上传在线试玩 & 统一制片生态

无需上传素材、无需 API Key，浏览器直接体验整套 Open AI Video Suite：

| 在线实验室 / 生态总台 | 零上传即刻体验 |
|---|---|
| **[CutStudio](https://xixihhhh.github.io/cutstudio/)** | 统一 AI 制片总台，一键串联带货工厂、切片、短剧导演与非编工具 |
| **[BeatDeck](https://xixihhhh.github.io/beatdeck/)** | 无代码卡点动态视频引擎，浏览器直出踩点视觉成片 |
| **[CutBridge Inspector](https://xixihhhh.github.io/cutbridge/inspector.html)** | 零上传时间线诊断台（OTIO / FCPXML / Premiere / 剪映工程体检） |
| **[MCPTape SkillGate](https://xixihhhh.github.io/mcptape/skill-audit.html)** | Skill / MCP 安全与工具 `annotations` 浏览器审计台 |
| **[HotClip 15 秒审片挑战](https://xixihhhh.github.io/hotclip/review-challenge.html)** | 实测锁剪点改字幕与旧批准拦截的浏览器互动实验 |
| **[Dramake 动态分镜 & 连续性实验室](https://xixihhhh.github.io/ai-short-drama-skill/animatic-lab.html?lang=zh)** | 在线播放与导出离线故事板 · [15 秒连续性穿帮挑战](https://xixihhhh.github.io/ai-short-drama-skill/continuity-lab.html?lang=zh) |

---

## 运行 ClipForge

**Docker 自托管**内置 FFmpeg 和中文字体。GHCR 镜像压缩后约 **308 MB**，仅提供 `linux/amd64`。Apple Silicon 需模拟运行，首次启动耗时取决于网速、缓存和设备。

```bash
docker run -d --platform linux/amd64 -p 127.0.0.1:3000:3000 -v clipforge-data:/data ghcr.io/xixihhhh/clipforge:0.20.2
# http://localhost:3000/examples/showcase
```

**方式 2 — 桌面客户端（Homebrew · Scoop · macOS `.dmg` · Windows `.exe` · Linux `.AppImage`）**

macOS arm64 和 Windows x64 安装包目前**未签名**。若 Gatekeeper 或 SmartScreen 拦截，请停止安装并核对来源。不确定时可改用 Docker 或从源码构建。

```bash
# macOS (Homebrew Cask)
brew install --cask xixihhhh/tap/clipforge

# Windows (Scoop)
scoop bucket add xixihhhh https://github.com/xixihhhh/scoop-bucket && scoop install clipforge
```

或前往 [GitHub Releases](https://github.com/xixihhhh/clipforge/releases/latest) 下载对应安装包，内置 FFmpeg 与 SQLite，免装 Node.js。非技术用户请直接看逐步图解 [**小白使用教程 TUTORIAL.md**](TUTORIAL.md)。

**方式 3 — AI Agent 零克隆直连 MCP（`clipforge-mcp v0.6.2`，47 个工具）与 Skills：**

```bash
# Claude Code / Codex / Cursor / OpenClaw 零克隆直连（GitHub Release 归档包，开箱即用）
npx -y --package https://github.com/xixihhhh/clipforge/releases/download/v0.20.2/clipforge-mcp-0.6.2.tgz clipforge-mcp

# 跨 70+ Agent 宿主一键安装 clipforge-video + script-judges 技能
npx skills add xixihhhh/clipforge
```

> 各客户端完整配置与排错指南见 **[install.md](install.md)** 与 **[mcp/README.md](mcp/README.md)**。

**方式 4 — 本地源码开发（必须用 `pnpm`，勿用 `npm install`）：**

```bash
git clone https://github.com/xixihhhh/clipforge.git && cd clipforge
corepack enable && pnpm install && pnpm dev
```

---

## 付费模型参考片 · Seedance 2.5 咖啡广告

先看[本地 SaaS 无声样片](public/examples/saas/demo.mp4)。下方的真人动作和口播来自付费模型，本地改字幕会复用已有镜头。

**输入仅有一张商品图 + 一句话需求。** 五位判官先把「大家好体」初稿改成了**「就这玩意儿，把我星巴克的钱包给救了」** → 九宫格一次生图锁定人物/场景/商品 → 一键整片 4 镜原生切换 + 人物原声：

<table>
  <tr>
    <th align="center">① 输入：一张商品图</th>
    <th align="center">② 自动九宫格分镜（1 次生图）</th>
    <th align="center">③ 输出：一键整片（4 镜 · 人物原声）</th>
  </tr>
  <tr>
    <td align="center"><img src="docs/videos/input-coffee.jpg" width="210" alt="输入：冷萃咖啡液商品图"/></td>
    <td align="center"><img src="docs/videos/grid-coffee.jpg" width="210" alt="自动产出的九宫格分镜"/></td>
    <td align="center"><a href="https://xixihhhh.github.io/clipforge/videos/demo-coffee-film.mp4"><img src="docs/videos/demo-coffee-preview.gif" width="210" alt="自动循环预览：4 镜整片（点击观看高清有声版）"/></a><br/><sub>▶️ 自动预览 · 点击看有声完整版</sub></td>
  </tr>
</table>

同流程的中文口播单镜与出海英文 UGC 样本：

<table>
  <tr>
    <td align="center"><img src="docs/videos/input-coffee.jpg" width="100" alt="咖啡液商品图"/></td>
    <td align="center">→</td>
    <td align="center"><a href="https://xixihhhh.github.io/clipforge/videos/demo-coffee.mp4"><img src="docs/videos/poster-coffee.jpg" width="100" alt="中文口播单镜"/></a><br/><sub>🎙️ 中文口播 12s</sub></td>
    <td align="center" width="32"></td>
    <td align="center"><img src="docs/videos/input-blender.jpg" width="100" alt="便携榨汁杯商品图"/></td>
    <td align="center">→</td>
    <td align="center"><a href="https://xixihhhh.github.io/clipforge/videos/demo-blender-en.mp4"><img src="docs/videos/poster-blender-en.jpg" width="100" alt="出海英文口播"/></a><br/><sub>🌍 出海英文口播 12s</sub></td>
  </tr>
</table>

---

## ✨ `v0.20.2` 核心亮点与独家能力

- **一键导出 CutStudio 制片工程包（`v0.20.2` / `clipforge-mcp v0.6.2` · 47 工具）**：新增 `src/lib/cutstudio-export.ts`、`GET/POST /api/project/[id]/export-cutstudio`、导出页直连按钮与面板以及第 47 个标准注解 MCP 工具 `clipforge_export_cutstudio_bundle`（别名 `export_cutstudio_bundle`，`readOnlyHint: true` / `destructiveHint: false` / `idempotentHint: true` / `openWorldHint: false`），直接把分镜片段、`video-qc` 质检结果、C2PA 2.1 `clipforge.provenance.v1` 血统清单与可选 `Timeline Patch` 统一打包为标准 `cutstudio.project.v1.json`（零本机绝对路径泄漏），一键导入 [CutStudio](https://github.com/xixihhhh/cutstudio) 继续多轨导演剪辑与 NLE 交付。
- **官方插件目录就绪：MCP 全量标准 `annotations` 与 512×512 PNG 品牌图标（`v0.20.1` / `clipforge-mcp v0.6.1`）**：为全部 **46** 个 `clipforge-mcp` 工具补齐标准 MCP `annotations`（唯一 `title` + `readOnlyHint` / `destructiveHint` / `idempotentHint` / `openWorldHint`）并配套实启 stdio 自动化单测；新增极简几何 512×512 PNG 图标 `.claude-plugin/icon.png` 并同步声明到全部 4 份插件清单，实跑 `claude plugin validate --strict .` 零警告通过且消除 `ICON_MISSING`；首屏新增零上传在线试玩与统一制片生态互导。
- **Lightricks LTX-2.5（`asOf: "2027-01-02"`）、Agentic 时间线补丁与镜头级 C2PA 商用血统审计（`v0.20.0`）**：接入 `fal-ai/ltx-2.5/text-to-video/fast`（`ltx-2.5-fast`：最高 20s / 1440p / 原生多镜头 / Audio-to-Video）与 `fal-ai/ltx-2.5/text-to-video/pro`（`ltx-2.5-pro`：最高 10s / 720p·1080p / DFR 精细细节与画面文字）；新增与 CutBridge `v0.9.0` 互通的非破坏**时间线补丁与撤销引擎**（`clipforge_apply_timeline_patch`）及**镜头级 C2PA 商用血统合规审计包**（`clipforge.provenance.v1` / `clipforge_export_provenance`，含 `verifyProvenanceBundle()` 篡改与商用许可拦截）；合入社区 IPv6 SSRF 加固（`#85` 致谢 `@KartikSgh`）、清零 4 条 `minimatch`/`tar` Dependabot 告警，同步发布 **`clipforge-mcp v0.6.0`（46 个 MCP 工具）**。
- **阿里 HappyWan（45 秒 / 70 参考旗舰）与全一线阵容刷新**：全面接入 **阿里 HappyWan / HappyWan Prime**（最长 **45 秒**连续长镜头、`480p/720p/1080p` 24fps、30+ 语种原生音画、最高 **70 参考**：50 图+10 视频+10 音频、支持视频编辑/续拍与 25,000 字 Prompt，覆盖阿里百炼、fal.ai 与 OpenRouter），同步覆盖 **Sand.ai MAGI-2.5**（70 参考、1080p 25fps）、**MAGI-2**（20 参考）、**Seedance 2.6**（30 图+10 视频+10 音频）、**Meta Muse Video 2**（720p 24fps `$0.08/s`）、**万相 3.0**、**Veo 3.1**、**Vidu Q3**、**Kling 4.0** 与 **LTX-2**，并引入 `asOf` / `lifecycle`（`active` / `legacy` / `deprecated`）/ `replacementModelId` 生命周期防过时元数据。
- **彻底排雷：下架已于 2026-09-24 停服的 OpenAI Sora**：默认列表移除 `sora-2` / `sora-2-pro`，旧项目或接口显式传入 `sora*` 时立即在本地熔断拦截并抛出 `MODEL_DEPRECATED (410)`，零外网请求并指引迁移。
- **设置页离线沙箱预检器升级（`设置 → 离线预检`）**：展示 2026-12 一线阵容与生命周期状态徽章（`一线 active` / `旧版 legacy` / `已停服 deprecated`），支持 0 网络请求、¥0 预检 `sora-2` 停服拦截、`muse-video-2` 720p/30s、`magi-2` 20 参考与 `magi-2.5` 70 参考上限。
- **确定性出片硬质检、标准 NLE 工程直出与 `clipforge-mcp v0.6.0`**：内置 FFmpeg 硬质检网关（`clipforge_run_video_qc`）、OTIO 0.18 / FCPXML 1.10 / Premiere xmeml v4 零帧漂移直出（`clipforge_export_nle_package`），保持 **0 errors / 0 warnings** 与 **46 个 MCP 工具**。

> 完整功能细表、35+ 精选 / 200+ 动态模型价格表、免费素材源与 CLI 命令大全：**[docs/FEATURES.md](docs/FEATURES.md)**
> `v0.8.90–v0.20.2` 完整版本演进：**[docs/CHANGELOG-SUMMARY.md](docs/CHANGELOG-SUMMARY.md)** · **[v0.20.2 发布说明](docs/releases/v0.20.2.md)**

| 独家能力 | 一句话说清 |
|---|---|
| 🚀 **免费 / AI 双档，花钱先算清** | 本地试改字幕和草稿免密钥，无需重跑 AI 视频。可选模型 API 可能计费。提交前核对报价和预算，默认 **720p**，支持 `spendCapUsd` 与 `dryRun`。 |
| 🔒 **商品保真 + 15–30s 一键整片** | `GPT Image 2` / `GPT Image 2.6 Flare` / `Seedream 5.0` 以商品原图为参考；九宫格 + 四视图主播定妆照喂 **Seedance 2.5 / 万相 3.0 / MiniMax H3** 原生切镜出声。 |
| 🎙️ **5 款本地 TTS + 数字人口型 + 拟音** | 本地零费用 **IndexTTS-2.5 / Qwen3-TTS / Kokoro-FastAPI / CosyVoice 2-3 / MOSS-TTS-Nano** + 美妆/SKU 发音词典；云端/本地统一 **30–90s+ 口型同步**；可选 **MMAudio / HunyuanVideo-Foley** 拟音。 |
| 🖥️ **WanGP 低显存 + 4 套 ComfyUI 工作流** | 6–12 GB 消费级显卡也能跑本地 ¥0 AI 视频，内置 [`workflows/comfyui/`](workflows/comfyui/) 抠图打光/虚拟试穿/VACE 换品/InfiniteTalk 口播；并支持**自定义视频中转直透与一键探活（`#59`）**。 |
| 🏷️ **10 款动效贴片卡 + 三层景深遮罩** | 确定性 SVG→PNG 代码贴片（`price-drop-slam` / `live-comment-box` / `ticking-checklist` / `tactile-receipt` / `before-after-wipe` 等），支持「巨字价格卡穿过主播肩后」，零 AI 乱码——**[在线预览](https://xixihhhh.github.io/clipforge/gallery.html)**。 |
| 🔬 **踩点剪辑、法医级 `VIDEO.md`、VLM 质检与 `review.html`** | 纯 FFmpeg 节拍吸附、去原人脸/原品牌的 Depth/OpenPose 控制流计划、VLM 成片质检（越界自动出 **¥0 坐标重排补丁**），以及含成片的离线审片包 **`review.zip`**。 |
| 📦 **N×M 变体矩阵与专业剪辑交付** | 按 `钩子 × 音色 × 语种 × CTA` 预算受控批量出变体；一键导出**剪映 / CapCut 可编辑草稿**、**OTIO / EDL / CSV** 时间线与分轨 WAV，支持草稿优先的 **Postiz / `social-auto-upload`** 发布桥。 |
| 🚦 **国内合规与安全默认开启** | GB 45438-2025 显隐双层 AIGC 标识、广告法违禁词扫描、抖音二维码导流拦截、实拍/AI 占比计量；Next.js `16.4.6` + `sharp >= 0.35.6` + SSRF/SVG 防线（[SECURITY.md](SECURITY.md) · [PRIVACY.md](PRIVACY.md)）。 |

### 界面预览

| 工作台 · 免费 / AI 双档明选 | 脚本闸门 · 核对文案与费用 | 导演模式 · 391 款模板 |
|:---:|:---:|:---:|
| ![工作台](docs/screenshots/01-home.png) | ![脚本闸门](docs/screenshots/04-script.png) | ![导演模式](docs/screenshots/03-new.png) |
| **视频合成 · 配音 / 字幕 / 贴片** | **成片导出 · 多平台规格** | **批量出片与变体矩阵** |
| ![视频合成](docs/screenshots/04b-video.png) | ![多平台导出](docs/screenshots/05-export.png) | ![批量出片](docs/screenshots/06-batch.png) |

---

## ✅ 合规默认开 & 核心模型速览

**零配置出片即合规：**
- **显隐双层 AIGC 标识（对齐国标 GB 45438-2025）**：默认烧录片头 ≥2 秒「内容由 AI 生成」角标，并自动写入隐式文件元数据与导出声明文案。
- **发布门禁与广告法把关（`clipforge gate --strict`）**：实时扫描绝对化用语、医疗/虚假功效与虚假紧迫词并给出改写建议；抖音默认拦截片尾站外二维码；实时计量时长加权「实拍 / AI」占比。
- **防超支与安全加固**：默认 **720p**（避免 1080p 超分 ~4.5 倍隐形加价）、`spendCapUsd` / `dryRun` 预算闸门、下载链接 SSRF 校验（`redirect: "error"`）、禁传 SVG 与无 Shell FFmpeg 执行。

**旗舰模型与本地引擎**（全部 35+ 精选与 200+ 动态模型详见 [docs/FEATURES.md](docs/FEATURES.md)）：

| 类别 | 精选模型 / 引擎 | 接入平台 / 本地运行 |
|---|---|---|
| **视频与一键整片** | **Seedance 2.5**（4–30s 原生语音）、**万相 3.0 / Prime**（~$0.04/s）、**MiniMax H3**（2K 立体声）、Kling O3、Veo 3.1 | Atlas Cloud、fal.ai、ImagineArt、[lxmone.xyz](https://lxmone.xyz)、火山方舟、阿里百炼、Replicate、自定义中转（`#59`）、**本地 WanGP / ComfyUI / LTX-2.5** |
| **商品保真生图** | **GPT Image 2.6 Flare**、**GPT Image 2**（自然语言改背景锁商品）、**ImagineArt 2.0**（含编辑）、Seedream 5.0 Lite、Nano Banana 2、FLUX.2 Pro | Atlas Cloud、fal.ai、ImagineArt、[lxmone.xyz](https://lxmone.xyz)、OpenAI、火山方舟、硅基流动 |
| **配音、口型与拟音** | **Edge TTS**（7 语种含 403 重试）、**IndexTTS-2.5**、**Qwen3-TTS**、**Kokoro**、**CosyVoice 2/3**、**MOSS-TTS-Nano**、**InfiniteTalk**、**MMAudio** | 内置免 Key、本地 ¥0 GPU/CPU、fal.ai 与 Atlas Cloud |

**lxmone.xyz** 是可选的第三方图片和视频平台，默认关闭。启用时需自备密钥（BYOK）。密钥只会发往 `https://lxmone.xyz/v1`。生成可能收费，请先向平台核实模型权限、价格和数据处理条款。ClipForge 未独立验证付费生成效果或服务可用性。

> **技术栈**：Next.js 16 · React 19 · TypeScript 6 (strict) · Tailwind CSS 4 · SQLite + Drizzle ORM · FFmpeg · `sharp >= 0.35.6` · Vitest（1,500+ 用例）· Electron + Docker CI。

---

## 🆚 横向对比：传统外包 & 同类工具 vs ClipForge

| 对比维度 | **ClipForge** | 传统开源拼接工具 | 商业 AI 视频 SaaS | 手工剪辑 / 传统外包 |
|---|:---:|:---:|:---:|:---:|
| **商品原图保真** | ✅ image-to-image 锁商品本体 | ❌ 库存图拼接，商品不出镜 | ⚠️ 部分支持，依赖模型 | ➖ 人工实拍修图 |
| **动态镜头与整片** | ✅ i2v + 15–30s 原生音频整片 + 本地 WanGP/ComfyUI | ❌ 静图/素材拼接 | ✅ 仅云端按秒收费 | ➖ 1–3 天拍摄周期 |
| **短剧脚本与配音口型** | ✅ 五位判官 + 十风格 + Edge/5 款本地 TTS + 云/本地口型 | ❌ 单旁白 | ⚠️ 数字人模板为主 | ❌ 全人工配音拍摄 |
| **动效贴片与 N×M 矩阵** | ✅ 10 款代码贴片 + 景深遮罩 + 预算封顶矩阵 | ❌ | ⚠️ 模板锁死 | ➖ 手工 K 帧 |
| **国内平台合规与防超支** | ✅ GB 45438 + 违禁词 + 默认 720p + 花费上限 | ❌ | ❌ 偏海外 | ⚠️ 靠人工记忆 |
| **成本、隐私与剪辑交付** | ✅ **本地改字免密钥**、可自托管、剪映/CapCut/OTIO/EDL | ✅ 本地 | ❌ 订阅/水印/上传云端 | ❌ 单条数百至数千元 |
| **Agent 生态集成** | ✅ `clipforge-mcp`（46 工具）+ CLI + 全平台插件清单 | ⚠️ 少量 API | ⚠️ 少量 API | ❌ |

---

## 🧩 Open AI Video Suite 三仓飞轮（`shot-manifest.json` v1.0）

ClipForge 与同作者另两个开源项目共建 **Open AI Video Suite**，通过统一、无本机绝对路径的 **`shot-manifest.json` v1.0**（规范 `tracks[].kind ∈ {"video","audio","subtitle","overlay"}`，`shots[]` 仅放主视觉镜头）无缝衔接：

```mermaid
flowchart LR
  HC["✂️ HotClip<br/>AI 长视频切片<br/>(播客 / 直播回放 → 爆款切片)"]
  DM["🎭 Dramake<br/>AI 短剧导演 Skill<br/>(点子 / 小说 → 角色母版 + 分镜)"]
  CF["🎬 ClipForge<br/>AI 带货短视频工厂<br/>(一键整片 · 动效贴片 · 口型 · 变体)"]
  OUT["📦 成片与工程交付<br/>MP4 · N×M 矩阵 · review.html<br/>剪映 / CapCut 草稿 · OTIO / EDL"]

  HC -- "shot-manifest.json v1.0<br/>(高光切点 + 词级字幕)" --> CF
  DM -- "shot-manifest.json v1.0<br/>(分镜提示词 + 对白轨)" --> CF
  CF -- "shot-manifest.json v1.0<br/>(成片二创 / 回流切片)" --> HC
  CF --> OUT
```

| 项目 | 定位 | 互通方式 |
|---|---|---|
| 🌐 [**Open AI Video Suite Hub**](https://xixihhhh.github.io/) | 三件套总览、工作流与协议规范 | [xixihhhh.github.io](https://xixihhhh.github.io/) |
| ✂️ [**HotClip（切片）**](https://github.com/xixihhhh/hotclip) | 100% 本地 AI 长视频切片工具 | 播客/直播切出高光片段 → 导出 `shot-manifest.json` 进 ClipForge 加贴片/译制/变体 |
| 🎭 [**Dramake（短剧导演）**](https://github.com/xixihhhh/ai-short-drama-skill) | 导演级 AI 短剧 Agent Skill | 点子/剧本产出角色母版与分镜 → 导出 `shot-manifest.json` 进 ClipForge 生成整片与质检 |
| 🎬 **ClipForge（带货工厂）** | 一张图 / 链接 / 清单出卖货成片 | 产出 MP4、多平台规格、离线 `review.html`、剪映/CapCut 草稿与 `shot-manifest.json` |

**配套开源工程工具（原生兼容 `shot-manifest.json` v1.0）：**
- 🛡️ [**MuxGate**](https://github.com/xixihhhh/muxgate)（[官网](https://xixihhhh.github.io/muxgate/)）—— 单二进制 Go 异步媒体网关：为 Seedance / 可灵 Kling / 万相 Wan / Veo 提供**零重复计费 SHA-256 缓存**、**资产自动镜像金库**、`shot-manifest.json` 并发批渲染与**美元预算硬熔断**（`brew install xixihhhh/tap/muxgate`）。
- 🎞️ [**CutBridge**](https://github.com/xixihhhh/cutbridge)（[官网](https://xixihhhh.github.io/cutbridge/)）—— 双向剪辑工程转换器：打通 **`shot-manifest.json` ↔ DaVinci Resolve（FCPXML v1.10）/ Premiere Pro / 剪映与 CapCut / OTIO**，附带时间轴可视化 `git diff` 与 8 条交付前预审（[CLI](https://github.com/xixihhhh/cutbridge#readme)）。

---

## ❓ 常见问题速查

- **哪些操作免密钥？** 本地复制样片、修改字幕和导出草稿均免密钥。在线生成新镜头、脚本或配音可能分别收费。
- **素材存在哪？** 文件存在当前 ClipForge 实例上。连接远程实例时，所选素材会传到该服务器。启用在线服务时，相应输入会发给服务商。详见 [PRIVACY.md](PRIVACY.md)。
- **导出的成片能进剪映 / CapCut / Premiere 精修吗？** 可以，支持一键导出可编辑的**剪映 / CapCut 桌面版草稿**，以及带节奏标记、字幕轨与分轨 WAV 的 OTIO / EDL / CSV 时间线。
- **如何接入 Claude Code / Codex / Cursor / OpenClaw？** 按 **[install.md](install.md)** 接入 GitHub Release MCP 归档包，并运行 `npx skills add xixihhhh/clipforge` 装齐 `clipforge-video` 与 `script-judges` 两套技能。
- **支持哪些平台与语种？** 抖音 / 快手 / 小红书 (3:4) / 视频号 / TikTok Shop / Reels / Shorts 一键适配；配音译制覆盖 **`zh / en / ja / ko / es / fr / de`**；界面支持中文 / English 自动切换。

---

## 🗺️ Roadmap 与参与贡献

**已交付（`v0.20.2`）**：五位判官脚本引擎 · 10 平台（含 OpenRouter、**ImagineArt 2.0 与 Seedance 2.5**，`#67`）+ 自定义中转探活 + WanGP/4 套 ComfyUI 工作流 · 15–30s 一键整片 · 5 款本地 TTS + 发音词典 · 云端/本地数字人口型 · Foley 拟音 · 10 款动效贴片卡 + 三层景深遮罩 · BGM 踩点剪辑 · 法医级 `VIDEO.md` · VLM 视觉质检 · 离线 `review.html` · N×M 变体矩阵 · 剪映/CapCut/OTIO/EDL + **CutStudio `cutstudio.project.v1.json`** 导出 · 规范化 `shot-manifest.json` v1.0 · `clipforge-mcp v0.6.2`（47 注解工具）· 全生态 Agent 插件清单 + 512×512 品牌图标 + `install.md` · 0 Critical / 0 High 依赖安全 + 每周审计 · 5 语 README + Homebrew/Scoop · 桌面/Docker/Node 24/Windows CI。

**下一步规划**：
- [ ] 应用内多轨可视化时间线编辑器（对白 / BGM / 音效 / 贴片 / 字幕分轨）
- [ ] 应用内可视化区域遮罩精修工具

欢迎提交 PR 与新模型接入！请先阅读 **[CONTRIBUTING.md](CONTRIBUTING.md)**（内置「新增 Provider 10 点自检清单」）、**[docs/CONTRIBUTING-PROVIDERS.md](docs/CONTRIBUTING-PROVIDERS.md)**、**[SECURITY.md](SECURITY.md)** 与 **[CODE_OF_CONDUCT.md](CODE_OF_CONDUCT.md)**。

---

## ⭐ Star History

<a href="https://www.star-history.com/#xixihhhh/clipforge&Date">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="https://api.star-history.com/svg?repos=xixihhhh/clipforge&type=Date&theme=dark" />
    <source media="(prefers-color-scheme: light)" srcset="https://api.star-history.com/svg?repos=xixihhhh/clipforge&type=Date" />
    <img alt="ClipForge Star History Chart" src="https://api.star-history.com/svg?repos=xixihhhh/clipforge&type=Date" width="760" />
  </picture>
</a>

---

## License

[AGPL-3.0-only](LICENSE) © 2026 xixihhhh — 修改与再发布（含 SaaS）须保持开源并保留署名。

<sub>ClipForge 是独立开源项目，与抖音、快手、小红书、TikTok、YouTube、CapCut、剪映、OpenAI、Microsoft 及任何模型供应商无官方关联；请遵守各平台广告与 AIGC 标识规则。</sub>
