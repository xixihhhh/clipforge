/**
 * ImagineArt Provider
 * Based on the ImagineArt API (https://platform.imagine.art/docs)
 * - Submit image: POST /image/generate  body: { model, input }  (202, async)
 * - Submit video: POST /video/generate  body: { model, input }  (202, async)
 * - Poll:         GET  /generations/{id}/status
 * - Uploads:      POST /assets/files/uploads -> PUT signed URL -> GET /assets/files/{id}/status
 * - Auth:         Authorization: Bearer <key> (IMAGINE_API_KEY)
 *
 * The catalog rejects any input field a model does not list, so request bodies
 * below are built strictly from each model's published inputs (verified against
 * the public GET /models catalog). Curated models only, for now:
 * - imagineart-2.0        text-to-image  (prompt, aspect_ratio)
 * - imagineart-2.0-edit   image edit     (prompt, image_urls[1..3], aspect_ratio)
 * - seedance-2.5[-flash]  text-to-video  (prompt, resolution, duration, aspect_ratio)
 *   ...-frames            first/last frame (image_url, end_image_url, aspect_ratio: adaptive)
 *   ...-references        reference media  (reference_image_urls, reference_audio_urls, generate_audio)
 *
 * URL inputs must be public https URLs — data URIs and localhost paths are not
 * accepted — so local product photos are uploaded through the assets endpoint
 * first and referenced by their processed URL. That keeps the product image
 * itself (not a redrawn guess of it) in front of the edit/frames models.
 * The API key is only ever sent to api.imagine.art: the signed upload URL and
 * the signed output URLs never carry it.
 */
import { BaseProvider, ProviderError } from './base'
import type {
  ProviderConfig,
  ImageOptions,
  ImageResult,
  VideoOptions,
  VideoResult,
  TaskStatus,
  TaskStatusEnum,
  Model,
  MediaType,
} from './types'

export const IMAGINEART_BASE_URL = 'https://api.imagine.art/v1'

/** Aspect ratios imagineart-2.0 / imagineart-2.0-edit accept (edit also takes "auto") */
const IMAGE_RATIOS = ['1:1', '9:16', '16:9', '4:3', '3:4', '2:3', '3:2', '21:9', '4:5', '5:4']
/** Aspect ratios the Seedance 2.5 text/reference variants accept (frames is "adaptive" only) */
const VIDEO_RATIOS = ['16:9', '9:16', '1:1', '4:3', '3:4', '21:9']
/** Prompt cap shared by every curated model in the catalog */
const MAX_PROMPT_LENGTH = 2000
/** Asset upload cap (100 MB) */
const MAX_UPLOAD_BYTES = 100 * 1024 * 1024

interface ImagineArtEnvelope<T> {
  status?: string
  data?: T
  code?: number
  message?: string
  error?: string
}

interface ImagineArtGeneration {
  id?: string
  status?: string
  images?: Array<{ url?: string } | string>
  videos?: Array<{ url?: string } | string>
  error?: string | { message?: string }
  message?: string
}

interface ImagineArtUpload {
  id?: string
  upload_url?: string
  status?: string
  url?: string
  processed_url?: string
  file_url?: string
  asset_url?: string
  download_url?: string
}

/** Nearest catalog aspect ratio for a width/height pair, or undefined when no size was requested */
function nearestRatio(width: number | undefined, height: number | undefined, allowed: string[]): string | undefined {
  if (!width || !height) return undefined
  const target = Math.log(width / height)
  let best: string | undefined
  let bestDistance = Infinity
  for (const ratio of allowed) {
    const [w, h] = ratio.split(':').map(Number)
    const distance = Math.abs(Math.log(w / h) - target)
    if (distance < bestDistance) {
      bestDistance = distance
      best = ratio
    }
  }
  return best
}

