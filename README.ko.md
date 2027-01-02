<p align="center"><strong>Open AI Video Suite</strong>: <a href="https://xixihhhh.github.io/">Hub</a> · <a href="https://github.com/xixihhhh/hotclip">HotClip (클리퍼)</a> · <a href="https://github.com/xixihhhh/ai-short-drama-skill">Dramake (숏드라마 디렉터)</a> · <strong>ClipForge (커머스 영상 팩토리)</strong></p>
> AI 에이전트 설치 가이드: [install.md](install.md)

<p align="center"><img src="docs/banner.en.webp" alt="ClipForge — 오픈소스 AI 이커머스 숏폼 영상 생성기: 상품 사진 한 장으로 팔리는 TikTok Shop / Reels / Shorts 광고 제작" width="820"/></p>

<div align="center">

**[English](README.md) | [简体中文](README.zh-CN.md) | [日本語](README.ja.md) | [한국어](README.ko.md) | [Español](README.es.md)** · **[공식 웹사이트](https://xixihhhh.github.io/clipforge/en.html)** · **[비주얼 갤러리](https://xixihhhh.github.io/clipforge/gallery.html)** · **[입문자 튜토리얼](TUTORIAL.en.md)**

<p>
  <img src="https://github.com/xixihhhh/clipforge/actions/workflows/ci.yml/badge.svg" alt="CI" />
  <img src="https://img.shields.io/badge/License-AGPL%20v3-blue?style=flat-square" alt="License: AGPL v3" />
  <img src="https://img.shields.io/badge/Next.js-16-black?style=flat-square&logo=next.js" alt="Next.js 16" />
  <img src="https://img.shields.io/badge/FFmpeg-compositing-007808?style=flat-square&logo=ffmpeg" alt="FFmpeg" />
  <img src="https://img.shields.io/badge/AI-35%2B%20curated%20%2F%20200%2B%20live-FF6F00?style=flat-square" alt="AI Multi-Model" />
  <img src="https://img.shields.io/badge/MCP-clipforge--mcp%20v0.6.1%20(46%20tools)-7C3AED?style=flat-square" alt="clipforge-mcp v0.6.1" />
  <a href="https://skills.sh/xixihhhh/clipforge"><img src="https://skills.sh/b/xixihhhh/clipforge" alt="Agent Skill installs" /></a>
</p>

</div>

# ClipForge — 오픈소스 AI 커머스 숏폼 영상 팩토리

**1. 키 없이 무료로 자막과 초안을 수정합니다.** `/examples/showcase`에서 예제를 복제하고 로컬에서 자막과 가격을 바꾸세요. AI 영상을 다시 생성하지 않습니다.

**2. 선택한 모델 API로 새 장면을 만듭니다.** 입력은 선택한 서비스에 전송되며 사용료가 발생할 수 있습니다.

> <sub>구 명칭 『**带货剪手** / daihuo-jianshou』— 저장소, Star, 히스토리가 모두 그대로 이어집니다.</sub>

---

## ClipForge 실행

**Docker**에는 FFmpeg가 포함됩니다. GHCR 이미지는 `linux/amd64` 전용이며 압축 크기는 약 **308 MB**입니다. Apple Silicon은 에뮬레이션이 필요합니다. 실행 시간은 네트워크와 장치에 따라 다릅니다.

```bash
docker run -d --platform linux/amd64 -p 127.0.0.1:3000:3000 -v clipforge-data:/data ghcr.io/xixihhhh/clipforge:0.20.1
# http://localhost:3000/examples/showcase
```

**2. 데스크톱 앱 (Homebrew · Scoop · macOS `.dmg` · Windows `.exe` · Linux `.AppImage`)**

macOS arm64 및 Windows x64 설치 파일에는 게시자 서명이 없습니다. 시스템 경고가 표시되면 설치를 중단하고 출처를 확인하세요.

```bash
# macOS (Homebrew Cask)
brew install --cask xixihhhh/tap/clipforge

# Windows (Scoop)
scoop bucket add xixihhhh https://github.com/xixihhhh/scoop-bucket && scoop install clipforge
```

또는 FFmpeg과 SQLite가 내장된 설치 파일을 [GitHub Releases](https://github.com/xixihhhh/clipforge/releases/latest)에서 바로 내려받으세요(Node.js 불필요). 처음 설치하신다면 단계별 [입문자 튜토리얼](TUTORIAL.en.md)을 참고하세요.

**3. 클론 없는 AI 에이전트 MCP (`clipforge-mcp v0.6.1` — 46개 도구) & Skills:**

```bash
# 저장소 클론 없이 Claude Code / Codex / Cursor / OpenClaw에 바로 연결 (검증된 GitHub Release tarball)
npx -y --package https://github.com/xixihhhh/clipforge/releases/download/v0.20.1/clipforge-mcp-0.6.1.tgz clipforge-mcp

# 70개 이상의 에이전트 호스트에 스킬(clipforge-video + script-judges) 일괄 설치
npx skills add xixihhhh/clipforge
```

> Claude Code, Codex, Cursor, OpenClaw 전체 설정과 문제 해결은 **[install.md](install.md)** 및 **[mcp/README.md](mcp/README.md)**에서 확인하세요.

**4. 로컬 소스 실행 (`pnpm` 필수 — `npm install` 사용 금지):**

```bash
git clone https://github.com/xixihhhh/clipforge.git && cd clipforge
corepack enable && pnpm install && pnpm dev
```

---

## 유료 모델 예시 · Seedance 2.5

**입력은 상품 사진 1장 + 한 문장뿐입니다.** 5인 심사위원 패널이 *"안녕하세요 여러분, 오늘 추천드릴 제품은…"* 같은 광고 투 초안을 *"이거 하나 덕분에 스타벅스 지갑이 살았어요"*로 뜯어고치고 → 3×3 스토리보드 그리드 1회 생성으로 인물·배경·상품을 고정한 뒤 → 4컷 자동 전환과 자연스러운 육성이 담긴 완성본을 단 한 번의 호출로 뽑아냈습니다.

<table>
  <tr>
    <th align="center">① 입력: 상품 사진 1장</th>
    <th align="center">② 자동 3×3 스토리보드 (1회 생성)</th>
    <th align="center">③ 출력: 4컷 풀 영상 (네이티브 음성)</th>
  </tr>
  <tr>
    <td align="center"><img src="docs/videos/input-coffee.jpg" width="210" alt="입력: 콜드브루 커피 원액 상품 사진"/></td>
    <td align="center"><img src="docs/videos/grid-coffee.jpg" width="210" alt="자동 생성된 3x3 스토리보드 그리드"/></td>
    <td align="center"><a href="https://xixihhhh.github.io/clipforge/videos/demo-coffee-film.mp4"><img src="docs/videos/demo-coffee-preview.gif" width="210" alt="자동 재생 미리보기: 4컷 풀 영상 (클릭하여 소리 포함 재생)"/></a><br/><sub>▶️ 자동 미리보기 · 클릭해서 소리 포함 전체 MP4 재생</sub></td>
  </tr>
</table>

동일한 파이프라인으로 만든 추가 샘플 (중국어 토킹헤드 & 영어 UGC 휴대용 블렌더):

<table>
  <tr>
    <td align="center"><img src="docs/videos/input-coffee.jpg" width="100" alt="커피 상품 사진"/></td>
    <td align="center">→</td>
    <td align="center"><a href="https://xixihhhh.github.io/clipforge/videos/demo-coffee.mp4"><img src="docs/videos/poster-coffee.jpg" width="100" alt="중국어 토킹헤드"/></a><br/><sub>🎙️ 중국어 토킹 12초</sub></td>
    <td align="center" width="32"></td>
    <td align="center"><img src="docs/videos/input-blender.jpg" width="100" alt="휴대용 블렌더 사진"/></td>
    <td align="center">→</td>
    <td align="center"><a href="https://xixihhhh.github.io/clipforge/videos/demo-blender-en.mp4"><img src="docs/videos/poster-blender-en.jpg" width="100" alt="영어 UGC 토킹헤드"/></a><br/><sub>🌍 영어 UGC 토킹 12초</sub></td>
  </tr>
</table>

---

## ✨ `v0.20.1` 주요 신기능 및 핵심 역량

- **Lightricks LTX-2.5(`asOf: "2027-01-02"`), 에이전틱 타임라인 패치 & C2PA 상업용 프로비넌스 감사(`v0.20.1`)**: `fal-ai/ltx-2.5/text-to-video/fast`(최대 20초 / 1440p / 멀티샷 / Audio-to-Video) 및 `pro`(최대 10초 / 720p·1080p / DFR 정밀 텍스트) 지원, CutBridge `v0.9.0` 호환 비파괴 타임라인 패치 및 실행취소(`clipforge_apply_timeline_patch`), 샷별 C2PA 상업용 라이선스 감사 번들(`clipforge.provenance.v1` / `clipforge_export_provenance`), IPv6 SSRF 강화(`#85`) 및 Dependabot 4건 해결과 함께 **`clipforge-mcp v0.6.1`(46개 MCP 도구)** 을 배포했습니다.
- **Alibaba HappyWan(45초 / 70 참조 플래그십) & 최신 모델 전면 개편**: **Alibaba HappyWan / Prime**(최대 45초 연속 샷, 480p/720p/1080p 24fps, 30+ 언어 네이티브 오디오, 최대 70개 멀티모달 참조: 이미지 50 + 비디오 10 + 오디오 10, 편집/연장 지원)을 비롯해 **Sand.ai MAGI-2.5**(70 참조), **MAGI-2**(20 참조), **Seedance 2.6**, **Meta Muse Video 2**, **Wan 3.0**, **Veo 3.1**, **Vidu Q3**, **Kling 4.0**, **LTX-2**와 `active`/`legacy`/`deprecated` 수명주기 메타데이터를 반영했습니다.
- **OpenAI Sora 종료 가드(`MODEL_DEPRECATED`, 410)**: 2026-09-24 종료된 `sora-2`/`sora-2-pro`를 기본 목록에서 제거하고, 레거시 호출도 외부 요청 없이 로컬에서 즉시 차단하며 대체 모델을 안내합니다.
- **오프라인 샌드박스 & `clipforge-mcp v0.6.1`**: 설정의 오프라인 사전 검사에서 수명주기 배지와 `sora-2` 차단, `muse-video-2` 720p/30s, `magi-2` 20 참조, `magi-2.5` 70 참조를 네트워크 0회·$0로 검증합니다. ESLint 0 errors / 0 warnings 및 46개 MCP 도구를 제공합니다.

> 전체 기능표, 35+ 엄선 / 200+ 실시간 모델, CLI 레퍼런스: **[docs/FEATURES.md](docs/FEATURES.md)**
> `v0.8.90–v0.20.1` 변경 이력: **[docs/CHANGELOG-SUMMARY.md](docs/CHANGELOG-SUMMARY.md)** · **[v0.20.1 릴리스 노트](docs/releases/v0.20.1.md)**

| 핵심 기능 | 왜 중요한가 |
|---|---|
| 🚀 **무료 / AI 듀얼 경로 ($0 또는 BYOK)** | 로컬 자막 수정은 무료입니다. 외부 모델 사용 전 제공업체의 요금을 확인하세요. |
| 🔒 **상품 원본 고정 & 15~30초 히어로 샷** | Image-to-Image로 실제 SKU를 변형 없이 고정(`GPT Image 2`, `GPT Image 2.6 Flare`, `Seedream 5.0`). 3×3 그리드 + 4방향 호스트 시트를 **Seedance 2.5 / Wan 3.0 / MiniMax H3**에 넘겨 자연스러운 멀티컷 본편을 생성합니다. |
| 🎙️ **차세대 로컬 TTS 5종 + 립싱크 + 폴리 효과음** | API 비용 0원의 **IndexTTS-2.5, Qwen3-TTS, Kokoro-FastAPI, CosyVoice 2/3, MOSS-TTS-Nano** 및 브랜드 발음 사전 지원. 클라우드/로컬 **디지털 휴먼 립싱크(`30~90초+`)** 및 선택형 **MMAudio / HunyuanVideo-Foley** SFX 제공. |
| 🖥️ **WanGP (VRAM 6~12 GB) + ComfyUI 4종 팩** | 양자화 `int8`/`fp8` 워크플로로 클라우드 비용 없이 로컬 실행. 내장 [`workflows/comfyui/`](workflows/comfyui/)는 누끼 리라이팅·가상 피팅·VACE 상품 영상·InfiniteTalk 립싱크를 지원하며 **커스텀 릴레이 패스스루 & 원클릭 진단(`#59`)** 포함. |
| 🏷️ **10종 키네틱 오버레이 카드 + 3레이어 뎁스 매트** | 결정론적 SVG→PNG 코드 렌더링(`price-drop-slam`, `live-comment-box`, `ticking-checklist`, `tactile-receipt`, `before-after-wipe` 등 10종)으로 AI 글자 깨짐 제로, 인물 어깨 뒤로 지나가는 3레이어 뎁스 매트 지원 — **[라이브 미리보기](https://xixihhhh.github.io/clipforge/gallery.html)**. |
| 🔬 **비트 싱크, `VIDEO.md` 분석, VLM 검수 & `review.html`** | 순수 FFmpeg 비트 스냅, 원본 얼굴/브랜드를 제거한 Depth/Pose 제어 플랜, 합성 후 **VLM 비평**($0 자동 좌표 재배치 vs 제한적 재생성), MP4가 포함된 오프라인 9:16 폰 프레임 **`review.html`** 검수팩 제공. |
| 📦 **N×M 변형 매트릭스 & NLE 편집 연동** | 예산 상한 내에서 `훅 × 보이스 × 언어 × CTA` 테스트 매트릭스를 컴파일. **CapCut / 젠잉 데스크톱 편집 드래프트**, 분리 WAV 스템 포함 **OTIO / EDL / CSV**, 초안 우선 **Postiz / `social-auto-upload`** 연동 지원. |
| 🚦 **컴플라이언스 & 보안 기본 탑재** | GB 45438-2025 명시/암묵 AIGC 표기, 광고법 금지어 검사, 외부 유도 QR 차단, 실사/AI 비중 계량기, Next.js `16.4.6` + `sharp >= 0.35.6`, SSRF·SVG 방어 기본 적용 ([SECURITY.md](SECURITY.md) · [PRIVACY.md](PRIVACY.md)). |

### UI 미리보기

| 스튜디오 · 무료 vs AI 선택 | 스크립트 게이트 · 요금 확인 | 디렉터 모드 · 391개 레시피 |
|:---:|:---:|:---:|
| ![Studio](docs/screenshots/01-home.en.png) | ![Script gate](docs/screenshots/04-script.en.png) | ![Director form](docs/screenshots/03-new.en.png) |
| **합성 · TTS / 자막 / 오버레이** | **내보내기 · 멀티 플랫폼** | **배치 생성 & 변형 매트릭스** |
| ![Compose](docs/screenshots/04b-video.en.png) | ![Export](docs/screenshots/05-export.en.png) | ![Batch](docs/screenshots/06-batch.en.png) |

---

## ✅ 컴플라이언스 & 주요 모델

**설정 없이 기본 작동하는 안전 장치:**
- **이중 AIGC 라벨링 (GB 45438-2025)**: 오프닝 2초 이상 명시 배지 삽입 + 암묵 파일 메타데이터 기록 + 복사용 고지 문구 제공.
- **발행 전 게이트 & 광고법 점검 (`clipforge gate --strict`)**: 최상급·의료/과장 효능·허위 긴급 문구를 탐지해 대체 표현을 제시하며 실사 대비 AI 비중을 계산합니다.
- **비용 폭주 방지 & 보안 강화**: 기본 **720p**(1080p 업스케일링으로 인한 약 4.5배 과금 방지), `spendCapUsd` / `dryRun` 사전 체크, SSRF 방어 다운로드(`redirect: "error"`), SVG 업로드 차단, 쉘리스 FFmpeg 실행.

**플래그십 모델 및 로컬 엔진** (전체 35+ 엄선 / 200+ 실시간 카탈로그: [docs/FEATURES.md](docs/FEATURES.md)):

| 분류 | 주요 모델 / 엔진 | 플랫폼 / 로컬 실행 |
|---|---|---|
| **영상 & 히어로 샷** | **Seedance 2.5** (4~30초 네이티브 음성), **Wan 3.0 / Prime** (~$0.04/초), **MiniMax H3** (2K 스테레오), Kling O3, Veo 3.1 | Atlas Cloud, fal.ai, ImagineArt, Volcengine, Bailian, Replicate, 커스텀 릴레이(`#59`), **로컬 WanGP / ComfyUI / LTX-2.5** |
| **상품 보존 이미지** | **GPT Image 2.6 Flare**, **GPT Image 2** (편집 포함), **ImagineArt 2.0** (편집 포함), Seedream 5.0 Lite, Nano Banana 2, FLUX.2 Pro | Atlas Cloud, fal.ai, ImagineArt, OpenAI, Volcengine, SiliconFlow |
| **TTS, 립싱크 & 효과음** | **Edge TTS** (`zh/en/ja/ko/es/fr/de`, 403 재시도), **IndexTTS-2.5**, **Qwen3-TTS**, **Kokoro**, **CosyVoice 2/3**, **MOSS-TTS-Nano**, **InfiniteTalk**, **MMAudio** | 기본 무키, 로컬 $0 GPU/CPU, fal.ai & Atlas Cloud |

> **기술 스택**: Next.js 16 · React 19 · TypeScript 6 (strict) · Tailwind CSS 4 · SQLite + Drizzle ORM · FFmpeg · `sharp >= 0.35.6` · Vitest (1,500+ 테스트) · Electron + Docker CI.

---

## 🆚 비교: 외주 및 유사 도구 vs ClipForge

| 비교 항목 | **ClipForge** | 기존 OSS 영상 결합기 | 상용 AI 영상 SaaS | 수동 편집 / 외주 제작 |
|---|:---:|:---:|:---:|:---:|
| **상품 사진 원본 보존** | ✅ Image-to-Image SKU 고정 | ❌ 스톡 전용, 상품 미노출 | ⚠️ 모델별 부분 지원 | ➖ 수동 합성 |
| **움직이는 샷 & 풀 영상** | ✅ i2v + 15~30초 음성 본편 + 로컬 WanGP/ComfyUI | ❌ 슬라이드쇼 / 스톡 짜깁기 | ✅ 클라우드 과금 전용 | ➖ 촬영+편집 (1~3일) |
| **대본·보이스·립싱크** | ✅ 5인 심사위원, 10스타일, Edge + 로컬 TTS 5종, 립싱크 | ❌ 단일 내레이터 | ⚠️ 고정 아바타 위주 | ❌ 직접 녹음 |
| **키네틱 카드 & N×M 매트릭스** | ✅ 10종 코드 카드 + 뎁스 매트 + 예산 제한 N×M 매트릭스 | ❌ | ⚠️ 고정 템플릿 | ➖ 수동 키프레임 |
| **컴플라이언스 & 비용 제어** | ✅ GB 45438 + 광고법 스캔 + 720p 기본 + `spendCapUsd` | ❌ | ❌ 해외 기준 위주 | ⚠️ 수동 확인 |
| **비용·프라이버시·NLE 연동** | ✅ **$0 무료 경로**, AGPL-3.0 로컬, CapCut/젠잉/OTIO/EDL | ✅ 로컬 | ❌ 건당 과금 / 워터마크 / 클라우드 | ❌ 편당 높은 외주비 |
| **에이전트 생태계** | ✅ `clipforge-mcp` (46개 도구) + CLI + 전 플랫폼 플러그인 | ⚠️ 제한적 API | ⚠️ 제한적 API | ❌ |

---

## 🧩 Open AI Video Suite 플라이휠 (`shot-manifest.json` v1.0)

ClipForge는 **Open AI Video Suite**의 핵심 도구로, 절대 경로가 없는 이식형 계약 **`shot-manifest.json` v1.0** (`tracks[].kind ∈ {"video","audio","subtitle","overlay"}`, `shots[]`는 메인 비주얼 샷 전용)을 통해 3개 오픈소스 도구가 유기적으로 연동됩니다.

```mermaid
flowchart LR
  HC["✂️ HotClip<br/>긴 영상 → 바이럴 클립<br/>(팟캐스트 / 라이브)"]
  DM["🎭 Dramake<br/>아이디어 / 소설 → 스토리보드<br/>(캐릭터 바이블 + 대사)"]
  CF["🎬 ClipForge<br/>커머스 팩토리<br/>(히어로 샷 · 오버레이 · TTS · 립싱크)"]
  OUT["📦 최종 산출물<br/>MP4 · N×M 매트릭스 · review.html<br/>CapCut / 젠잉 · OTIO / EDL"]

  HC -- "shot-manifest.json v1.0<br/>(하이라이트 컷 + 단어 타임코드)" --> CF
  DM -- "shot-manifest.json v1.0<br/>(장면 + 프롬프트 + 대사)" --> CF
  CF -- "shot-manifest.json v1.0<br/>(재편집 / 리믹스 라운드트립)" --> HC
  CF --> OUT
```

| 프로젝트 | 역할 | 진입점 |
|---|---|---|
| 🌐 [**Open AI Video Suite Hub**](https://xixihhhh.github.io/) | 통합 개요, 워크플로 및 스키마 문서 | [xixihhhh.github.io](https://xixihhhh.github.io/) |
| ✂️ [**HotClip**](https://github.com/xixihhhh/hotclip) | 100% 로컬 AI 롱폼 바이럴 클리퍼 | 팟캐스트 / 라이브 → 세로 클립 + `shot-manifest.json` |
| 🎭 [**Dramake**](https://github.com/xixihhhh/ai-short-drama-skill) | 감독급 AI 숏드라마 에이전트 스킬 | 아이디어 / 대본 → 캐릭터 시트 + 스토리보드 + `shot-manifest.json` |
| 🎬 **ClipForge** (현재 저장소) | 이커머스 & 숏폼 프로덕션 팩토리 | 상품 / URL / 주제 / 매니페스트 → MP4, 변형, `review.html`, NLE 프로젝트 |

---

## ❓ 자주 묻는 질문 (FAQ)

- **무료 범위.** 로컬 자막 수정에는 키가 필요 없습니다. 외부 서비스는 요금을 부과할 수 있습니다.
- **데이터 위치.** 파일은 선택한 인스턴스에 저장됩니다. 온라인 서비스를 사용할 때 입력이 전송됩니다. [개인정보](PRIVACY.md).
- **CapCut / 젠잉 / Premiere / DaVinci에서 이어서 편집할 수 있나요?** 네. 편집 가능한 CapCut / 젠잉 드래프트(`clipforge_export_jianying_draft`)와 리듬 마커·자막·분리 WAV 스템이 담긴 OTIO / EDL / CSV 타임라인을 내보낼 수 있습니다.
- **Claude Code, Codex, Cursor, OpenClaw에는 어떻게 연결하나요?** **[install.md](install.md)**를 따라 `npx skills add xixihhhh/clipforge`와 [mcp/README.md](mcp/README.md)의 검증된 GitHub Release tarball을 설정하세요.
- **어떤 플랫폼과 언어를 지원하나요?** TikTok Shop / Reels / Shorts (9:16), Xiaohongshu (3:4), Douyin, Kuaishou, WeChat Channels를 지원하며, 무료 TTS 및 더빙은 **`zh / en / ja / ko / es / fr / de`** 7개 언어를 지원합니다.

---

## 🗺️ 로드맵 & 기여 안내

**출시 완료 (`v0.20.1`)**: 5인 심사위원 패널 · 10개 클라우드(OpenRouter, **ImagineArt 2.0 & Seedance 2.5** 포함, `#67`) + 커스텀 릴레이 진단 + WanGP / 4 ComfyUI 팩 · 15~30초 히어로 샷 · 로컬 TTS 5종 + 발음 사전 · 클라우드/로컬 립싱크 · Foley 효과음 · 10종 키네틱 카드 + 3레이어 뎁스 매트 · 비트 싱크 · `VIDEO.md` 분석 · VLM 검수 · 오프라인 `review.html` · N×M 변형 매트릭스 · CapCut / 젠잉 / OTIO / EDL · 표준 `shot-manifest.json` v1.0 · `clipforge-mcp v0.6.1` (46개 도구) · 통합 에이전트 플러그인 + `install.md` · 0 Critical / 0 High 보안 + 주간 감사 · 5개 언어 README + Homebrew / Scoop · 1,550+ Vitest 테스트 · Desktop + Docker + Node 24 / Windows CI.

**다음 계획**:
- [ ] 앱 내 멀티트랙 비주얼 타임라인 에디터 (대사 / BGM / SFX / 오버레이 / 자막)
- [ ] 부분 샷 보정을 위한 앱 내 비주얼 영역 마스크 에디터

기여를 환영합니다! **[CONTRIBUTING.md](CONTRIBUTING.md)** (신규 프로바이더 10항목 체크리스트 포함), **[docs/CONTRIBUTING-PROVIDERS.md](docs/CONTRIBUTING-PROVIDERS.md)**, **[SECURITY.md](SECURITY.md)**, **[CODE_OF_CONDUCT.md](CODE_OF_CONDUCT.md)**를 읽어주세요.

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

## 라이선스

[AGPL-3.0-only](LICENSE) © 2026 xixihhhh — 수정 및 SaaS 형태 재배포 시 오픈소스 공개와 저작자 표시를 유지해야 합니다.

<sub>ClipForge는 독립적인 오픈소스 프로젝트이며 TikTok, Douyin, Kuaishou, Xiaohongshu, CapCut, Jianying, YouTube, OpenAI, Microsoft 및 나열된 모델 제공업체와 공식적인 관련이 없습니다.</sub>
