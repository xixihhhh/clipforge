<p align="center"><strong>Open AI Video Suite</strong>: <a href="https://xixihhhh.github.io/">Hub</a> · <a href="https://github.com/xixihhhh/hotclip">HotClip (Recortes)</a> · <a href="https://github.com/xixihhhh/ai-short-drama-skill">Dramake (Director de Drama)</a> · <strong>ClipForge (Fábrica de Video E-Commerce)</strong></p>
> Para Agentes de IA: consulta [install.md](install.md)

<p align="center"><img src="docs/banner.en.webp" alt="ClipForge — generador open-source de videos cortos de e-commerce con IA: convierte una foto de producto en anuncios que venden para TikTok Shop, Reels y Shorts" width="820"/></p>

<div align="center">

**[English](README.md) | [简体中文](README.zh-CN.md) | [日本語](README.ja.md) | [한국어](README.ko.md) | [Español](README.es.md)** · **[Sitio Web](https://xixihhhh.github.io/clipforge/en.html)** · **[Galería Visual Interactiva](https://xixihhhh.github.io/clipforge/gallery.html)** · **[Tutorial para Principiantes](TUTORIAL.en.md)**

<p>
  <img src="https://github.com/xixihhhh/clipforge/actions/workflows/ci.yml/badge.svg" alt="CI" />
  <img src="https://img.shields.io/badge/License-AGPL%20v3-blue?style=flat-square" alt="License: AGPL v3" />
  <img src="https://img.shields.io/badge/Next.js-16-black?style=flat-square&logo=next.js" alt="Next.js 16" />
  <img src="https://img.shields.io/badge/FFmpeg-compositing-007808?style=flat-square&logo=ffmpeg" alt="FFmpeg" />
  <img src="https://img.shields.io/badge/AI-35%2B%20curated%20%2F%20200%2B%20live-FF6F00?style=flat-square" alt="AI Multi-Model" />
  <img src="https://img.shields.io/badge/MCP-clipforge--mcp%20v0.6.2%20(46%20tools)-7C3AED?style=flat-square" alt="clipforge-mcp v0.6.2" />
  <a href="https://skills.sh/xixihhhh/clipforge"><img src="https://skills.sh/b/xixihhhh/clipforge" alt="Agent Skill installs" /></a>
</p>

</div>

# ClipForge — Fábrica Open-Source de Videos Cortos de E-Commerce con IA

**1. Prueba local gratuita sin clave.** Abre `/examples/showcase`, copia un ejemplo y edita los subtítulos y el precio sin volver a generar el vídeo con IA.

**2. Generación opcional con API.** Para crear planos nuevos, configura un proveedor. Recibirá tus entradas y puede cobrar por el uso.

> <sub>Anteriormente 『**带货剪手** / daihuo-jianshou』— el repositorio, las estrellas y el historial completo continúan aquí.</sub>

---

## Cómo iniciar ClipForge

**Docker** incluye FFmpeg. La imagen GHCR de `linux/amd64` ocupa unos **308 MB** comprimida. Apple Silicon requiere emulación. El tiempo depende de la conexión y del equipo.

```bash
docker run -d --platform linux/amd64 -p 127.0.0.1:3000:3000 -v clipforge-data:/data ghcr.io/xixihhhh/clipforge:0.20.2
# http://localhost:3000/examples/showcase
```

**2. Aplicación de Escritorio (Homebrew · Scoop · macOS `.dmg` · Windows `.exe` · Linux `.AppImage`)**

Los instaladores de macOS arm64 y Windows x64 no tienen firma de editor verificada. Si el sistema los bloquea, detén la instalación y comprueba el origen.

```bash
# macOS (Homebrew Cask)
brew install --cask xixihhhh/tap/clipforge

# Windows (Scoop)
scoop bucket add xixihhhh https://github.com/xixihhhh/scoop-bucket && scoop install clipforge
```

También puedes descargar los instaladores con FFmpeg y SQLite incluidos desde [GitHub Releases](https://github.com/xixihhhh/clipforge/releases/latest) sin instalar Node.js. ¿Primera vez desplegando en local? Sigue paso a paso el [Tutorial para Principiantes](TUTORIAL.en.md).

**3. MCP para Agentes de IA sin Clonar (`clipforge-mcp v0.6.2` — 46 herramientas) y Skills:**

```bash
# Conecta Claude Code / Codex / Cursor / OpenClaw sin clonar (tarball verificado en GitHub Releases)
npx -y --package https://github.com/xixihhhh/clipforge/releases/download/v0.20.2/clipforge-mcp-0.6.2.tgz clipforge-mcp

# Instala las skills (`clipforge-video` + `script-judges`) en más de 70 hosts de agentes
npx skills add xixihhhh/clipforge
```

> Configuración completa para Claude Code, Codex, Cursor, OpenClaw y resolución de problemas en **[install.md](install.md)** y **[mcp/README.md](mcp/README.md)**.

**4. Ejecución desde Código Fuente (requiere `pnpm` — nunca uses `npm install`):**

```bash
git clone https://github.com/xixihhhh/clipforge.git && cd clipforge
corepack enable && pnpm install && pnpm dev
```

---

## Ejemplo de pago con Seedance 2.5

**Entrada: una sola foto de producto + una frase.** El panel de 5 jueces reescribió el clásico *"hola a todos, hoy les recomiendo…"* a *"esto literalmente salvó mi presupuesto de Starbucks"* → una cuadrícula storyboard 3×3 fijó persona, habitación y producto en una sola generación → una llamada produjo la pieza de 4 cortes nativos con voz sincronizada:

<table>
  <tr>
    <th align="center">① Entrada: una foto de producto</th>
    <th align="center">② Storyboard 3×3 automático (1 gen)</th>
    <th align="center">③ Salida: video de 4 cortes (voz nativa)</th>
  </tr>
  <tr>
    <td align="center"><img src="docs/videos/input-coffee.jpg" width="210" alt="Entrada: foto de producto de concentrado de café cold brew"/></td>
    <td align="center"><img src="docs/videos/grid-coffee.jpg" width="210" alt="Cuadrícula storyboard 3x3 generada automáticamente"/></td>
    <td align="center"><a href="https://xixihhhh.github.io/clipforge/videos/demo-coffee-film.mp4"><img src="docs/videos/demo-coffee-preview.gif" width="210" alt="Vista previa automática: video de 4 cortes — clic para ver con sonido"/></a><br/><sub>▶️ Vista previa automática · Clic para MP4 completo con audio</sub></td>
  </tr>
</table>

Más resultados del mismo flujo (presentadora en chino y UGC en inglés para licuadora portátil):

<table>
  <tr>
    <td align="center"><img src="docs/videos/input-coffee.jpg" width="100" alt="Foto de café"/></td>
    <td align="center">→</td>
    <td align="center"><a href="https://xixihhhh.github.io/clipforge/videos/demo-coffee.mp4"><img src="docs/videos/poster-coffee.jpg" width="100" alt="Presentación en chino"/></a><br/><sub>🎙️ Presentación ZH 12 s</sub></td>
    <td align="center" width="32"></td>
    <td align="center"><img src="docs/videos/input-blender.jpg" width="100" alt="Foto de licuadora portátil"/></td>
    <td align="center">→</td>
    <td align="center"><a href="https://xixihhhh.github.io/clipforge/videos/demo-blender-en.mp4"><img src="docs/videos/poster-blender-en.jpg" width="100" alt="UGC en inglés"/></a><br/><sub>🌍 UGC en inglés 12 s</sub></td>
  </tr>
</table>

---

## ✨ Novedades en `v0.20.2` y Capacidades Clave

- **Lightricks LTX-2.5 (`asOf: "2027-01-02"`), Parches de Línea de Tiempo y Auditoría C2PA (`v0.20.2`)**: Incorpora `fal-ai/ltx-2.5/text-to-video/fast` (hasta 20 s / 1440p / multi-toma / Audio-to-Video) y `pro` (hasta 10 s / 720p·1080p / DFR texto nítido), motor no destructivo **Timeline Patch + Undo** compatible con CutBridge `v0.9.0` (`clipforge_apply_timeline_patch`), auditoría comercial **C2PA por toma** (`clipforge.provenance.v1` / `clipforge_export_provenance`), endurecimiento IPv6 SSRF (`#85`), 4 alertas Dependabot resueltas y **`clipforge-mcp v0.6.2` (46 herramientas MCP)**.
- **Alibaba HappyWan (45 s / 70 Referencias) y Renovación de Modelos**: Añade **Alibaba HappyWan / Prime** (tomas continuas de hasta **45 s**, `480p/720p/1080p` 24fps, audio nativo en 30+ idiomas, hasta **70 referencias multimodales**: 50 imágenes + 10 vídeos + 10 audios, `videoEdit` y `videoExtend`) en Alibaba Bailian, fal.ai y OpenRouter, junto a **Sand.ai MAGI-2.5** (70 refs), **MAGI-2** (20 refs), **Seedance 2.6**, **Meta Muse Video 2**, **Wan 3.0**, **Veo 3.1**, **Vidu Q3**, **Kling 4.0** y **LTX-2** con metadatos de ciclo de vida (`active` | `legacy` | `deprecated`).
- **Protección ante el cierre de OpenAI Sora (`MODEL_DEPRECATED`, 410)**: Elimina `sora-2` / `sora-2-pro` (retirados el 2026-09-24) de los catálogos por defecto y bloquea localmente cualquier llamada heredada sin peticiones externas ni gasto.
- **Sandbox Offline Actualizado y `clipforge-mcp v0.6.2`**: Muestra insignias `active` / `legacy` / `deprecated` en Ajustes (`?tab=sandbox`) y valida offline con 0 peticiones el bloqueo de `sora-2`, `muse-video-2` (720p/30s), `magi-2` (20 refs) y `magi-2.5` (70 refs), manteniendo 0 errores / 0 advertencias de ESLint y 46 herramientas MCP.

> Tabla completa de funciones, los 35+ modelos curados / 200+ en vivo y referencia CLI: **[docs/FEATURES.md](docs/FEATURES.md)**
> Historial completo `v0.8.90–v0.20.2`: **[docs/CHANGELOG-SUMMARY.md](docs/CHANGELOG-SUMMARY.md)** · **[Notas de versión v0.20.2](docs/releases/v0.20.2.md)**

| Capacidad | Por qué importa |
|---|---|
| 🚀 **Doble Ruta Gratis / IA ($0 o BYOK)** | Los cambios de subtítulos locales son gratuitos. Comprueba las tarifas antes de usar una API externa. |
| 🔒 **Fidelidad de Producto y Hero Shot 15–30 s** | Image-to-image bloquea tu SKU real (`GPT Image 2`, `GPT Image 2.6 Flare`, `Seedream 5.0`); cuadrícula 3×3 + hoja de 4 vistas alimentan a **Seedance 2.5 / Wan 3.0 / MiniMax H3** para piezas con cortes nativos. |
| 🎙️ **5 TTS Locales + Lip-Sync + Foley** | **IndexTTS-2.5**, **Qwen3-TTS**, **Kokoro-FastAPI**, **CosyVoice 2/3** y **MOSS-TTS-Nano** sin costo de API + diccionario de pronunciación de marcas; **lip-sync nube/local** (`30–90 s+`) y SFX opcional con **MMAudio / HunyuanVideo-Foley**. |
| 🖥️ **WanGP (6–12 GB VRAM) + 4 Packs ComfyUI** | Ejecuta flujos cuantizados `int8`/`fp8` en local a $0 de nube — [`workflows/comfyui/`](workflows/comfyui/) cubre recorte+iluminación, probador virtual, video VACE e InfiniteTalk; además incluye **Relay Personalizado y diagnóstico en 1 clic (`#59`)**. |
| 🏷️ **10 Tarjetas Dinámicas + Depth Matte 3 Capas** | Overlays deterministas SVG→PNG (`price-drop-slam`, `live-comment-box`, `ticking-checklist`, `tactile-receipt`, `before-after-wipe` + 5 base) con máscara de profundidad detrás del presentador y cero texto alucinado — **[probar en vivo](https://xixihhhh.github.io/clipforge/gallery.html)**. |
| 🔬 **Beat-Sync, `VIDEO.md`, Crítico VLM y `review.html`** | Ajuste al ritmo por FFmpeg puro, desglose forense **`VIDEO.md`** con planes Depth/Pose libres de marcas ajenas, **crítico VLM** ($0 en reubicación automática vs reparación acotada) y **`review.html`** offline con marco de teléfono 9:16. |
| 📦 **Matriz N×M y Entrega a Editores NLE** | Compila matrices `Gancho × Voz × Idioma × CTA` bajo presupuesto máximo; exporta **borradores editables de CapCut / Jianying**, líneas de tiempo **OTIO / EDL / CSV** con pistas WAV separadas y puente borrador-primero hacia **Postiz / `social-auto-upload`**. |
| 🚦 **Cumplimiento y Seguridad por Defecto** | Etiquetas AIGC explícitas e implícitas (GB 45438-2025), escáner de términos prohibidos en publicidad, bloqueo QR externo, medidor de proporción real vs IA, Next.js `16.4.6` + `sharp >= 0.35.6`, defensa SSRF y bloqueo SVG ([SECURITY.md](SECURITY.md) · [PRIVACY.md](PRIVACY.md)). |

### Vista Previa de la Interfaz

| Estudio · Ruta Gratis vs IA | Puerta de Guion · Revisa el precio | Modo Director · 391 Recetas |
|:---:|:---:|:---:|
| ![Studio](docs/screenshots/01-home.en.png) | ![Script gate](docs/screenshots/04-script.en.png) | ![Director form](docs/screenshots/03-new.en.png) |
| **Composición · TTS / Subtítulos / Tarjetas** | **Exportación · Multiplataforma** | **Lotes y Matriz de Variantes** |
| ![Compose](docs/screenshots/04b-video.en.png) | ![Export](docs/screenshots/05-export.en.png) | ![Batch](docs/screenshots/06-batch.en.png) |

---

## ✅ Cumplimiento y Modelos Destacados

**Cumplimiento activo por defecto (sin configuración):**
- **Doble Etiquetado AIGC (GB 45438-2025)**: añade insignia de apertura (≥2 s), incrusta metadatos implícitos en el archivo y genera texto de divulgación listo para copiar.
- **Puerta Pre-Publicación y Ley Publicitaria (`clipforge gate --strict`)**: detecta superlativos, afirmaciones médicas/no probadas y falsa urgencia con sugerencias concretas de reescritura, además de medir la proporción real vs IA.
- **Control de Gasto y Seguridad**: **720p** por defecto (evita sobrecostos de ~4,5× por escalado 1080p), verificaciones `spendCapUsd` / `dryRun`, descargas protegidas contra SSRF (`redirect: "error"`), bloqueo de SVG y ejecución de FFmpeg sin shell.

**Modelos insignia y motores locales** (catálogo completo de 35+ curados / 200+ dinámicos en [docs/FEATURES.md](docs/FEATURES.md)):

| Categoría | Modelos / Motores Destacados | Plataformas / Local |
|---|---|---|
| **Video y Hero Shot** | **Seedance 2.5** (4–30 s con voz nativa), **Wan 3.0 / Prime** (~$0.04/s), **MiniMax H3** (2K estéreo), Kling O3, Veo 3.1 | Atlas Cloud, fal.ai, ImagineArt, Volcengine, Bailian, Replicate, Relay Personalizado (`#59`), **Local WanGP / ComfyUI / LTX-2.5** |
| **Imagen Fiel al Producto** | **GPT Image 2.6 Flare**, **GPT Image 2** (+edición), **ImagineArt 2.0** (+edición), Seedream 5.0 Lite, Nano Banana 2, FLUX.2 Pro | Atlas Cloud, fal.ai, ImagineArt, OpenAI, Volcengine, SiliconFlow |
| **TTS, Lip-Sync y Foley** | **Edge TTS** (`zh/en/ja/ko/es/fr/de`, reintento 403), **IndexTTS-2.5**, **Qwen3-TTS**, **Kokoro**, **CosyVoice 2/3**, **MOSS-TTS-Nano**, **InfiniteTalk**, **MMAudio** | Integrado sin clave, local $0 GPU/CPU, fal.ai y Atlas Cloud |

> **Stack**: Next.js 16 · React 19 · TypeScript 6 (strict) · Tailwind CSS 4 · SQLite + Drizzle ORM · FFmpeg · `sharp >= 0.35.6` · Vitest (1,500+ pruebas) · Electron + Docker CI.

---

## 🆚 Comparativa: Externalización y Herramientas Similares vs ClipForge

| Dimensión | **ClipForge** | Ensambladores OSS Clásicos | SaaS Comerciales de Video IA | Edición Manual / Agencias |
|---|:---:|:---:|:---:|:---:|
| **Fidelidad de foto del producto** | ✅ Bloqueo SKU image-to-image | ❌ Solo stock, sin tu SKU | ⚠️ Parcial, según modelo | ➖ Composición manual |
| **Planos en movimiento y Hero Shot** | ✅ i2v + Hero Shot 15–30 s con voz + WanGP/ComfyUI local | ❌ Presentación / recortes stock | ✅ Solo pago en la nube | ➖ Rodaje y edición (1–3 días) |
| **Voz, Lip-Sync y Guiones** | ✅ Panel de 5 jueces, 10 estilos, Edge + 5 TTS locales, lip-sync | ❌ Narrador único | ⚠️ Plantillas de avatares | ❌ Locución manual |
| **Tarjetas Dinámicas y Matriz N×M** | ✅ 10 tarjetas código + depth matte + matriz N×M con tope | ❌ | ⚠️ Plantillas cerradas | ➖ Keyframes manuales |
| **Cumplimiento y Control de Gasto** | ✅ GB 45438 + escáner publicitario + 720p + `spendCapUsd` | ❌ | ❌ Solo mercados externos | ⚠️ Revisión humana |
| **Costo, Privacidad y Entrega NLE** | ✅ **Ruta $0**, AGPL-3.0 local, CapCut/Jianying/OTIO/EDL | ✅ Local | ❌ Cobro por video / marca / nube | ❌ Alto costo por pieza |
| **Ecosistema de Agentes** | ✅ `clipforge-mcp` (46 herramientas) + CLI + plugins universales | ⚠️ API limitada | ⚠️ API limitada | ❌ |

---

## 🧩 Ecosistema Open AI Video Suite (`shot-manifest.json` v1.0)

ClipForge forma parte de **Open AI Video Suite**: tres herramientas open-source que comparten el contrato portable y sin rutas absolutas **`shot-manifest.json` v1.0** (`tracks[].kind ∈ {"video","audio","subtitle","overlay"}`, solo planos visuales en `shots[]`):

```mermaid
flowchart LR
  HC["✂️ HotClip<br/>Video Largo → Clips Virales<br/>(Podcasts / Directos)"]
  DM["🎭 Dramake<br/>Idea / Novela → Storyboard<br/>(Biblia de Personajes + Diálogo)"]
  CF["🎬 ClipForge<br/>Fábrica E-Commerce<br/>(Hero Shot · Tarjetas · TTS · Lip-Sync)"]
  OUT["📦 Entregables<br/>MP4 · Matriz N×M · review.html<br/>CapCut / Jianying · OTIO / EDL"]

  HC -- "shot-manifest.json v1.0<br/>(cortes destacados + tiempos por palabra)" --> CF
  DM -- "shot-manifest.json v1.0<br/>(escenas + prompts + diálogos)" --> CF
  CF -- "shot-manifest.json v1.0<br/>(reedición / remix ida y vuelta)" --> HC
  CF --> OUT
```

| Proyecto | Rol | Punto de Entrada |
|---|---|---|
| 🌐 [**Open AI Video Suite Hub**](https://xixihhhh.github.io/) | Visión general, flujos y documentación del esquema | [xixihhhh.github.io](https://xixihhhh.github.io/) |
| ✂️ [**HotClip**](https://github.com/xixihhhh/hotclip) | Recortador viral de video largo 100% local con IA | Podcasts / directos → clips verticales + `shot-manifest.json` |
| 🎭 [**Dramake**](https://github.com/xixihhhh/ai-short-drama-skill) | Agent Skill de dirección para minidramas con IA | Ideas / guiones → hojas de personaje + storyboards + `shot-manifest.json` |
| 🎬 **ClipForge** (este repo) | Fábrica de producción para e-commerce y video corto | Producto / URL / tema / manifiesto → MP4, variantes, `review.html` y borradores NLE |

---

## ❓ Preguntas Frecuentes (FAQ)

- **¿Qué es gratis?** Las revisiones locales no requieren clave. Los servicios de IA pueden cobrar.
- **Datos.** La instancia elegida recibe tus archivos. Los servicios en línea reciben las entradas que envías. [Privacidad](PRIVACY.md).
- **¿Puedo seguir editando en CapCut / Jianying / Premiere / DaVinci?** Sí: exporta borradores editables de CapCut/Jianying (`clipforge_export_jianying_draft`) o líneas de tiempo OTIO/EDL/CSV con marcadores de ritmo, subtítulos y pistas WAV separadas.
- **¿Cómo conecto Claude Code, Codex, Cursor u OpenClaw?** Sigue **[install.md](install.md)** o ejecuta `npx skills add xixihhhh/clipforge` junto al tarball verificado de GitHub Releases en [mcp/README.md](mcp/README.md).
- **¿Qué plataformas e idiomas soporta?** TikTok Shop / Reels / Shorts (9:16), Xiaohongshu (3:4), Douyin, Kuaishou y WeChat Channels; TTS gratuito y doblaje en **`zh / en / ja / ko / es / fr / de`**; interfaz bilingüe EN / 中文.

---

## 🗺️ Hoja de Ruta y Contribuciones

**Publicado (`v0.20.2`)**: panel de 5 jueces · 10 nubes (incl. OpenRouter y **ImagineArt 2.0 y Seedance 2.5**, `#67`) + diagnóstico de relay + WanGP / 4 packs ComfyUI · Hero Shot 15–30 s · 5 TTS locales + diccionario SKU · lip-sync nube/local · Foley SFX · 10 tarjetas dinámicas + depth matte 3 capas · beat-sync · `VIDEO.md` forense · crítico VLM · `review.html` offline · matriz N×M · exportación CapCut/Jianying/OTIO/EDL · `shot-manifest.json` v1.0 canónico · `clipforge-mcp v0.6.2` (46 herramientas) · plugins universales + `install.md` · 0 alertas Critical/High + auditoría semanal · READMEs en 5 idiomas + Homebrew/Scoop · 1,550+ pruebas Vitest · Desktop + Docker + CI Node 24 / Windows.

**Próximamente**:
- [ ] Editor visual multipista integrado en la app (diálogo / BGM / SFX / overlays / subtítulos)
- [ ] Editor visual de máscaras de región para reparaciones localizadas de plano

¡Las contribuciones son bienvenidas! Lee **[CONTRIBUTING.md](CONTRIBUTING.md)** (incluye la lista de verificación de 10 puntos para nuevos proveedores), **[docs/CONTRIBUTING-PROVIDERS.md](docs/CONTRIBUTING-PROVIDERS.md)**, **[SECURITY.md](SECURITY.md)** y **[CODE_OF_CONDUCT.md](CODE_OF_CONDUCT.md)**.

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

## Licencia

[AGPL-3.0-only](LICENSE) © 2026 xixihhhh — las modificaciones y redistribuciones como SaaS deben permanecer open-source y conservar la atribución.

<sub>ClipForge es un proyecto independiente de código abierto sin afiliación con TikTok, Douyin, Kuaishou, Xiaohongshu, CapCut, Jianying, YouTube, OpenAI, Microsoft ni ninguno de los proveedores de modelos listados.</sub>