/** Map requested dimensions to a Seedance resolution tier the model actually offers */
function pickResolution(width: number | undefined, height: number | undefined, allowed: string[]): string | undefined {
  if (!width || !height) return undefined
  const shortSide = Math.min(width, height)
  const wanted = shortSide <= 540 ? 480 : shortSide <= 900 ? 720 : 1080
  const tiers = allowed.map((r) => parseInt(r, 10)).sort((a, b) => a - b)
  // highest offered tier at or below the request (flash tops out at 720P),
  // otherwise the smallest offered tier
  const tier = [...tiers].reverse().find((t) => t <= wanted) ?? tiers[0]
  return `${tier}P`
}

const MIME_BY_EXT: Record<string, string> = {
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  webp: 'image/webp',
  gif: 'image/gif',
  mp4: 'video/mp4',
  webm: 'video/webm',
  mov: 'video/quicktime',
  mp3: 'audio/mpeg',
  wav: 'audio/wav',
  m4a: 'audio/mp4',
  ogg: 'audio/ogg',
}

export class ImagineArtProvider extends BaseProvider {
  readonly name = 'imagineart'
  readonly displayName = 'ImagineArt'

  constructor(config: ProviderConfig) {
    // The key belongs to api.imagine.art only. A stale/custom baseUrl in
    // settings must never redirect it to another host.
    super({ ...config, baseUrl: IMAGINEART_BASE_URL })
  }

  protected getAuthHeaders(): Record<string, string> {
    return { Authorization: `Bearer ${this.config.apiKey}` }
  }

  // ==================== image ====================

  async generateImage(options: ImageOptions): Promise<ImageResult> {
    this.assertNoUnsupportedImageParams(options)
    const references = [
      ...(options.referenceImageUrl ? [options.referenceImageUrl] : []),
      ...(options.referenceImageUrls ?? []).filter((u) => u !== options.referenceImageUrl),
    ]
    const modelId = this.resolveImageModel(options, references.length)
    const prompt = this.buildPrompt(options.prompt, options.negativePrompt)

    const input: Record<string, unknown> = { prompt }
    const ratio = nearestRatio(options.width, options.height, IMAGE_RATIOS)
    if (ratio) input.aspect_ratio = ratio
    else if (modelId === 'imagineart-2.0-edit') input.aspect_ratio = 'auto'
    if (references.length > 0) {
      input.image_urls = await Promise.all(references.map((u) => this.ensurePublicUrl(u, 'image')))
    }

    const taskId = await this.submit('/image/generate', modelId, input)
    // docs: poll images every 3s, give up after about 10 minutes
    const finalStatus = await this.pollTaskStatus(taskId, { interval: 3000, maxAttempts: 200 })
    const result = this.requireResult(finalStatus.result) as ImageResult
    result.modelId = modelId
    return result
  }

  private resolveImageModel(options: ImageOptions, referenceCount: number): string {
    if (options.modelId !== 'imagineart-2.0' && options.modelId !== 'imagineart-2.0-edit') {
      throw new ProviderError(
        `ImagineArt 暂不支持图片模型 "${options.modelId}"，可用: imagineart-2.0 / imagineart-2.0-edit`,
        'UNSUPPORTED_MODEL',
        this.name
      )
    }
    if (referenceCount > 3) {
      throw new ProviderError(
        `imagineart-2.0-edit 最多接受 3 张参考图，收到 ${referenceCount} 张`,
        'UNSUPPORTED_INPUT',
        this.name
      )
    }
    if (referenceCount > 0) {
      // product photo present: always the edit model, so the product stays itself
      return 'imagineart-2.0-edit'
    }
    if (options.mode === 'image-to-image' || options.modelId === 'imagineart-2.0-edit') {
      throw new ProviderError(
        'imagineart-2.0-edit 需要至少一张参考图（商品原图）',
        'UNSUPPORTED_INPUT',
        this.name
      )
    }
    return 'imagineart-2.0'
  }

  // ==================== video ====================

