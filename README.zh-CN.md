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
  <img src="https://img.shields.io/badge/MCP-clipforge--mcp%20v0.3.5%20(41工具)-7C3AED?style=flat-square" alt="clipforge-mcp v0.3.5" />
  <a href="https://skills.sh/xixihhhh/clipforge"><img src="https://skills.sh/b/xixihhhh/clipforge" alt="Agent Skill 安装量" /></a>
</p>

</div>

# ClipForge — 开源 AI 带货短视频工厂 ｜ 一张商品图，秒出卖货成片

> **把一张商品图、商品链接、一句话主题或 `shot-manifest.json` v1.0，变成可编辑的商品短视频。** AI 提炼卖点、写十种风格带货/短剧脚本并由**五位判官先撕台词**、**锁定商品原图不变形**、生成真动态镜头或 15–30s 原生音频一键整片、叠 10 款动效电商贴片卡与多语种配音字幕，直接导出**抖音小店 / 快手 / 小红书 / 视频号 / TikTok Shop** 成片、**N×M A/B 变体矩阵**、离线手机框 **`review.html`** 审片页或**剪映 / CapCut 可编辑草稿**。**默认 0 Key · ¥0 免费路径 · 无水印 · 数据全在本机。**
>
> <sub>原『**带货剪手** / daihuo-jianshou』，仓库、Star 与历史全部延续。</sub>

---

## 🚀 30 秒跑起来

**方式 1 — Docker 自托管（最快，内置 FFmpeg `drawtext` 与中文字体）：**

```bash
docker run -d -p 3000:3000 -v clipforge-data:/data ghcr.io/xixihhhh/clipforge:0.15.0
# 打开 http://localhost:3000 —— 免任何 Key 就能出第一条完整成片
```

**方式 2 — 桌面客户端（Homebrew · Scoop · macOS `.dmg` · Windows `.exe` · Linux `.AppImage`）：**

```bash
# macOS (Homebrew Cask)
brew install --cask xixihhhh/tap/clipforge

# Windows (Scoop)
scoop bucket add xixihhhh https://github.com/xixihhhh/scoop-bucket && scoop install clipforge
```

