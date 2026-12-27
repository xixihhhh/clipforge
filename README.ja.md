<p align="center"><strong>Open AI Video Suite</strong>：<a href="https://xixihhhh.github.io/">Hub</a> · <a href="https://github.com/xixihhhh/hotclip">HotClip（切り抜き）</a> · <a href="https://github.com/xixihhhh/ai-short-drama-skill">Dramake（ショートドラマ監督）</a> · <strong>ClipForge（EC 動画ファクトリー）</strong></p>
> AI エージェント向けセットアップガイド：[install.md](install.md)

<p align="center"><img src="docs/banner.en.webp" alt="ClipForge — オープンソース AI EC ショート動画ファクトリー：商品写真 1 枚から売れる TikTok Shop / Reels / Shorts 動画を自動生成" width="820"/></p>

<div align="center">

**[English](README.md) | [简体中文](README.zh-CN.md) | [日本語](README.ja.md) | [한국어](README.ko.md) | [Español](README.es.md)** · **[公式サイト](https://xixihhhh.github.io/clipforge/en.html)** · **[ビジュアルギャラリー](https://xixihhhh.github.io/clipforge/gallery.html)** · **[初心者チュートリアル](TUTORIAL.en.md)**

<p>
  <img src="https://github.com/xixihhhh/clipforge/actions/workflows/ci.yml/badge.svg" alt="CI" />
  <img src="https://img.shields.io/badge/License-AGPL%20v3-blue?style=flat-square" alt="License: AGPL v3" />
  <img src="https://img.shields.io/badge/Next.js-16-black?style=flat-square&logo=next.js" alt="Next.js 16" />
  <img src="https://img.shields.io/badge/FFmpeg-compositing-007808?style=flat-square&logo=ffmpeg" alt="FFmpeg" />
  <img src="https://img.shields.io/badge/AI-35%2B%20curated%20%2F%20200%2B%20live-FF6F00?style=flat-square" alt="AI Multi-Model" />
  <img src="https://img.shields.io/badge/MCP-clipforge--mcp%20v0.3.5%20(41%20tools)-7C3AED?style=flat-square" alt="clipforge-mcp v0.3.5" />
  <a href="https://skills.sh/xixihhhh/clipforge"><img src="https://skills.sh/b/xixihhhh/clipforge" alt="Agent Skill installs" /></a>
</p>

</div>

# ClipForge — オープンソース AI EC ショート動画ファクトリー

> **商品写真 1 枚、商品 URL、テーマ 1 行、または `shot-manifest.json` v1.0 から、売れるショート動画を自動制作。** AI が訴求ポイントを抽出し、**5 人の辛口審査員パネル**が磨き上げた 10 スタイルの販促・ミニドラマ台本を作成。**商品写真の実物をロックして崩さず**、リアルな動画カット（または 15〜30 秒の音声付きワンコール本編）を生成し、ナレーション・10 種のモーション付きコード描画オーバーレイカード・字幕・BGM を自動合成します。**TikTok Shop / Reels / Shorts / Douyin / Kuaishou / Xiaohongshu** 向け書き出し、**N×M A/B バリアントマトリクス**、オフラインのスマホ枠付き **`review.html`** レビュー画面、さらに**編集可能な CapCut / 剪映ドラフト**まで一貫対応。**デフォルト 0 キー・完全無料パス・透かしなし・データ 100% ローカル保存。**
>
> <sub>旧称『**带货剪手** / daihuo-jianshou』— リポジトリ・Star・履歴はすべてそのまま引き継がれています。</sub>

---

## 🚀 30 秒で起動

**1. Docker（最速のセルフホスト — FFmpeg・`drawtext`・日中韓フォント同梱）：**

```bash
docker run -d -p 3000:3000 -v clipforge-data:/data ghcr.io/xixihhhh/clipforge:0.15.0
# http://localhost:3000 を開くだけで、API キーなしですぐに最初の 1 本を書き出せます
```

**2. デスクトップアプリ（Homebrew・Scoop・macOS `.dmg`・Windows `.exe`・Linux `.AppImage`）：**

```bash
# macOS (Homebrew Cask)
brew install --cask xixihhhh/tap/clipforge

# Windows (Scoop)
scoop bucket add xixihhhh https://github.com/xixihhhh/scoop-bucket && scoop install clipforge
```

または FFmpeg と SQLite を同梱したインストーラーを [GitHub Releases](https://github.com/xixihhhh/clipforge/releases/latest) から直接ダウンロードできます（Node.js 不要）。初めてセルフホストされる方は画面付き手順の [初心者チュートリアル](TUTORIAL.en.md) をご覧ください。

**3. クローン不要の AI エージェント MCP（`clipforge-mcp v0.3.5` — 全 41 ツール）＆ Skills：**

```bash
# リポジトリのクローン不要で Claude Code / Codex / Cursor / OpenClaw に即接続（検証済み GitHub Release tarball）
npx -y --package https://github.com/xixihhhh/clipforge/releases/download/v0.15.0/clipforge-mcp-0.3.5.tgz clipforge-mcp

# 70 以上のエージェントホストへスキル（clipforge-video + script-judges）を一括導入
npx skills add xixihhhh/clipforge
```

> Claude Code / Codex / Cursor / OpenClaw の詳細設定とトラブルシューティングは **[install.md](install.md)** と **[mcp/README.md](mcp/README.md)** を参照してください。

**4. ローカルソース起動（`pnpm` 必須 — `npm install` は使用しないでください）：**

```bash
git clone https://github.com/xixihhhh/clipforge.git && cd clipforge
corepack enable && pnpm install && pnpm dev
```

---

## 🎬 実測サンプル：商品写真 1 枚 → そのまま投稿できる動画（Seedance 2.5 実証）

**入力は商品写真 1 枚＋ひとことだけ。** 5 人の審査員パネルが「皆さんこんにちは、今日ご紹介するのは…」という広告臭い初稿を「これのおかげでスタバ代が本当に助かった」へ書き直し → 3×3 絵コンテグリッド 1 回の生成で人物・部屋・商品を固定 → 4 カット構成＆自然な肉声セリフの本編を 1 コールで生成しました。

<table>
  <tr>
    <th align="center">① 入力：商品写真 1 枚</th>
    <th align="center">② 自動 3×3 絵コンテ（1 回生成）</th>
    <th align="center">③ 出力：4 カット本編（肉声付き）</th>
  </tr>
  <tr>
    <td align="center"><img src="docs/videos/input-coffee.jpg" width="210" alt="入力：コールドブリューコーヒー濃縮液の商品写真"/></td>
    <td align="center"><img src="docs/videos/grid-coffee.jpg" width="210" alt="自動生成された 3x3 絵コンテグリッド"/></td>
    <td align="center"><a href="https://xixihhhh.github.io/clipforge/videos/demo-coffee-film.mp4"><img src="docs/videos/demo-coffee-preview.gif" width="210" alt="自動再生プレビュー：4 カット本編（クリックで音声付きフル動画）"/></a><br/><sub>▶️ 自動プレビュー · クリックで音声付き MP4 を再生</sub></td>
  </tr>
</table>

同じパイプラインによる追加サンプル（中国語トークヘッド ＆ 英語 UGC ポータブルブレンダー）：

<table>
  <tr>
    <td align="center"><img src="docs/videos/input-coffee.jpg" width="100" alt="コーヒー商品写真"/></td>
    <td align="center">→</td>
    <td align="center"><a href="https://xixihhhh.github.io/clipforge/videos/demo-coffee.mp4"><img src="docs/videos/poster-coffee.jpg" width="100" alt="中国語トークヘッド"/></a><br/><sub>🎙️ 中国語トーク 12 秒</sub></td>
    <td align="center" width="32"></td>
    <td align="center"><img src="docs/videos/input-blender.jpg" width="100" alt="ポータブルブレンダー写真"/></td>
    <td align="center">→</td>
    <td align="center"><a href="https://xixihhhh.github.io/clipforge/videos/demo-blender-en.mp4"><img src="docs/videos/poster-blender-en.jpg" width="100" alt="英語 UGC トークヘッド"/></a><br/><sub>🌍 英語 UGC トーク 12 秒</sub></td>
  </tr>
</table>

---

## ✨ `v0.15.0` の新機能とコアハイライト

`/examples/showcase` でコーヒー、横長の SaaS 発表動画、縦長のポッドキャスト引用カードを選べます。キーなしで画像と字幕を差し替え、ローカルで書き出せます。書き出し画面で字幕や価格を修正すると、元動画と音声を維持したまま、字幕、編集用下書き、ショット別の変更履歴 `revision-diff.json` を生成します。追加のモデル費用は $0.00 です。画像、動画、音声生成の OpenRouter は任意で、利用料が発生する場合があります。

> 全機能一覧・35 以上の厳選モデル / 200 以上の動的モデル・CLI リファレンス：**[docs/FEATURES.md](docs/FEATURES.md)**
> `v0.8.90–v0.15.0` 更新履歴：**[docs/CHANGELOG-SUMMARY.md](docs/CHANGELOG-SUMMARY.md)** · **[v0.15.0 リリースノート](docs/releases/v0.15.0.md)**

| 機能 | 選ばれる理由 |
|---|---|
| 🚀 **無料 / AI の 2 パス（¥0 または BYOK）** | キー不要素材（`Openverse` / `Wikimedia`）＋ Edge / ローカル TTS ＋ローカル FFmpeg で **¥0 書き出し**。AI 動画生成は秒単価を事前明示し（デフォルト **720p** ＋ `spendCapUsd` 上限）、1 回の確認クリックのみで課金。 |
| 🔒 **商品実物ロック ＆ 15〜30 秒ヒーローショット** | Image-to-Image で実物 SKU を忠実に保持（`GPT Image 2`, `GPT Image 2.6 Flare`, `Seedream 5.0`）。3×3 グリッド＋4 方向キャラ設定シートから **Seedance 2.5 / Wan 3.0 / MiniMax H3** が自然なカット割り付き本編を生成。 |
| 🎙️ **次世代ローカル TTS 5 種 ＋ リップシンク ＋ 効果音** | API 課金ゼロの **IndexTTS-2.5 / Qwen3-TTS / Kokoro-FastAPI / CosyVoice 2・3 / MOSS-TTS-Nano** と商品名読み辞書に対応。クラウド／ローカル両対応の **30〜90 秒超リップシンク**、任意で **MMAudio / HunyuanVideo-Foley** の環境音生成も利用可能。 |
| 🖥️ **WanGP（VRAM 6〜12 GB）＆ ComfyUI 4 パック** | 量子化 `int8`/`fp8` ワークフローでクラウド費 ¥0 のローカル生成を実現。同梱 [`workflows/comfyui/`](workflows/comfyui/) は切り抜き再ライティング・バーチャル試着・VACE 商品動画・InfiniteTalk に対応。**カスタムリレー直透＆ワンクリック疎通診断（`#59`）**も搭載。 |
| 🏷️ **10 種のモーション貼付カード ＋ 3 層深度マット** | 決定論的 SVG→PNG レンダリング（`price-drop-slam`, `live-comment-box`, `ticking-checklist`, `tactile-receipt`, `before-after-wipe` ほか 5 種）で AI 文字化けゼロ。人物の背後を通る 3 層深度マットに対応 — **[ライブプレビュー](https://xixihhhh.github.io/clipforge/gallery.html)**。 |
| 🔬 **ビート同期・`VIDEO.md` 解析・VLM 検品・`review.html`** | 純 FFmpeg のビート吸着、顔・ブランドを除去した Depth/Pose 制御計画、書き出し後 **VLM 検品**（枠外は ¥0 自動座標補正パッチを提案）、MP4 同梱のオフライン 9:16 スマホ枠 **`review.html`**。 |
| 📦 **N×M バリアントマトリクス ＆ プロ編集引き継ぎ** | 予算上限内で `フック × 声 × 言語 × CTA` の A/B テストを一括コンパイル。**CapCut / 剪映プロ編集用ドラフト**、分離 WAV ステム付き **OTIO / EDL / CSV** タイムライン出力、下書き優先の **Postiz / `social-auto-upload`** 連携に対応。 |
| 🚦 **コンプライアンス ＆ セキュリティ標準装備** | GB 45438-2025 明示＋暗黙 AIGC ラベル、広告法 NG ワード検査、外部誘導 QR ガード、実写/AI 比率メーター、Next.js `16.4.6` + `sharp >= 0.35.6`、SSRF・SVG 防御を標準有効化（[SECURITY.md](SECURITY.md) · [PRIVACY.md](PRIVACY.md)）。 |

### UI プレビュー

| スタジオ · 無料 / AI 選択 | 台本ゲート · 確認後のみ課金 | ディレクターモード · 391 テンプレート |
|:---:|:---:|:---:|
| ![Studio](docs/screenshots/01-home.en.png) | ![Script gate](docs/screenshots/04-script.en.png) | ![Director form](docs/screenshots/03-new.en.png) |
| **合成 · 音声 / 字幕 / オーバーレイ** | **書き出し · マルチプラットフォーム** | **バッチ生成 ＆ バリアントマトリクス** |
| ![Compose](docs/screenshots/04b-video.en.png) | ![Export](docs/screenshots/05-export.en.png) | ![Batch](docs/screenshots/06-batch.en.png) |

---

## ✅ コンプライアンス ＆ 対応モデル概要

**設定不要でデフォルト有効の安全・法令ガード：**
- **二重 AIGC 表示（GB 45438-2025 準拠）**：冒頭 2 秒以上の明示バッジ焼き込みと暗黙メタデータ書き込み＋コピペ用開示文を自動出力。
- **公開前ゲート ＆ 広告表現チェック（`clipforge gate --strict`）**：最上級表現・根拠なき効能表現・虚偽の緊急性を検出し言い換え案を提示。実写／AI 時間比率メーターも搭載。
- **コスト暴走防止 ＆ セキュリティ強化**：デフォルト **720p**（1080p アップスケールによる約 4.5 倍課金を回避）、`spendCapUsd` / `dryRun` 事前検証、SSRF 防御付きダウンロード（`redirect: "error"`）、SVG アップロード拒否、シェルレス FFmpeg 実行。

**主要対応モデル＆ローカルエンジン**（35 以上の厳選 / 200 以上の動的カタログ全体は [docs/FEATURES.md](docs/FEATURES.md)）：

| カテゴリ | 厳選モデル / エンジン | プラットフォーム / ローカル |
|---|---|---|
| **動画 ＆ ヒーローショット** | **Seedance 2.5**（4〜30 秒ネイティブ音声）、**Wan 3.0 / Prime**（約 $0.04/秒）、**MiniMax H3**（2K ステレオ）、Kling O3、Veo 3.1 | Atlas Cloud, fal.ai, ImagineArt, Volcengine, Bailian, Replicate, カスタムリレー（`#59`）, **ローカル WanGP / ComfyUI / LTX-2.5** |
| **商品実物保持 画像生成** | **GPT Image 2.6 Flare**, **GPT Image 2**（背景編集）, **ImagineArt 2.0**（編集対応）, Seedream 5.0 Lite, Nano Banana 2, FLUX.2 Pro | Atlas Cloud, fal.ai, ImagineArt, OpenAI, Volcengine, SiliconFlow |
| **音声合成・リップシンク・効果音** | **Edge TTS**（`zh/en/ja/ko/es/fr/de`, 403 リトライ対応）, **IndexTTS-2.5**, **Qwen3-TTS**, **Kokoro**, **CosyVoice 2/3**, **MOSS-TTS-Nano**, **InfiniteTalk**, **MMAudio** | 標準キー不要、ローカル ¥0 GPU/CPU、fal.ai・Atlas Cloud |

> **技術スタック**：Next.js 16 · React 19 · TypeScript 5 (strict) · Tailwind CSS 4 · SQLite + Drizzle ORM · FFmpeg · `sharp >= 0.35.6` · Vitest（1,500+ テスト）· Electron + Docker CI。

---

## 🆚 ツール比較：外注・既存ツール vs ClipForge

| 比較項目 | **ClipForge** | 従来の OSS 結合ツール | 商用 AI 動画 SaaS | 手動編集 / 制作外注 |
|---|:---:|:---:|:---:|:---:|
| **商品写真の忠実再現** | ✅ Image-to-Image で実物ロック | ❌ ストックのみ・商品不在 | ⚠️ モデル依存で部分的 | ➖ 手動合成 |
| **動的カット ＆ 本編生成** | ✅ i2v + 15〜30 秒音声付き本編 + ローカル WanGP/ComfyUI | ❌ スライドショー / 素材繋ぎ | ✅ クラウド課金のみ | ➖ 撮影・編集（1〜3 日） |
| **台本・音声・リップシンク** | ✅ 5 審査員・10 スタイル・Edge + ローカル TTS 5 種・リップシンク | ❌ 単一ナレーター | ⚠️ 固定アバター中心 | ❌ 手動収録 |
| **モーションカード ＆ N×M 検証** | ✅ 10 種コード描画 + 深度マット + 予算上限付き N×M マトリクス | ❌ | ⚠️ テンプレート固定 | ➖ 手動キーフレーム |
| **コンプライアンス ＆ 予算ガード** | ✅ GB 45438 + 広告表現検査 + 720p 標準 + `spendCapUsd` | ❌ | ❌ 海外向けのみ | ⚠️ 人力チェック |
| **コスト・プライバシー・NLE 連携** | ✅ **¥0 無料パス**・AGPL-3.0 ローカル・CapCut/剪映/OTIO/EDL | ✅ ローカル | ❌ 従量課金・透かし・クラウド送信 | ❌ 1 本あたりの外注費が高額 |
| **エージェントエコシステム** | ✅ `clipforge-mcp`（41 ツール）+ CLI + 各種プラグイン対応 | ⚠️ 限定 API | ⚠️ 限定 API | ❌ |

---

## 🧩 Open AI Video Suite 連携（`shot-manifest.json` v1.0）

ClipForge は **Open AI Video Suite** の一員です。3 つのオープンソースツールが絶対パスを含まないポータブル契約 **`shot-manifest.json` v1.0**（`tracks[].kind ∈ {"video","audio","subtitle","overlay"}`、`shots[]` は映像ショットのみ）を共有します。

```mermaid
flowchart LR
  HC["✂️ HotClip<br/>長尺動画 → バズ切り抜き<br/>(ポッドキャスト / ライブ配信)"]
  DM["🎭 Dramake<br/>アイデア / 小説 → 絵コンテ<br/>(キャラ設定 + セリフ)"]
  CF["🎬 ClipForge<br/>EC 動画ファクトリー<br/>(本編生成 · 貼付カード · TTS · 口パク)"]
  OUT["📦 納品物<br/>MP4 · N×M マトリクス · review.html<br/>CapCut / 剪映 · OTIO / EDL"]

  HC -- "shot-manifest.json v1.0<br/>(ハイライト切点 + 単語タイムコード)" --> CF
  DM -- "shot-manifest.json v1.0<br/>(シーン + プロンプト + セリフ)" --> CF
  CF -- "shot-manifest.json v1.0<br/>(再編集 / リミックス往復)" --> HC
  CF --> OUT
```

| プロジェクト | 役割 | 入口 |
|---|---|---|
| 🌐 [**Open AI Video Suite Hub**](https://xixihhhh.github.io/) | 全体概要・ワークフロー・スキーマ仕様 | [xixihhhh.github.io](https://xixihhhh.github.io/) |
| ✂️ [**HotClip**](https://github.com/xixihhhh/hotclip) | 100% ローカル AI 長尺動画クリッパー | ポッドキャスト・配信 → 縦型切り抜き＋`shot-manifest.json` |
| 🎭 [**Dramake**](https://github.com/xixihhhh/ai-short-drama-skill) | 監督級 AI ショートドラマ Agent Skill | アイデア・脚本 → キャラシート・絵コンテ＋`shot-manifest.json` |
| 🎬 **ClipForge**（本リポジトリ） | EC ＆ ショート動画量産ファクトリー | 商品 / URL / テーマ / マニフェスト → MP4・バリアント・`review.html`・NLE ドラフト |

---

## ❓ よくある質問（FAQ）

- **本当に API キーなし・無料で使えますか？** はい。`Openverse` + `Wikimedia Commons` の実写素材、`Edge TTS`（403 リトライ対応）/ 5 種のローカル TTS、ローカル FFmpeg の組み合わせにより **¥0・透かしなし** で書き出せます。AI 映像を使いたい時だけご自身のキー（[Atlas Cloud](https://www.atlascloud.ai/)、fal.ai、カスタムリレーなど）またはローカル ComfyUI / WanGP を接続してください。
- **データはどこに保存されますか？外部送信はありますか？** 100% ローカル保存（`./data`、Docker `/data`、または OS のアプリデータ領域）で、ClipForge 自身のテレメトリはゼロです。ネットワーク境界の詳細は **[PRIVACY.md](PRIVACY.md)** をご覧ください。
- **CapCut / 剪映 / Premiere / DaVinci で仕上げ編集できますか？** 可能です。編集可能な CapCut / 剪映ドラフト（`clipforge_export_jianying_draft`）や、マーカー・字幕・分離 WAV ステム付きの OTIO / EDL / CSV を書き出せます。
- **Claude Code / Codex / Cursor / OpenClaw への接続方法は？** **[install.md](install.md)** の手順に従い、`npx skills add xixihhhh/clipforge` と [mcp/README.md](mcp/README.md) 記載の GitHub Release tarball を設定してください。
- **対応プラットフォームと言語は？** TikTok Shop / Reels / Shorts (9:16)、Xiaohongshu (3:4)、Douyin、Kuaishou、WeChat Channels に対応。無料 TTS と吹き替えは **`zh / en / ja / ko / es / fr / de`** の 7 言語をサポートしています。

---

## 🗺️ ロードマップ ＆ コントリビューション

**実装済み（`v0.15.0`）**：5 審査員台本パネル · 9 クラウド（OpenRouter、**ImagineArt 2.0 ＆ Seedance 2.5** 含む、`#67`）＋カスタムリレー診断＋WanGP / 4 ComfyUI パック · 15〜30 秒ヒーローショット · ローカル TTS 5 種＋読み辞書 · クラウド／ローカル口パク · Foley 効果音 · 10 種モーションカード＋3 層深度マット · ビート同期 · `VIDEO.md` 解析 · VLM 検品 · オフライン `review.html` · N×M バリアントマトリクス · CapCut / 剪映 / OTIO / EDL · 標準 `shot-manifest.json` v1.0 · `clipforge-mcp v0.3.5`（41 ツール）· 各種エージェントプラグイン＋`install.md` · 0 Critical / 0 High セキュリティ＋週次監査 · 5 言語 README ＋ Homebrew / Scoop · 1,550+ Vitest テスト · Desktop / Docker / Node 24・Windows CI。

**今後の予定**：
- [ ] アプリ内マルチトラック・ビジュアルタイムラインエディタ（セリフ / BGM / 効果音 / カード / 字幕）
- [ ] 局所ショット修復向けのアプリ内ビジュアル領域マスクエディタ

コントリビューション大歓迎です！**[CONTRIBUTING.md](CONTRIBUTING.md)**（新規プロバイダー 10 項目チェックリスト付き）、**[docs/CONTRIBUTING-PROVIDERS.md](docs/CONTRIBUTING-PROVIDERS.md)**、**[SECURITY.md](SECURITY.md)**、**[CODE_OF_CONDUCT.md](CODE_OF_CONDUCT.md)** をご確認ください。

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

## ライセンス

[AGPL-3.0-only](LICENSE) © 2026 xixihhhh — 改変および SaaS としての再配布はオープンソース維持とクレジット表記が必要です。

<sub>ClipForge は独立したオープンソースプロジェクトであり、TikTok・Douyin・Kuaishou・Xiaohongshu・CapCut・Jianying・YouTube・OpenAI・Microsoft および掲載された各モデル提供元とは一切関係ありません。</sub>