  async submitVideoTask(options: VideoOptions): Promise<{ taskId: string; modelId: string }> {
    this.assertNoUnsupportedVideoParams(options)
    if (options.referenceVideoUrl || options.referenceVideoUrls?.length) {
      throw new ProviderError(
        'ImagineArt Seedance 2.5 不接受参考视频（目录中无此输入），请改用参考图/参考音频，或换一个支持参考视频的平台',
        'UNSUPPORTED_INPUT',
        this.name
      )
    }

    const match = options.modelId.match(/^seedance-2\.5(-flash)?(-frames|-references)?$/)
    if (!match) {
      throw new ProviderError(
        `ImagineArt 暂不支持视频模型 "${options.modelId}"，可用: seedance-2.5 / seedance-2.5-flash（含 -frames / -references 变体）`,
        'UNSUPPORTED_MODEL',
        this.name
      )
    }
    const family = `seedance-2.5${match[1] ?? ''}`
    const flash = Boolean(match[1])
    const requestedVariant = match[2]?.slice(1) as 'frames' | 'references' | undefined

    const referenceImages = options.referenceImageUrls ?? []
    const referenceAudios = options.referenceAudioUrls ?? []
    const hasFrames = Boolean(options.firstFrameUrl || options.lastFrameUrl)
    const hasReferences = referenceImages.length > 0 || referenceAudios.length > 0

    if (options.lastFrameUrl && !options.firstFrameUrl) {
      throw new ProviderError('尾帧需要同时提供首帧', 'UNSUPPORTED_INPUT', this.name)
    }
    if (hasFrames && hasReferences) {
      // frames and references are separate catalog models; neither accepts the
      // other's inputs, so combining them would silently drop one side
      throw new ProviderError(
        'ImagineArt Seedance 2.5 的首尾帧与参考图/参考音频是两个独立模型，不能同一次提交，请二选一',
        'UNSUPPORTED_INPUT',
        this.name
      )
    }
    if (options.mode === 'image-to-video' && !hasFrames && !hasReferences) {
      throw new ProviderError('图生视频需要首帧或参考图', 'UNSUPPORTED_INPUT', this.name)
    }
    if (options.mode === 'video-to-video' && !hasReferences) {
      throw new ProviderError('参考生视频需要参考图或参考音频', 'UNSUPPORTED_INPUT', this.name)
    }
    if (referenceImages.length > 10) {
      throw new ProviderError(
        `seedance-2.5-references 最多接受 10 张参考图，收到 ${referenceImages.length} 张`,
        'UNSUPPORTED_INPUT',
        this.name
      )
    }
    const maxReferenceAudios = flash ? 5 : 10
    if (referenceAudios.length > maxReferenceAudios) {
      throw new ProviderError(
        `${family}-references 最多接受 ${maxReferenceAudios} 条参考音频，收到 ${referenceAudios.length} 条`,
        'UNSUPPORTED_INPUT',
        this.name
      )
    }

    const variant = requestedVariant ?? (hasFrames ? 'frames' : hasReferences ? 'references' : undefined)
    if (variant === 'frames' && !options.firstFrameUrl) {
      throw new ProviderError(`${family}-frames 需要首帧图片`, 'UNSUPPORTED_INPUT', this.name)
    }
    if (variant === 'references' && hasFrames) {
      throw new ProviderError(
        `${family}-references 不接受首尾帧，请改用 ${family}-frames 或去掉首尾帧`,
        'UNSUPPORTED_INPUT',
        this.name
      )
    }
    if (!variant && (hasFrames || hasReferences)) {
      // unreachable given the routing above; kept as a money-safety guard so a
      // future edit cannot bill text-to-video for an image-conditioned request
      throw new ProviderError('该请求需要 -frames 或 -references 变体', 'UNSUPPORTED_INPUT', this.name)
    }
    if (options.audioEnabled === false && variant !== 'references') {
      throw new ProviderError(
        'ImagineArt Seedance 2.5 仅在参考图/参考音频模式支持关闭生成音频，文生视频和首尾帧模式请开启音频或改用参考模式',
        'UNSUPPORTED_INPUT',
        this.name
      )
    }
    const modelId = variant ? `${family}-${variant}` : family

    // same convention as the Atlas adapter: native-audio models take the
    // voiceover copy inside the prompt
    let prompt = options.prompt
    if (options.audioEnabled && options.audioPrompt && !prompt.includes(options.audioPrompt)) {
      prompt = `${prompt}. ${options.audioPrompt}`
    } else if (options.audioEnabled && options.voiceover && !options.audioPrompt) {
      prompt = `${prompt}. 旁白: "${options.voiceover}"`
    }
    prompt = this.buildPrompt(prompt, options.negativePrompt)

    const input: Record<string, unknown> = { prompt }
    const resolution = pickResolution(options.width, options.height, flash ? ['480P', '720P'] : ['480P', '720P', '1080P'])
    if (resolution) input.resolution = resolution
    if (options.duration != null) {
      if (!Number.isFinite(options.duration)) {
        throw new ProviderError('视频时长无效', 'UNSUPPORTED_INPUT', this.name)
      }
      // catalog range is 4-30s (integer); clamp like other adapters map to the nearest offered value
      input.duration = Math.min(30, Math.max(4, Math.round(options.duration)))
    }

    if (variant === 'frames') {
      // frames only accepts "adaptive": the first frame (the product shot) sets the ratio
      input.aspect_ratio = 'adaptive'
      input.image_url = await this.ensurePublicUrl(options.firstFrameUrl as string, 'image')
      if (options.lastFrameUrl) {
        input.end_image_url = await this.ensurePublicUrl(options.lastFrameUrl, 'image')
      }
    } else {
      const ratio = nearestRatio(options.width, options.height, VIDEO_RATIOS)
      if (ratio) input.aspect_ratio = ratio
      if (variant === 'references') {
        if (referenceImages.length > 0) {
          input.reference_image_urls = await Promise.all(
            referenceImages.map((u) => this.ensurePublicUrl(u, 'image'))
          )
        }
        if (referenceAudios.length > 0) {
          input.reference_audio_urls = await Promise.all(
            referenceAudios.map((u) => this.ensurePublicUrl(u, 'audio'))
          )
        }
        // generate_audio exists only on the references variant; the text/frames
        // variants have no such field and sending it would be a 400
        input.generate_audio = options.audioEnabled ?? false
      }
    }

    const taskId = await this.submit('/video/generate', modelId, input)
    return { taskId, modelId }
  }