或前往 [GitHub Releases](https://github.com/xixihhhh/clipforge/releases/latest) 下载对应安装包，内置 FFmpeg 与 SQLite，免装 Node.js。非技术用户请直接看逐步图解 [**小白使用教程 TUTORIAL.md**](TUTORIAL.md)。

**方式 3 — AI Agent 零克隆直连 MCP（`clipforge-mcp v0.3.5`，41 个工具）与 Skills：**

```bash
# Claude Code / Codex / Cursor / OpenClaw 零克隆直连（GitHub Release 归档包，开箱即用）
npx -y --package https://github.com/xixihhhh/clipforge/releases/download/v0.15.0/clipforge-mcp-0.3.5.tgz clipforge-mcp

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

## 🎬 实测样本：一张商品图 → 能发的卖货片（Seedance 2.5）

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

## ✨ `v0.15.0` 核心亮点与独家能力

在工作台点「免费试改 3 套样片」，从咖啡、横屏 SaaS 预告、竖屏播客金句中选一套。无需密钥即可换图、改字幕并在本地合成。在导出页点「改字幕和价格」，只重导字幕和剪映草稿，`revision-diff.json` 逐镜列出修改和复用素材，新增模型费用 $0.00。原片和配音保持不变。设置中可选 OpenRouter 生图、生视频和配音，需自备密钥并核对费用。

> 完整功能细表、35+ 精选 / 200+ 动态模型价格表、免费素材源与 CLI 命令大全：**[docs/FEATURES.md](docs/FEATURES.md)**
> `v0.8.90–v0.15.0` 完整版本演进：**[docs/CHANGELOG-SUMMARY.md](docs/CHANGELOG-SUMMARY.md)** · **[v0.15.0 发布说明](docs/releases/v0.15.0.md)**

| 独家能力 | 一句话说清 |
|---|---|
| 🚀 **免费 / AI 双档，花钱先算清** | 免费档靠免 Key 图库 + Edge/本地 TTS + 本地 FFmpeg **¥0 出整片**；AI 档按秒标价（默认 **720p** + `spendCapUsd` 上限 + `dryRun` 预览），确认一次才计费。 |
| 🔒 **商品保真 + 15–30s 一键整片** | `GPT Image 2` / `GPT Image 2.6 Flare` / `Seedream 5.0` 以商品原图为参考；九宫格 + 四视图主播定妆照喂 **Seedance 2.5 / 万相 3.0 / MiniMax H3** 原生切镜出声。 |
| 🎙️ **5 款本地 TTS + 数字人口型 + 拟音** | 本地零费用 **IndexTTS-2.5 / Qwen3-TTS / Kokoro-FastAPI / CosyVoice 2-3 / MOSS-TTS-Nano** + 美妆/SKU 发音词典；云端/本地统一 **30–90s+ 口型同步**；可选 **MMAudio / HunyuanVideo-Foley** 拟音。 |
| 🖥️ **WanGP 低显存 + 4 套 ComfyUI 工作流** | 6–12 GB 消费级显卡也能跑本地 ¥0 AI 视频，内置 [`workflows/comfyui/`](workflows/comfyui/) 抠图打光/虚拟试穿/VACE 换品/InfiniteTalk 口播；并支持**自定义视频中转直透与一键探活（`#59`）**。 |
| 🏷️ **10 款动效贴片卡 + 三层景深遮罩** | 确定性 SVG→PNG 代码贴片（`price-drop-slam` / `live-comment-box` / `ticking-checklist` / `tactile-receipt` / `before-after-wipe` 等），支持「巨字价格卡穿过主播肩后」，零 AI 乱码——**[在线预览](https://xixihhhh.github.io/clipforge/gallery.html)**。 |
| 🔬 **踩点剪辑、法医级 `VIDEO.md`、VLM 质检与 `review.html`** | 纯 FFmpeg 节拍吸附、去原人脸/原品牌的 Depth/OpenPose 控制流计划、VLM 成片质检（越界自动出 **¥0 坐标重排补丁**），以及含成片的离线审片包 **`review.zip`**。 |
| 📦 **N×M 变体矩阵与专业剪辑交付** | 按 `钩子 × 音色 × 语种 × CTA` 预算受控批量出变体；一键导出**剪映 / CapCut 可编辑草稿**、**OTIO / EDL / CSV** 时间线与分轨 WAV，支持草稿优先的 **Postiz / `social-auto-upload`** 发布桥。 |
| 🚦 **国内合规与安全默认开启** | GB 45438-2025 显隐双层 AIGC 标识、广告法违禁词扫描、抖音二维码导流拦截、实拍/AI 占比计量；Next.js `16.4.6` + `sharp >= 0.35.6` + SSRF/SVG 防线（[SECURITY.md](SECURITY.md) · [PRIVACY.md](PRIVACY.md)）。 |

### 界面预览

| 工作台 · 免费 / AI 双档明选 | 脚本闸门 · 确认一次才花钱 | 导演模式 · 391 款模板 |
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
| **视频与一键整片** | **Seedance 2.5**（4–30s 原生语音）、**万相 3.0 / Prime**（~$0.04/s）、**MiniMax H3**（2K 立体声）、Kling O3、Veo 3.1 | Atlas Cloud、fal.ai、ImagineArt、火山方舟、阿里百炼、Replicate、自定义中转（`#59`）、**本地 WanGP / ComfyUI / LTX-2.5** |
| **商品保真生图** | **GPT Image 2.6 Flare**、**GPT Image 2**（自然语言改背景锁商品）、**ImagineArt 2.0**（含编辑）、Seedream 5.0 Lite、Nano Banana 2、FLUX.2 Pro | Atlas Cloud、fal.ai、ImagineArt、OpenAI、火山方舟、硅基流动 |
| **配音、口型与拟音** | **Edge TTS**（7 语种含 403 重试）、**IndexTTS-2.5**、**Qwen3-TTS**、**Kokoro**、**CosyVoice 2/3**、**MOSS-TTS-Nano**、**InfiniteTalk**、**MMAudio** | 内置免 Key、本地 ¥0 GPU/CPU、fal.ai 与 Atlas Cloud |

> **技术栈**：Next.js 16 · React 19 · TypeScript 5 (strict) · Tailwind CSS 4 · SQLite + Drizzle ORM · FFmpeg · `sharp >= 0.35.6` · Vitest（1,500+ 用例）· Electron + Docker CI。

---

## 🆚 横向对比：传统外包 & 同类工具 vs ClipForge

| 对比维度 | **ClipForge** | 传统开源拼接工具 | 商业 AI 视频 SaaS | 手工剪辑 / 传统外包 |
|---|:---:|:---:|:---:|:---:|
| **商品原图保真** | ✅ image-to-image 锁商品本体 | ❌ 库存图拼接，商品不出镜 | ⚠️ 部分支持，依赖模型 | ➖ 人工实拍修图 |
| **动态镜头与整片** | ✅ i2v + 15–30s 原生音频整片 + 本地 WanGP/ComfyUI | ❌ 静图/素材拼接 | ✅ 仅云端按秒收费 | ➖ 1–3 天拍摄周期 |
| **短剧脚本与配音口型** | ✅ 五位判官 + 十风格 + Edge/5 款本地 TTS + 云/本地口型 | ❌ 单旁白 | ⚠️ 数字人模板为主 | ❌ 全人工配音拍摄 |
| **动效贴片与 N×M 矩阵** | ✅ 10 款代码贴片 + 景深遮罩 + 预算封顶矩阵 | ❌ | ⚠️ 模板锁死 | ➖ 手工 K 帧 |
| **国内平台合规与防超支** | ✅ GB 45438 + 违禁词 + 默认 720p + 花费上限 | ❌ | ❌ 偏海外 | ⚠️ 靠人工记忆 |
| **成本、隐私与剪辑交付** | ✅ **¥0 免费路径**、开源全本地、剪映/CapCut/OTIO/EDL | ✅ 本地 | ❌ 订阅/水印/上传云端 | ❌ 单条数百至数千元 |
| **Agent 生态集成** | ✅ `clipforge-mcp`（41 工具）+ CLI + 全平台插件清单 | ⚠️ 少量 API | ⚠️ 少量 API | ❌ |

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

- **第一条视频需要 Key 吗？** 用工作台的「试改咖啡样片」换入自己的图片和字幕，本地 FFmpeg 合成不需要密钥或模型费。在线图库和语音服务需要网络，请逐项确认素材授权。使用 [Atlas Cloud](https://www.atlascloud.ai/)、fal.ai 或自定义网关生成新画面时，请先核对报价。
- **数据存哪？会上传我的素材吗？** 全部数据存在你本机（`./data`、Docker `/data` 或系统应用目录），ClipForge 本身零遥测。完整网络边界见 **[PRIVACY.md](PRIVACY.md)**。
- **导出的成片能进剪映 / CapCut / Premiere 精修吗？** 可以，支持一键导出可编辑的**剪映 / CapCut 桌面版草稿**，以及带节奏标记、字幕轨与分轨 WAV 的 OTIO / EDL / CSV 时间线。
- **如何接入 Claude Code / Codex / Cursor / OpenClaw？** 按 **[install.md](install.md)** 接入 GitHub Release MCP 归档包，并运行 `npx skills add xixihhhh/clipforge` 装齐 `clipforge-video` 与 `script-judges` 两套技能。
- **支持哪些平台与语种？** 抖音 / 快手 / 小红书 (3:4) / 视频号 / TikTok Shop / Reels / Shorts 一键适配；配音译制覆盖 **`zh / en / ja / ko / es / fr / de`**；界面支持中文 / English 自动切换。

---

## 🗺️ Roadmap 与参与贡献

**已交付（`v0.15.0`）**：五位判官脚本引擎 · 9 平台（含 OpenRouter、 **ImagineArt 2.0 与 Seedance 2.5**，`#67`）+ 自定义中转探活 + WanGP/4 套 ComfyUI 工作流 · 15–30s 一键整片 · 5 款本地 TTS + 发音词典 · 云端/本地数字人口型 · Foley 拟音 · 10 款动效贴片卡 + 三层景深遮罩 · BGM 踩点剪辑 · 法医级 `VIDEO.md` · VLM 视觉质检 · 离线 `review.html` · N×M 变体矩阵 · 剪映/CapCut/OTIO/EDL 导出 · 规范化 `shot-manifest.json` v1.0 · `clipforge-mcp v0.3.5`（41 工具）· 全生态 Agent 插件清单 + `install.md` · 0 Critical / 0 High 依赖安全 + 每周审计 · 5 语 README + Homebrew/Scoop · 1,550+ 单测与桌面/Docker/Node 24/Windows CI。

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