  async generateVideo(options: VideoOptions): Promise<VideoResult> {
    const startTime = Date.now()
    const { taskId, modelId } = await this.submitVideoTask(options)
    const finalStatus = await this.waitForTask(taskId)
    const result = this.requireResult(finalStatus.result) as VideoResult
    result.modelId = modelId
    result.duration = options.duration
    result.processingTime = Date.now() - startTime
    result.hasAudio = options.audioEnabled ?? false
    return result
  }

  /** Docs: poll video every 5s, stop after about 10 minutes (120 attempts) */
  async waitForTask(
    taskId: string,
    options: { interval?: number; maxAttempts?: number } = {}
  ): Promise<TaskStatus> {
    return this.pollTaskStatus(taskId, {
      interval: options.interval ?? 5000,
      maxAttempts: options.maxAttempts ?? 120,
    })
  }

  // ==================== task status ====================

  async getTaskStatus(taskId: string): Promise<TaskStatus> {
    const envelope = await this.request<ImagineArtEnvelope<ImagineArtGeneration>>(
      `/generations/${encodeURIComponent(taskId)}/status`
    )
    const generation = envelope?.data
    if (!generation || typeof generation.status !== 'string') {
      throw new ProviderError('ImagineArt 任务状态响应缺少 data.status', 'INVALID_RESPONSE', this.name)
    }
    const status = this.mapStatus(generation.status)
    const taskStatus: TaskStatus = { taskId, status }
    if (status === 'failed') {
      const detail =
        typeof generation.error === 'string'
          ? generation.error
          : generation.error?.message ?? generation.message
      taskStatus.error = detail || 'ImagineArt 生成失败'
    }
    if (status === 'completed') {
      const videoUrls = this.outputUrls(generation.videos)
      const imageUrls = this.outputUrls(generation.images)
      // output URLs are signed and expire (166h per docs); callers download
      // them through the usual pipeline right away, like other providers
      if (videoUrls.length > 0) {
        taskStatus.result = { taskId, videoUrls, modelId: '' } as VideoResult
      } else if (imageUrls.length > 0) {
        taskStatus.result = { taskId, imageUrls, modelId: '' } as ImageResult
      }
    }
    return taskStatus
  }

  private mapStatus(s: string): TaskStatusEnum {
    switch (s) {
      case 'pending':
        return 'pending'
      case 'processing':
        return 'processing'
      case 'completed':
        return 'completed'
      case 'failed':
      case 'cancelled':
      case 'canceled':
        return 'failed'
      default:
        return 'processing'
    }
  }

  private outputUrls(outputs: ImagineArtGeneration['images']): string[] {
    if (!Array.isArray(outputs)) return []
    return outputs
      .map((o) => (typeof o === 'string' ? o : o?.url))
      .filter((u): u is string => typeof u === 'string' && u.startsWith('https://'))
  }

  // ==================== uploads ====================

  /**
   * Upload a local media file to ImagineArt asset hosting and return its
   * public processed URL (needed for reference audio/video-style inputs the
   * API only takes as URLs).
   */
  async uploadLocalMedia(filePath: string): Promise<string> {
    const { readFile } = await import('fs/promises')
    const ext = filePath.split('.').pop()?.toLowerCase() ?? ''
    const contentType = MIME_BY_EXT[ext]
    if (!contentType) {
      throw new ProviderError(`不支持的素材类型: .${ext}`, 'UPLOAD_FAILED', this.name)
    }
    const buf = await readFile(filePath)
    return this.uploadBytes(new Uint8Array(buf), contentType)
  }

  /**
   * Turn a ClipForge media reference into a URL ImagineArt can fetch:
   * public https URLs pass through; data URIs (how local product photos
   * arrive from the API routes) are uploaded as assets first.
   */
  private async ensurePublicUrl(ref: string, kind: 'image' | 'audio'): Promise<string> {
    if (ref.startsWith('https://')) {
      if (ref.length > 2048) {
        throw new ProviderError('素材 URL 超过 2048 字符上限', 'UNSUPPORTED_INPUT', this.name)
      }
      return ref
    }
    const dataUri = ref.match(/^data:([a-z]+\/[a-z0-9.+-]+);base64,([A-Za-z0-9+/=]+)$/i)
    if (dataUri) {
      const contentType = dataUri[1].toLowerCase()
      if (!contentType.startsWith(`${kind}/`)) {
        throw new ProviderError(`素材类型应为 ${kind}/*，收到 ${contentType}`, 'UNSUPPORTED_INPUT', this.name)
      }
      return this.uploadBytes(new Uint8Array(Buffer.from(dataUri[2], 'base64')), contentType)
    }
    throw new ProviderError(
      'ImagineArt 素材必须是公开 https URL 或本地文件（不支持 http/localhost 地址）',
      'UNSUPPORTED_INPUT',
      this.name
    )
  }

  private async uploadBytes(bytes: Uint8Array, contentType: string): Promise<string> {
    if (bytes.byteLength === 0 || bytes.byteLength > MAX_UPLOAD_BYTES) {
      throw new ProviderError('素材为空或超过 100 MB 上传上限', 'UPLOAD_FAILED', this.name)
    }
    const created = await this.request<ImagineArtEnvelope<ImagineArtUpload>>('/assets/files/uploads', {
      method: 'POST',
      body: { content_type: contentType, content_length: bytes.byteLength },
      timeout: 60000,
    })
    const upload = created?.data
    if (!upload?.id || !upload.upload_url) {
      throw new ProviderError('ImagineArt 上传创建响应缺少 id/upload_url', 'INVALID_RESPONSE', this.name)
    }
    if (!upload.upload_url.startsWith('https://')) {
      throw new ProviderError('ImagineArt 上传地址不是 https，已拒绝', 'UPLOAD_FAILED', this.name)
    }
    // signed storage URL: raw bytes only, never the API key; no redirects, so
    // the bytes cannot be bounced to a different host than the signed one
    const put = await fetch(upload.upload_url, {
      method: 'PUT',
      headers: { 'Content-Type': contentType },
      body: bytes as BodyInit,
      redirect: 'error',
      signal: AbortSignal.timeout(120_000),
    })
    if (!put.ok) {
      throw new ProviderError(`素材上传失败: ${put.status}`, 'UPLOAD_FAILED', this.name, put.status)
    }
    // poll every 2s until processed (docs: usually within 30s; a brief 500
    // while processing is normal, so tolerate transient query failures)
    let consecutiveErrors = 0
    for (let attempt = 0; attempt < 30; attempt++) {
      await this.sleep(2000)
      let status: string | undefined
      let processedUrl: string | undefined
      try {
        const envelope = await this.request<ImagineArtEnvelope<ImagineArtUpload>>(
          `/assets/files/${encodeURIComponent(upload.id)}/status`
        )
        status = envelope?.data?.status
        // prefer a URL the status endpoint itself returns over reconstructing one
        const data = envelope?.data
        processedUrl = [data?.url, data?.processed_url, data?.file_url, data?.asset_url, data?.download_url].find(
          (u): u is string => typeof u === 'string' && u.startsWith('https://')
        )
        consecutiveErrors = 0
      } catch (error) {
        consecutiveErrors++
        if (consecutiveErrors >= 5) throw error
        continue
      }
      if (status === 'finished') return processedUrl ?? `https://asset.imagine.art/processed/${upload.id}`
      if (status === 'error') {
        throw new ProviderError('ImagineArt 素材处理失败', 'UPLOAD_FAILED', this.name)
      }
    }
    throw new ProviderError('ImagineArt 素材处理超时（约 60 秒）', 'UPLOAD_FAILED', this.name)
  }

  // ==================== shared ====================

  private async submit(path: string, modelId: string, input: Record<string, unknown>): Promise<string> {
    // task-creating POST: base.request() never auto-retries it on
    // timeout/network errors, so a slow acknowledge cannot double-bill
    const envelope = await this.request<ImagineArtEnvelope<ImagineArtGeneration>>(path, {
      method: 'POST',
      body: { model: modelId, input },
      timeout: 60000,
    })
    const taskId = envelope?.data?.id
    if (!taskId || typeof taskId !== 'string') {
      throw new ProviderError('ImagineArt 提交响应缺少任务 id', 'INVALID_RESPONSE', this.name)
    }
    return taskId
  }

  /** Fold the negative prompt into the prompt (no catalog field for it) and enforce the length cap */
  private buildPrompt(prompt: string, negativePrompt?: string): string {
    const full = negativePrompt?.trim() ? `${prompt}. Avoid: ${negativePrompt.trim()}` : prompt
    if (!full.trim()) {
      throw new ProviderError('提示词不能为空', 'UNSUPPORTED_INPUT', this.name)
    }
    if (full.length > MAX_PROMPT_LENGTH) {
      throw new ProviderError(
        `提示词 ${full.length} 字符，超过 ImagineArt 模型 ${MAX_PROMPT_LENGTH} 字符上限，请缩短后再提交`,
        'UNSUPPORTED_INPUT',
        this.name
      )
    }
    return full
  }

  private assertNoUnsupportedImageParams(options: ImageOptions): void {
    // the catalog rejects unknown fields outright; fail locally with a clear
    // message instead of billing a round-trip that can only 400
    const unsupported: string[] = []
    if (options.count != null && options.count !== 1) unsupported.push('count（一次一张）')
    if (options.seed != null) unsupported.push('seed')
    if (options.steps != null) unsupported.push('steps')
    if (options.guidanceScale != null) unsupported.push('guidanceScale')
    if (options.extra && Object.keys(options.extra).length > 0) unsupported.push('extra')
    if (unsupported.length > 0) {
      throw new ProviderError(
        `ImagineArt 图片模型不支持参数: ${unsupported.join(', ')}，请在生成设置中清空后重试`,
        'UNSUPPORTED_INPUT',
        this.name
      )
    }
  }

  private assertNoUnsupportedVideoParams(options: VideoOptions): void {
    const unsupported: string[] = []
    if (options.seed != null) unsupported.push('seed')
    if (options.fps != null) unsupported.push('fps')
    if (options.motionStrength != null) unsupported.push('motionStrength')
    if (options.guidanceScale != null) unsupported.push('guidanceScale')
    if (options.openaiSize) unsupported.push('openaiSize')
    // storyboard-film forwards allowCustomPassthrough for relay aliases; on a
    // curated ImagineArt model it is a no-op routing flag, not a model param,
    // so only reject it when the model itself is not one we curate (that case
    // fails as UNSUPPORTED_MODEL below anyway, with the clearer message)
    if (options.allowCustomPassthrough && !/^seedance-2\.5(-flash)?(-frames|-references)?$/.test(options.modelId)) {
      unsupported.push('allowCustomPassthrough')
    }
    if (options.extra && Object.keys(options.extra).length > 0) unsupported.push('extra')
    if (unsupported.length > 0) {
      throw new ProviderError(
        `ImagineArt 视频模型不支持参数: ${unsupported.join(', ')}，请在生成设置中清空后重试`,
        'UNSUPPORTED_INPUT',
        this.name
      )
    }
  }

  async listModels(mediaType?: MediaType): Promise<Model[]> {
    const models: Model[] = [
      {
        id: 'imagineart-2.0',
        name: 'ImagineArt 2.0 (文生图)',
        description: '文生图；带商品图时自动切到 2.0 Edit 保真重绘',
        modes: ['text-to-image', 'image-to-image'],
        mediaType: 'image',
        provider: this.name,
      },
      {
        id: 'imagineart-2.0-edit',
        name: 'ImagineArt 2.0 Edit (图片编辑)',
        description: '自然语言编辑商品图（≤3 张参考图），换背景/光线不换商品',
        modes: ['image-to-image'],
        mediaType: 'image',
        provider: this.name,
      },
      {
        id: 'seedance-2.5',
        name: 'Seedance 2.5 (ImagineArt)',
        description: '文/图/参考生视频自动路由（首尾帧或参考图/音频），4-30秒，最高 1080P',
        modes: ['text-to-video', 'image-to-video', 'video-to-video'],
        mediaType: 'video',
        provider: this.name,
        supportsAudio: true,
      },
      {
        id: 'seedance-2.5-flash',
        name: 'Seedance 2.5 Flash (ImagineArt)',
        description: 'Seedance 2.5 快速版，4-30秒，最高 720P',
        modes: ['text-to-video', 'image-to-video', 'video-to-video'],
        mediaType: 'video',
        provider: this.name,
        supportsAudio: true,
      },
    ]
    if (mediaType) return models.filter((m) => m.mediaType === mediaType)
    return models
  }
}
