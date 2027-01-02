/**
 * fal.ai Provider implementation
 * Built on the fal.ai REST API, supporting a wide range of image and video generation models
 * API docs: https://fal.ai/docs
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

// ==================== fal.ai API response types ====================

interface FalSubmitResponse {
  request_id: string
  [key: string]: unknown
}

interface FalStatusResponse {
  request_id: string
  status: string
  progress?: number
  response_url?: string
  error?: string
  error_type?: string
  [key: string]: unknown
}

interface FalResultResponse {
  images?: Array<{ url: string; width?: number; height?: number }>
  video?: { url: string; content_type?: string }
  videos?: Array<{ url: string }>
  seed?: number
  timings?: { inference?: number }
  [key: string]: unknown
}

// ==================== Provider implementation ====================

// Persisted settings use bare model IDs across providers. Keep the historical fal
// selection distinct from Atlas's /edit selection; translate only on new submits.
const legacyGptImageEditId = 'openai/gpt-image-2/image-to-image'
const flareTextId = 'openai/gpt-image-2.6/flare/text-to-image'
const flareEditId = 'openai/gpt-image-2.6/flare/edit'

function falAspectRatio(width?: number, height?: number): string | undefined {
  if (!width || !height || width <= 0 || height <= 0) return undefined
  if (width === height) return '1:1'
  if (width / height >= 2.0) return '21:9'
  return width > height ? '16:9' : '9:16'
}

function falResolution(
  width?: number,
  height?: number,
  allow4k = false,
  allow480p = false,
  allow1440p = false,
): string | undefined {
  if (!width || !height) return undefined
  const minSide = Math.min(width, height)
  if (allow4k && minSide >= 2160) return '4k'
  if (allow1440p && minSide >= 1440) return '1440p'
  if (minSide >= 1080) return '1080p'
  if (allow480p && minSide <= 480) return '480p'
  return '720p'
}

function resolveFalVideoEndpoint(options: VideoOptions): string {
  const id = options.modelId.trim()
  const hasMultiRef = Boolean(
    options.referenceImageUrls?.length ||
    options.referenceVideoUrls?.length ||
    options.referenceAudioUrls?.length ||
    options.mode === 'video-to-video'
  )
  // Support shorthand aliases for Lightricks LTX-2.5, Alibaba HappyWan, Sand.ai MAGI-2.5, and MAGI-2
  if (id === 'ltx-2.5-fast' || id === 'fal-ai/ltx-2.5/fast' || id === 'ltx-2.5' || id === 'fal-ai/ltx-2.5') {
    return 'fal-ai/ltx-2.5/text-to-video/fast'
  }
  if (id === 'ltx-2.5-pro' || id === 'fal-ai/ltx-2.5/pro') {
    return 'fal-ai/ltx-2.5/text-to-video/pro'
  }
  if (id === 'happywan' || id === 'happy-wan' || id === 'alibaba/happy-wan') {
    if (hasMultiRef || options.firstFrameUrl || options.mode === 'image-to-video') {
      return 'alibaba/happy-wan/image-to-video'
    }
    return 'alibaba/happy-wan/text-to-video'
  }
  if (id === 'magi-2.5' || id === 'sand-ai/magi-2.5') {
    if (hasMultiRef) return 'sand-ai/magi-2.5/reference-to-video'
    if (options.firstFrameUrl || options.mode === 'image-to-video') return 'sand-ai/magi-2.5/image-to-video'
    return 'sand-ai/magi-2.5/text-to-video'
  }
  if (id === 'magi-2' || id === 'sand-ai/magi-2') {
    if (hasMultiRef) return 'sand-ai/magi-2/reference-to-video'
    if (options.firstFrameUrl || options.mode === 'image-to-video') return 'sand-ai/magi-2/image-to-video'
    return 'sand-ai/magi-2/text-to-video'
  }
  return id
}

function modelRejection(error: unknown): string | undefined {
  if (!(error instanceof ProviderError) || error.statusCode !== 422 || !error.responseBody) return
  try {
    const body = JSON.parse(error.responseBody)
    if (!Array.isArray(body?.detail)) return
    const reasons = body.detail.flatMap((entry: { type?: string; msg?: string } | null) =>
      typeof entry?.type === 'string' && typeof entry.msg === 'string' ? [`${entry.type}: ${entry.msg}`] : []
    )
    return reasons.join('; ') || undefined
  } catch {
    return undefined
  }
}

export class FalAIProvider extends BaseProvider {
  readonly name = 'fal-ai'
  readonly displayName = 'fal.ai'

  constructor(config: ProviderConfig) {
    super({
      ...config,
      baseUrl: config.baseUrl || 'https://queue.fal.run',
    })
  }

  /**
   * Get authentication headers - fal.ai uses Key authentication
   */
  protected getAuthHeaders(): Record<string, string> {
    return {
      Authorization: `Key ${this.config.apiKey}`,
    }
  }

  /**
   * Generate an image
   */
  async generateImage(options: ImageOptions): Promise<ImageResult> {
    let modelId = options.modelId === legacyGptImageEditId ? 'openai/gpt-image-2/edit' : options.modelId
    const isFlare = modelId === flareTextId || modelId === flareEditId
    const referenceCount = options.referenceImageUrls?.length || (options.referenceImageUrl ? 1 : 0)
    if (isFlare && options.count !== undefined && (!Number.isInteger(options.count) || options.count < 1 || options.count > 10)) {
      throw new ProviderError('GPT Image 2.6 Flare 每次支持生成 1 至 10 张图片', 'BAD_PARAMETER', this.name)
    }
    if (isFlare && (referenceCount || options.mode === 'image-to-image' || modelId === flareEditId)) {
      if (!referenceCount || referenceCount > 16) {
        throw new ProviderError('GPT Image 2.6 Flare 图片编辑需要 1 至 16 张参考图', 'BAD_REFERENCE', this.name)
      }
      modelId = flareEditId
    }
    const w = options.width ?? 0
    const h = options.height ?? 0
    // GPT Image series does not accept negative_prompt / guidance / steps
    const isGptImage = modelId.includes('gpt-image')
    // gpt-image-1.5: image_size only accepts string enum values (1024x1024 / 1536x1024 / 1024x1536)
    const isGptImage15 = modelId.includes('gpt-image-1.5')
    // gpt-image-2: image_size accepts {width,height} (must be multiples of 16) or a preset name
    const isGptImage2 = modelId.includes('gpt-image-2')
    // Multi-image edit endpoints, including GPT Image 2 /edit, accept image_urls.
    const isEdit = modelId.includes('/edit') || modelId.includes('/image-to-image')

    const round16 = (n: number) => Math.max(16, Math.round(n / 16) * 16)
    const imageSize = (() => {
      if (isGptImage15) {
        if (w > h) return '1536x1024'
        if (h > w) return '1024x1536'
        return '1024x1024'
      }
      if (!w || !h) return undefined
      // gpt-image-2 requires width and height to be multiples of 16
      return isGptImage2
        ? { width: round16(w), height: round16(h) }
        : { width: w, height: h }
    })()

    const body = {
      prompt: options.prompt,
      negative_prompt: isGptImage ? undefined : options.negativePrompt,
      image_size: imageSize,
      num_images: options.count ?? 1,
      guidance_scale: isGptImage ? undefined : options.guidanceScale,
      num_inference_steps: isGptImage ? undefined : options.steps,
      seed: isFlare ? undefined : options.seed,
      // edit/image-to-image: multi-image endpoints use image_urls array; regular image-to-image uses image_url
      ...((options.referenceImageUrls?.length || options.referenceImageUrl) && isEdit && {
        image_urls: options.referenceImageUrls?.length
          ? options.referenceImageUrls
          : [options.referenceImageUrl!],
      }),
      ...(options.referenceImageUrl && !options.referenceImageUrls?.length && !isEdit && {
        image_url: options.referenceImageUrl,
      }),
      ...options.extra,
    }

    // submit async task
    const submitResponse = await this.request<FalSubmitResponse>(
      `/${modelId}`,
      { method: 'POST', body }
    )

    // guard: submit occasionally returns no request_id; without this, taskId becomes "model::undefined",
    // parseTaskId does not throw, but the subsequent status endpoint returns 404
    if (!submitResponse.request_id) {
      throw new ProviderError('未返回请求ID', 'NO_REQUEST_ID', this.name)
    }
    // getTaskStatus needs the "modelId::requestId" format to locate the query endpoint; assemble it here before polling
    const taskId = `${modelId}::${submitResponse.request_id}`
    const finalStatus = await this.pollTaskStatus(taskId, {
      interval: 2000,
    })

    return this.requireResult(finalStatus.result) as ImageResult
  }

  /**
   * Generate a video
   */
  async generateVideo(options: VideoOptions): Promise<VideoResult> {
    const modelId = resolveFalVideoEndpoint(options)

    // if audio is enabled and a voiceover script is provided, merge it into the prompt
    let prompt = options.prompt
    if (options.audioEnabled && options.voiceover) {
      // models that support audio (e.g., Veo 3, MiniMax) can describe audio directly in the prompt
      prompt = `${options.prompt}. The narrator says: "${options.voiceover}"`
    }

    const body = this.buildVideoBody(modelId, options, prompt)

    // submit async task
    const submitResponse = await this.request<FalSubmitResponse>(
      `/${modelId}`,
      { method: 'POST', body }
    )

    // guard: submit occasionally returns no request_id; without this, taskId becomes "model::undefined",
    // parseTaskId does not throw, but the subsequent status endpoint returns 404
    if (!submitResponse.request_id) {
      throw new ProviderError('未返回请求ID', 'NO_REQUEST_ID', this.name)
    }
    // getTaskStatus needs the "modelId::requestId" format to locate the query endpoint; assemble it here before polling
    const taskId = `${modelId}::${submitResponse.request_id}`
    const finalStatus = await this.pollTaskStatus(taskId, {
      interval: 5000,
    })

    return this.requireResult(finalStatus.result) as VideoResult
  }

  /**
   * Build the request body for fal.ai video endpoints.
   * New 2026-12 flagship slugs (MAGI-2.5, MAGI-2, Muse Video 2, Veo 3.1, Wan 3.0, Vidu Q3, LTX-2, Kling V4)
   * map to their documented field contracts and validate reference/duration caps pre-billing,
   * while legacy routes keep their original body shape unchanged.
   */
  private buildVideoBody(modelId: string, options: VideoOptions, prompt: string): Record<string, unknown> {
    const aspectRatio = falAspectRatio(options.width, options.height)
    const refImages = options.referenceImageUrls ?? []
    const refVideos = options.referenceVideoUrls ?? []
    const refAudios = options.referenceAudioUrls ?? []

    // 0) Alibaba HappyWan (Wan 4.0-tier flagship: 4-45s, 480p/720p/1080p 24fps, 50 img + 10 vid + 10 aud = 70 refs, video-edit/extend)
    if (/^alibaba\/happy-wan(?:\/|$)/.test(modelId)) {
      if (options.duration !== undefined && (!Number.isInteger(options.duration) || options.duration < 4 || options.duration > 45)) {
        throw new ProviderError('HappyWan 时长须为 4–45 秒整数', 'BAD_PARAMETER', this.name)
      }
      const totalRefs = refImages.length + refVideos.length + refAudios.length
      if (refImages.length > 50 || refVideos.length > 10 || refAudios.length > 10 || totalRefs > 70) {
        throw new ProviderError(
          `HappyWan 最多支持 50 图 + 10 视频 + 10 音频（共 70 个参考），收到 ${refImages.length} 图 / ${refVideos.length} 视频 / ${refAudios.length} 音频`,
          'REF_LIMIT_EXCEEDED',
          this.name
        )
      }
      const res = falResolution(options.width, options.height, false, true)
      return {
        prompt,
        ...(options.negativePrompt && { negative_prompt: options.negativePrompt }),
        ...(options.duration !== undefined && { duration: options.duration }),
        ...(res && { resolution: res }),
        fps: options.fps ?? 24,
        ...(aspectRatio && { aspect_ratio: aspectRatio }),
        ...(options.firstFrameUrl && { image_url: options.firstFrameUrl }),
        ...(options.lastFrameUrl && { end_image_url: options.lastFrameUrl }),
        ...(options.referenceVideoUrl && { video_url: options.referenceVideoUrl }),
        ...(refImages.length > 0 && { reference_image_urls: refImages }),
        ...(refVideos.length > 0 && { reference_video_urls: refVideos }),
        ...(refAudios.length > 0 && { reference_audio_urls: refAudios }),
        generate_audio: options.audioEnabled ?? true,
        ...(options.audioPrompt && { audio_prompt: options.audioPrompt }),
        ...(options.seed !== undefined && { seed: options.seed }),
        ...options.extra,
      }
    }

    // 1) Sand.ai MAGI-2.5 (flagship: 4-30s, 1080p 25fps, up to 50 img + 10 vid + 10 aud = 70 refs, video-edit/extend)
    if (/^sand-ai\/magi-2\.5(?:\/|$)/.test(modelId)) {
      if (options.duration !== undefined && (!Number.isInteger(options.duration) || options.duration < 4 || options.duration > 30)) {
        throw new ProviderError('MAGI-2.5 时长须为 4–30 秒整数', 'BAD_PARAMETER', this.name)
      }
      const totalRefs = refImages.length + refVideos.length + refAudios.length
      if (refImages.length > 50 || refVideos.length > 10 || refAudios.length > 10 || totalRefs > 70) {
        throw new ProviderError(
          `MAGI-2.5 最多支持 50 图 + 10 视频 + 10 音频（共 70 个参考），收到 ${refImages.length} 图 / ${refVideos.length} 视频 / ${refAudios.length} 音频`,
          'REF_LIMIT_EXCEEDED',
          this.name
        )
      }
      return {
        prompt,
        ...(options.duration !== undefined && { duration: options.duration }),
        resolution: '1080p',
        fps: options.fps ?? 25,
        ...(aspectRatio && { aspect_ratio: aspectRatio }),
        ...(options.firstFrameUrl && { image_url: options.firstFrameUrl }),
        ...(options.lastFrameUrl && { end_image_url: options.lastFrameUrl }),
        ...(options.referenceVideoUrl && { video_url: options.referenceVideoUrl }),
        ...(refImages.length > 0 && { reference_image_urls: refImages }),
        ...(refVideos.length > 0 && { reference_video_urls: refVideos }),
        ...(refAudios.length > 0 && { reference_audio_urls: refAudios }),
        generate_audio: options.audioEnabled ?? true,
        ...(options.audioPrompt && { audio_prompt: options.audioPrompt }),
        ...(options.seed !== undefined && { seed: options.seed }),
        ...options.extra,
      }
    }

    // 2) Sand.ai MAGI-2 (4-30s, 1080p 25fps, 44.1kHz native audio, up to 20 mixed refs)
    if (/^sand-ai\/magi-2(?:\/|$)/.test(modelId)) {
      if (options.duration !== undefined && (!Number.isInteger(options.duration) || options.duration < 4 || options.duration > 30)) {
        throw new ProviderError('MAGI-2 时长须为 4–30 秒整数', 'BAD_PARAMETER', this.name)
      }
      const totalRefs = refImages.length + refVideos.length + refAudios.length
      if (totalRefs > 20) {
        throw new ProviderError(`MAGI-2 最多支持 20 个混合参考，收到 ${totalRefs} 个`, 'REF_LIMIT_EXCEEDED', this.name)
      }
      return {
        prompt,
        ...(options.duration !== undefined && { duration: options.duration }),
        resolution: '1080p',
        fps: options.fps ?? 25,
        ...(aspectRatio && { aspect_ratio: aspectRatio === '21:9' ? '16:9' : aspectRatio }),
        ...(options.firstFrameUrl && { image_url: options.firstFrameUrl }),
        ...(options.lastFrameUrl && { end_image_url: options.lastFrameUrl }),
        ...(options.referenceVideoUrl && { video_url: options.referenceVideoUrl }),
        ...(refImages.length > 0 && { reference_image_urls: refImages }),
        ...(refVideos.length > 0 && { reference_video_urls: refVideos }),
        ...(refAudios.length > 0 && { reference_audio_urls: refAudios }),
        generate_audio: options.audioEnabled ?? true,
        ...(options.audioPrompt && { audio_prompt: options.audioPrompt }),
        ...(options.seed !== undefined && { seed: options.seed }),
        ...options.extra,
      }
    }

    // 3) Meta Muse Video 2 (4-30s, 720p 24fps, up to 20 reference images + first/last frame / continue-video)
    if (/^meta\/muse-video-2(?:\/|$)/.test(modelId)) {
      if (options.duration !== undefined && (!Number.isInteger(options.duration) || options.duration < 4 || options.duration > 30)) {
        throw new ProviderError('Meta Muse Video 2 时长须为 4–30 秒整数', 'BAD_PARAMETER', this.name)
      }
      if (refImages.length > 20) {
        throw new ProviderError(`Meta Muse Video 2 最多支持 20 张参考图，收到 ${refImages.length} 张`, 'REF_LIMIT_EXCEEDED', this.name)
      }
      return {
        prompt,
        ...(options.duration !== undefined && { duration: options.duration }),
        resolution: '720p',
        fps: options.fps ?? 24,
        ...(aspectRatio && { aspect_ratio: aspectRatio === '21:9' ? '16:9' : aspectRatio }),
        ...(options.firstFrameUrl && { image_url: options.firstFrameUrl }),
        ...(options.lastFrameUrl && { end_image_url: options.lastFrameUrl }),
        ...(options.referenceVideoUrl && { video_url: options.referenceVideoUrl }),
        ...(refImages.length > 0 && { reference_image_urls: refImages }),
        generate_audio: options.audioEnabled ?? true,
        ...(options.seed !== undefined && { seed: options.seed }),
        ...options.extra,
      }
    }

    // 4) Google Veo 3.1 (4/6/8s, 720p/1080p/4k, native audio)
    if (/^fal-ai\/veo3\.1(?:\/|$)/.test(modelId)) {
      if (options.duration !== undefined && ![4, 6, 8].includes(options.duration)) {
        throw new ProviderError('Veo 3.1 仅支持 4、6 或 8 秒时长', 'BAD_PARAMETER', this.name)
      }
      const res = falResolution(options.width, options.height, true)
      return {
        prompt,
        ...(options.negativePrompt && { negative_prompt: options.negativePrompt }),
        ...(options.duration !== undefined && { duration: `${options.duration}s` }),
        ...(res && { resolution: res }),
        ...(aspectRatio && { aspect_ratio: aspectRatio === '9:16' ? '9:16' : '16:9' }),
        ...(options.firstFrameUrl && { image_url: options.firstFrameUrl }),
        ...(options.lastFrameUrl && { last_frame_url: options.lastFrameUrl }),
        generate_audio: options.audioEnabled ?? true,
        ...(options.seed !== undefined && { seed: options.seed }),
        ...options.extra,
      }
    }

    // 5) Alibaba Wan 3.0 on fal (5-30s, 720p/1080p, native audio)
    if (/^alibaba\/wan-3\.0(?:\/|$)/.test(modelId)) {
      if (options.duration !== undefined && (!Number.isInteger(options.duration) || options.duration < 5 || options.duration > 30)) {
        throw new ProviderError('Wan 3.0 时长须为 5–30 秒整数', 'BAD_PARAMETER', this.name)
      }
      const res = falResolution(options.width, options.height, false)
      return {
        prompt,
        ...(options.negativePrompt && { negative_prompt: options.negativePrompt }),
        ...(options.duration !== undefined && { duration: options.duration }),
        ...(res && { resolution: res }),
        ...(aspectRatio && { aspect_ratio: aspectRatio }),
        ...(options.firstFrameUrl && { image_url: options.firstFrameUrl }),
        ...(options.lastFrameUrl && { end_image_url: options.lastFrameUrl }),
        generate_audio: options.audioEnabled ?? true,
        ...(options.seed !== undefined && { seed: options.seed }),
        ...options.extra,
      }
    }

    // 6) Vidu Q3 on fal
    if (/^fal-ai\/vidu\/q3(?:\/|$)/.test(modelId)) {
      const res = falResolution(options.width, options.height, false)
      return {
        prompt,
        ...(options.duration !== undefined && { duration: options.duration }),
        ...(res && { resolution: res }),
        ...(aspectRatio && { aspect_ratio: aspectRatio }),
        ...(options.firstFrameUrl && { image_url: options.firstFrameUrl }),
        ...(options.lastFrameUrl && { end_image_url: options.lastFrameUrl }),
        audio: options.audioEnabled ?? true,
        ...(options.seed !== undefined && { seed: options.seed }),
        ...options.extra,
      }
    }

    // 7a) Lightricks LTX-2.5 on fal (Fast: up to 20s / 1440p / multi-shot / Audio-to-Video; Pro: up to 10s / 720p-1080p / DFR fine detail & on-screen text)
    if (/^fal-ai\/ltx-2\.5(?:\/|$)/.test(modelId)) {
      const isPro = /\/pro(?:\/|$)/.test(modelId)
      const maxDuration = isPro ? 10 : 20
      if (options.duration !== undefined && (!Number.isInteger(options.duration) || options.duration < 4 || options.duration > maxDuration)) {
        throw new ProviderError(
          isPro ? 'LTX-2.5 Pro 时长须为 4–10 秒整数' : 'LTX-2.5 Fast 时长须为 4–20 秒整数',
          'BAD_PARAMETER',
          this.name
        )
      }
      if (isPro && options.width && options.height && Math.min(options.width, options.height) >= 1440) {
        throw new ProviderError(
          'LTX-2.5 Pro 仅支持 720p / 1080p 分辨率（1440p 请切换 ltx-2.5-fast）',
          'BAD_PARAMETER',
          this.name
        )
      }
      if (!isPro && refAudios.length > 1) {
        throw new ProviderError(
          `LTX-2.5 Fast Audio-to-Video 最多支持 1 段参考音频，收到 ${refAudios.length} 段`,
          'REF_LIMIT_EXCEEDED',
          this.name
        )
      }
      if (isPro && refAudios.length > 0) {
        throw new ProviderError(
          'LTX-2.5 Pro 不支持 Audio-to-Video 参考音频（请切换 ltx-2.5-fast）',
          'REF_LIMIT_EXCEEDED',
          this.name
        )
      }
      const res = falResolution(options.width, options.height, false, false, !isPro)
      return {
        prompt,
        ...(options.negativePrompt && { negative_prompt: options.negativePrompt }),
        ...(options.duration !== undefined && { duration: options.duration }),
        ...(res && { resolution: res }),
        ...(aspectRatio && { aspect_ratio: aspectRatio === '21:9' ? '16:9' : aspectRatio }),
        ...(options.fps !== undefined && { fps: options.fps }),
        ...(options.firstFrameUrl && { image_url: options.firstFrameUrl }),
        ...(!isPro && refAudios.length === 1 && { audio_url: refAudios[0] }),
        generate_audio: options.audioEnabled ?? true,
        ...(options.seed !== undefined && { seed: options.seed }),
        ...options.extra,
      }
    }

    // 7b) LTX-2 on fal (6-20s, native audio)
    if (/^fal-ai\/ltx-2(?:\/|$)/.test(modelId)) {
      const res = falResolution(options.width, options.height, true)
      return {
        prompt,
        ...(options.duration !== undefined && { duration: options.duration }),
        ...(res && { resolution: res }),
        ...(aspectRatio && { aspect_ratio: aspectRatio }),
        ...(options.fps !== undefined && { fps: options.fps }),
        ...(options.firstFrameUrl && { image_url: options.firstFrameUrl }),
        generate_audio: options.audioEnabled ?? true,
        ...(options.seed !== undefined && { seed: options.seed }),
        ...options.extra,
      }
    }

    // 8) Kling V4 Pro on fal
    if (/^fal-ai\/kling\/v4(?:\/|$)/.test(modelId)) {
      return {
        prompt,
        ...(options.negativePrompt && { negative_prompt: options.negativePrompt }),
        ...(options.duration !== undefined && { duration: options.duration }),
        ...(aspectRatio && { aspect_ratio: aspectRatio }),
        ...(options.firstFrameUrl && { image_url: options.firstFrameUrl }),
        ...(options.lastFrameUrl && { tail_image_url: options.lastFrameUrl }),
        generate_audio: options.audioEnabled ?? true,
        ...(options.seed !== undefined && { seed: options.seed }),
        ...options.extra,
      }
    }

    // Legacy & generic fal video routes — keep exact existing body shape
    return {
      prompt,
      negative_prompt: options.negativePrompt,
      video_size: options.width && options.height
        ? { width: options.width, height: options.height }
        : undefined,
      duration: options.duration,
      fps: options.fps,
      motion_strength: options.motionStrength,
      guidance_scale: options.guidanceScale,
      seed: options.seed,
      // image-to-video mode
      ...(options.firstFrameUrl && {
        image_url: options.firstFrameUrl,
      }),
      // video-to-video mode
      ...(options.referenceVideoUrl && {
        video_url: options.referenceVideoUrl,
      }),
      // audio-related parameters (supported by some models)
      ...(options.audioEnabled && {
        audio: true,
        ...(options.audioPrompt && { audio_prompt: options.audioPrompt }),
      }),
      ...options.extra,
    }
  }

  /**
   * Query task status
   * fal.ai uses the queue API to poll status
   */
  async getTaskStatus(taskId: string): Promise<TaskStatus> {
    // fal.ai taskId format: "modelId::requestId"
    const [modelId, requestId] = this.parseTaskId(taskId)
    // Queue lookups use the application root, without the operation subpath.
    // workflows/comfy roots also include their namespace before owner/application.
    const modelParts = modelId.split('/')
    const applicationPartCount = modelParts[0] === 'workflows' || modelParts[0] === 'comfy' ? 3 : 2
    const applicationId = modelParts.slice(0, applicationPartCount).join('/')

    const statusResponse = await this.request<FalStatusResponse>(
      `/${applicationId}/requests/${requestId}/status`,
      {
        // use fal.ai status query baseUrl
        headers: {},
      }
    )

    const status = this.mapStatus(statusResponse.status)

    if ((status === 'completed' || status === 'failed') && (statusResponse.error || statusResponse.error_type)) {
      return { taskId, status: 'failed', error: statusResponse.error || statusResponse.error_type }
    }

    const taskStatus: TaskStatus = {
      taskId,
      status,
      progress: statusResponse.progress,
    }

    // fetch the result once the task completes
    if (status === 'completed') {
      try {
        const result = await this.request<FalResultResponse>(`/${applicationId}/requests/${requestId}`)
        taskStatus.result = this.parseResult(taskId, result, modelId)
      } catch (error) {
        // fal returns model rejections from the result GET after reporting COMPLETED.
        // A failed lookup without a structured model error must remain recoverable.
        const reason = modelRejection(error)
        if (reason) return { taskId, status: 'failed', error: reason }
        throw error
      }
    }

    return taskStatus
  }

  /**
   * Get the list of available models
   * fal.ai models are dynamic; this returns the commonly used ones
   */
  async listModels(mediaType?: MediaType): Promise<Model[]> {
    // model list verified against the fal.ai platform (2027-01-02)
    const models: Model[] = [
      // ==================== image generation ====================
      // OpenAI GPT Image 2 (fal endpoint: openai/gpt-image-2; strong prompt adherence, great product quality)
      {
        id: 'openai/gpt-image-2',
        name: 'GPT Image 2',
        description: '强提示词遵循、构图与细节保真（带货商品主图首选）',
        modes: ['text-to-image'],
        mediaType: 'image',
        provider: this.name,
        asOf: '2027-01-02',
        lifecycle: 'active',
      },
      {
        id: legacyGptImageEditId,
        name: 'GPT Image 2 Edit',
        description: 'GPT Image 2 编辑，精确局部重绘/扩图，适合商品保真',
        modes: ['image-to-image'],
        mediaType: 'image',
        provider: this.name,
        asOf: '2027-01-02',
        lifecycle: 'active',
      },
      {
        id: flareTextId,
        name: 'GPT Image 2.6 Flare (fal.ai)',
        description: '生成商品主图，或用商品照片与主播参考图编辑分镜',
        modes: ['text-to-image', 'image-to-image'],
        mediaType: 'image',
        provider: this.name,
        asOf: '2027-01-02',
        lifecycle: 'active',
      },
      {
        id: 'fal-ai/flux-2-pro',
        name: 'FLUX.2 [pro]',
        description: 'FLUX 第二代专业版',
        modes: ['text-to-image'],
        mediaType: 'image',
        provider: this.name,
        asOf: '2027-01-02',
        lifecycle: 'active',
      },
      {
        id: 'fal-ai/recraft/v4/pro/text-to-image',
        name: 'Recraft V4 Pro',
        description: '高质量设计风格生图',
        modes: ['text-to-image'],
        mediaType: 'image',
        provider: this.name,
        asOf: '2027-01-02',
        lifecycle: 'active',
      },
      {
        id: 'fal-ai/bytedance/seedream/v5/lite/edit',
        name: 'Seedream V5 Lite Edit',
        description: '字节 Seedream 智能图像编辑，多图融合，商品换背景/锁主体',
        modes: ['image-to-image'],
        mediaType: 'image',
        provider: this.name,
        asOf: '2027-01-02',
        lifecycle: 'active',
      },
      // kept for backward compatibility with previous-generation image models
      {
        id: 'fal-ai/gpt-image-1.5',
        name: 'GPT Image 1.5',
        description: 'OpenAI 图像模型上一代，强提示词遵循',
        modes: ['text-to-image'],
        mediaType: 'image',
        provider: this.name,
        asOf: '2027-01-02',
        lifecycle: 'legacy',
        replacementModelId: 'openai/gpt-image-2',
      },
      {
        id: 'fal-ai/flux/schnell',
        name: 'FLUX.1 [schnell]',
        description: '快速文生图，适合原型迭代（旧代）',
        modes: ['text-to-image'],
        mediaType: 'image',
        provider: this.name,
        asOf: '2027-01-02',
        lifecycle: 'legacy',
        replacementModelId: 'fal-ai/flux-2-pro',
      },
      {
        id: 'fal-ai/flux/dev',
        name: 'FLUX.1 [dev]',
        description: '高质量文生图模型（旧代）',
        modes: ['text-to-image'],
        mediaType: 'image',
        provider: this.name,
        asOf: '2027-01-02',
        lifecycle: 'legacy',
        replacementModelId: 'fal-ai/flux-2-pro',
      },
      {
        id: 'fal-ai/flux-pro/v1.1',
        name: 'FLUX.1 Pro v1.1',
        description: '专业级文生图（旧代）',
        modes: ['text-to-image'],
        mediaType: 'image',
        provider: this.name,
        asOf: '2027-01-02',
        lifecycle: 'legacy',
        replacementModelId: 'fal-ai/flux-2-pro',
      },

      // ==================== video generation (2026-12 frontline) ====================
      // --- Alibaba HappyWan (Wan 4.0-tier flagship: 4-45s, 480p/720p/1080p 24fps, 70 multimodal refs, 30+ languages native audio) ---
      {
        id: 'alibaba/happy-wan/text-to-video',
        name: 'HappyWan (文生视频 · 45秒旗舰)',
        description: '阿里 HappyWan 旗舰，最长 45 秒连续长镜头、480p/720p/1080p 24fps、30+ 语种原生音画、25,000 字 Prompt 上限',
        modes: ['text-to-video'],
        mediaType: 'video',
        provider: this.name,
        supportsAudio: true,
        asOf: '2027-01-02',
        lifecycle: 'active',
      },
      {
        id: 'alibaba/happy-wan/image-to-video',
        name: 'HappyWan (图生/参考视频 · 45秒旗舰)',
        description: '阿里 HappyWan，最长 45 秒、最高 70 参考（50 图+10 视频+10 音频）、支持首尾帧、视频编辑与续拍',
        modes: ['image-to-video', 'video-to-video'],
        mediaType: 'video',
        provider: this.name,
        supportsAudio: true,
        asOf: '2027-01-02',
        lifecycle: 'active',
      },
      // --- Sand.ai MAGI-2.5 (hosted flagship: 4-30s, 1080p 25fps, 50 img + 10 vid + 10 aud = 70 refs, video-edit/extend) ---
      {
        id: 'sand-ai/magi-2.5/text-to-video',
        name: 'MAGI-2.5 (文生视频 · 旗舰)',
        description: 'Sand.ai MAGI-2.5 旗舰，4–30 秒原生 1080p 25fps，单 pass 原生同步对白/Foley/环境音/配乐',
        modes: ['text-to-video'],
        mediaType: 'video',
        provider: this.name,
        supportsAudio: true,
        asOf: '2027-01-02',
        lifecycle: 'active',
      },
      {
        id: 'sand-ai/magi-2.5/image-to-video',
        name: 'MAGI-2.5 (图生视频 · 旗舰)',
        description: 'Sand.ai MAGI-2.5 首尾帧图生视频，4–30 秒 1080p 25fps，原生音画同步',
        modes: ['image-to-video'],
        mediaType: 'video',
        provider: this.name,
        supportsAudio: true,
        asOf: '2027-01-02',
        lifecycle: 'active',
      },
      {
        id: 'sand-ai/magi-2.5/reference-to-video',
        name: 'MAGI-2.5 (多模态参考/编辑 · 旗舰)',
        description: 'Sand.ai MAGI-2.5，最高 70 参考（50 图+10 视频+10 音频）、支持提示词视频编辑与前后向续拍',
        modes: ['image-to-video', 'video-to-video'],
        mediaType: 'video',
        provider: this.name,
        supportsAudio: true,
        asOf: '2027-01-02',
        lifecycle: 'active',
      },
      // --- Sand.ai MAGI-2 (retained alongside MAGI-2.5: 4-30s, 1080p 25fps, 44.1kHz native audio, up to 20 mixed refs) ---
      {
        id: 'sand-ai/magi-2/text-to-video',
        name: 'MAGI-2 (文生视频)',
        description: 'Sand.ai MAGI-2，4–30 秒 1080p 25fps，44.1kHz 原生音频',
        modes: ['text-to-video'],
        mediaType: 'video',
        provider: this.name,
        supportsAudio: true,
        asOf: '2027-01-02',
        lifecycle: 'active',
      },
      {
        id: 'sand-ai/magi-2/image-to-video',
        name: 'MAGI-2 (图生视频)',
        description: 'Sand.ai MAGI-2 图生视频，4–30 秒 1080p 25fps，44.1kHz 原生音频',
        modes: ['image-to-video'],
        mediaType: 'video',
        provider: this.name,
        supportsAudio: true,
        asOf: '2027-01-02',
        lifecycle: 'active',
      },
      {
        id: 'sand-ai/magi-2/reference-to-video',
        name: 'MAGI-2 (参考生视频)',
        description: 'Sand.ai MAGI-2，最多 20 个混合参考，4–30 秒 1080p 25fps 原生音频',
        modes: ['image-to-video', 'video-to-video'],
        mediaType: 'video',
        provider: this.name,
        supportsAudio: true,
        asOf: '2027-01-02',
        lifecycle: 'active',
      },
      // --- Meta Muse Video 2 (4-30s, 720p 24fps, native audio, up to 20 ref images & continue-video) ---
      {
        id: 'meta/muse-video-2/text-to-video',
        name: 'Meta Muse Video 2 (文生视频)',
        description: 'Meta Muse Video 2，4–30 秒 720p 24fps 原生音频',
        modes: ['text-to-video'],
        mediaType: 'video',
        provider: this.name,
        supportsAudio: true,
        asOf: '2027-01-02',
        lifecycle: 'active',
      },
      {
        id: 'meta/muse-video-2/image-to-video',
        name: 'Meta Muse Video 2 (图生视频)',
        description: 'Meta Muse Video 2，支持首尾帧与最多 20 参考图，720p 24fps 原生音频',
        modes: ['image-to-video'],
        mediaType: 'video',
        provider: this.name,
        supportsAudio: true,
        asOf: '2027-01-02',
        lifecycle: 'active',
      },
      {
        id: 'meta/muse-video-2/continue-video',
        name: 'Meta Muse Video 2 (视频续拍)',
        description: 'Meta Muse Video 2 连续视频续拍，720p 24fps 原生音频',
        modes: ['video-to-video'],
        mediaType: 'video',
        provider: this.name,
        supportsAudio: true,
        asOf: '2027-01-02',
        lifecycle: 'active',
      },
      // --- Google Veo 3.1 ---
      {
        id: 'fal-ai/veo3.1',
        name: 'Veo 3.1',
        description: 'Google Veo 3.1 旗舰，4/6/8 秒原生对话与音效，支持最高 4K',
        modes: ['text-to-video', 'image-to-video'],
        mediaType: 'video',
        provider: this.name,
        supportsAudio: true,
        asOf: '2027-01-02',
        lifecycle: 'active',
      },
      {
        id: 'fal-ai/veo3.1/fast',
        name: 'Veo 3.1 Fast',
        description: 'Google Veo 3.1 快速版，4/6/8 秒原生音频',
        modes: ['text-to-video', 'image-to-video'],
        mediaType: 'video',
        provider: this.name,
        supportsAudio: true,
        asOf: '2027-01-02',
        lifecycle: 'active',
      },
      // --- Alibaba Wan 3.0 ---
      {
        id: 'alibaba/wan-3.0/text-to-video',
        name: 'Wan 3.0 (文生视频)',
        description: '阿里万相 3.0，5–30 秒原生 1080p 与音画同步',
        modes: ['text-to-video'],
        mediaType: 'video',
        provider: this.name,
        supportsAudio: true,
        asOf: '2027-01-02',
        lifecycle: 'active',
      },
      {
        id: 'alibaba/wan-3.0/image-to-video',
        name: 'Wan 3.0 (图生视频)',
        description: '阿里万相 3.0 图生视频，5–30 秒原生 1080p 与音画同步',
        modes: ['image-to-video'],
        mediaType: 'video',
        provider: this.name,
        supportsAudio: true,
        asOf: '2027-01-02',
        lifecycle: 'active',
      },
      // --- Vidu Q3 ---
      {
        id: 'fal-ai/vidu/q3/text-to-video',
        name: 'Vidu Q3 (文生视频)',
        description: '生数 Vidu Q3 文生视频，720p/1080p 原生音频',
        modes: ['text-to-video'],
        mediaType: 'video',
        provider: this.name,
        supportsAudio: true,
        asOf: '2027-01-02',
        lifecycle: 'active',
      },
      {
        id: 'fal-ai/vidu/q3/image-to-video',
        name: 'Vidu Q3 (图生视频)',
        description: '生数 Vidu Q3 图生视频，支持首尾帧与原生音频',
        modes: ['image-to-video'],
        mediaType: 'video',
        provider: this.name,
        supportsAudio: true,
        asOf: '2027-01-02',
        lifecycle: 'active',
      },
      // --- Lightricks LTX-2.5 (2027-01-02 frontline) ---
      {
        id: 'fal-ai/ltx-2.5/text-to-video/fast',
        name: 'LTX-2.5 Fast (文生视频 · 20s / 1440p / 多镜头)',
        description: 'Lightricks LTX-2.5 Fast（ltx-2.5-fast），最高 20 秒、最高 1440p、原生多镜头叙事与 Audio-to-Video 音频驱动',
        modes: ['text-to-video', 'image-to-video'],
        mediaType: 'video',
        provider: this.name,
        supportsAudio: true,
        asOf: '2027-01-02',
        lifecycle: 'active',
      },
      {
        id: 'fal-ai/ltx-2.5/text-to-video/pro',
        name: 'LTX-2.5 Pro (文生视频 · DFR 精细文字)',
        description: 'Lightricks LTX-2.5 Pro（ltx-2.5-pro），最高 10 秒、720p/1080p、DFR 精细细节与高保真画面文字',
        modes: ['text-to-video', 'image-to-video'],
        mediaType: 'video',
        provider: this.name,
        supportsAudio: true,
        asOf: '2027-01-02',
        lifecycle: 'active',
      },
      // --- LTX-2 ---
      {
        id: 'fal-ai/ltx-2/text-to-video/fast',
        name: 'LTX-2 Fast (文生视频)',
        description: 'Lightricks LTX-2 快速版，6–20 秒高速原生音画生成',
        modes: ['text-to-video'],
        mediaType: 'video',
        provider: this.name,
        supportsAudio: true,
        asOf: '2027-01-02',
        lifecycle: 'active',
      },
      // --- Kling V4 Pro ---
      {
        id: 'fal-ai/kling/v4/pro/image-to-video',
        name: 'Kling 4.0 Pro (图生视频)',
        description: '可灵 4.0 Pro 图生视频，1080p 原生音频与首尾帧控制',
        modes: ['image-to-video'],
        mediaType: 'video',
        provider: this.name,
        supportsAudio: true,
        asOf: '2027-01-02',
        lifecycle: 'active',
      },
      // --- ByteDance Seedance 2.5 ---
      {
        id: 'bytedance/seedance-2.5/text-to-video',
        name: 'Seedance 2.5 (文生视频)',
        description: '字节视频模型 2.5，原生音频/人声，4–30 秒',
        modes: ['text-to-video'],
        mediaType: 'video',
        provider: this.name,
        supportsAudio: true,
        asOf: '2027-01-02',
        lifecycle: 'active',
      },
      {
        id: 'bytedance/seedance-2.5/image-to-video',
        name: 'Seedance 2.5 (图生视频)',
        description: '首帧/尾帧图生视频，原生音频/人声，4–30 秒',
        modes: ['image-to-video'],
        mediaType: 'video',
        provider: this.name,
        supportsAudio: true,
        asOf: '2027-01-02',
        lifecycle: 'active',
      },
      // --- Kling 3.0 series ---
      {
        id: 'fal-ai/kling-video/v3/pro/text-to-video',
        name: 'Kling 3.0 Pro (文生视频)',
        description: '可灵 3.0 Pro，支持原生音频、多分镜、人脸绑定',
        modes: ['text-to-video'],
        mediaType: 'video',
        provider: this.name,
        supportsAudio: true,
        asOf: '2027-01-02',
        lifecycle: 'active',
      },
      {
        id: 'fal-ai/kling-video/v3/pro/image-to-video',
        name: 'Kling 3.0 Pro (图生视频)',
        description: '可灵 3.0 Pro 图生视频，支持原生音频',
        modes: ['image-to-video'],
        mediaType: 'video',
        provider: this.name,
        supportsAudio: true,
        asOf: '2027-01-02',
        lifecycle: 'active',
      },
      // --- MiniMax Hailuo 2.3 series ---
      {
        id: 'fal-ai/minimax/hailuo-2.3/standard/text-to-video',
        name: 'Hailuo 2.3 Standard (文生视频)',
        description: '海螺 2.3 标准版 768p，运动物理逼真',
        modes: ['text-to-video'],
        mediaType: 'video',
        provider: this.name,
        asOf: '2027-01-02',
        lifecycle: 'active',
      },
      {
        id: 'fal-ai/minimax/hailuo-2.3/standard/image-to-video',
        name: 'Hailuo 2.3 Standard (图生视频)',
        description: '海螺 2.3 标准版 768p 图生视频',
        modes: ['image-to-video'],
        mediaType: 'video',
        provider: this.name,
        asOf: '2027-01-02',
        lifecycle: 'active',
      },
      {
        id: 'fal-ai/minimax/hailuo-2.3/pro/image-to-video',
        name: 'Hailuo 2.3 Pro (图生视频)',
        description: '海螺 2.3 Pro 1080p 高清图生视频',
        modes: ['image-to-video'],
        mediaType: 'video',
        provider: this.name,
        asOf: '2027-01-02',
        lifecycle: 'active',
      },
      // --- Legacy routes (retained for existing project compatibility) ---
      {
        id: 'fal-ai/veo3',
        name: 'Veo 3',
        description: 'Google Veo 3（上代），原生对话/音效/环境音',
        modes: ['text-to-video'],
        mediaType: 'video',
        provider: this.name,
        supportsAudio: true,
        asOf: '2027-01-02',
        lifecycle: 'legacy',
        replacementModelId: 'fal-ai/veo3.1',
      },
      {
        id: 'fal-ai/minimax/hailuo-02/standard/text-to-video',
        name: 'MiniMax Hailuo-02 (768p)',
        description: 'MiniMax 海螺 02（旧代），768p 分辨率',
        modes: ['text-to-video'],
        mediaType: 'video',
        provider: this.name,
        asOf: '2027-01-02',
        lifecycle: 'legacy',
        replacementModelId: 'fal-ai/minimax/hailuo-2.3/standard/text-to-video',
      },
      {
        id: 'fal-ai/minimax/hailuo-02/standard/image-to-video',
        name: 'MiniMax Hailuo-02 (图生视频)',
        description: 'MiniMax 海螺 02 图生视频（旧代）',
        modes: ['image-to-video'],
        mediaType: 'video',
        provider: this.name,
        asOf: '2027-01-02',
        lifecycle: 'legacy',
        replacementModelId: 'fal-ai/minimax/hailuo-2.3/standard/image-to-video',
      },
      {
        id: 'fal-ai/vidu/q2/image-to-video/pro',
        name: 'Vidu Q2 Pro (图生视频)',
        description: '生数 Vidu Q2 Pro（上代）',
        modes: ['image-to-video'],
        mediaType: 'video',
        provider: this.name,
        asOf: '2027-01-02',
        lifecycle: 'legacy',
        replacementModelId: 'fal-ai/vidu/q3/image-to-video',
      },
      {
        id: 'fal-ai/vidu/start-end-to-video',
        name: 'Vidu 首尾帧过渡',
        description: '指定首帧和尾帧，生成平滑过渡视频（旧代）',
        modes: ['image-to-video'],
        mediaType: 'video',
        provider: this.name,
        asOf: '2027-01-02',
        lifecycle: 'legacy',
        replacementModelId: 'fal-ai/vidu/q3/image-to-video',
      },
      {
        id: 'fal-ai/vidu/reference-to-video',
        name: 'Vidu 参考图生视频',
        description: '基于参考图生成主体一致的视频（旧代）',
        modes: ['image-to-video'],
        mediaType: 'video',
        provider: this.name,
        asOf: '2027-01-02',
        lifecycle: 'legacy',
        replacementModelId: 'sand-ai/magi-2.5/reference-to-video',
      },
      {
        id: 'fal-ai/luma-dream-machine/ray-2',
        name: 'Luma Ray 2 (文生视频)',
        description: 'Luma Ray 2（旧代），5s/9s',
        modes: ['text-to-video'],
        mediaType: 'video',
        provider: this.name,
        asOf: '2027-01-02',
        lifecycle: 'legacy',
        replacementModelId: 'fal-ai/veo3.1',
      },
      {
        id: 'fal-ai/luma-dream-machine/ray-2/image-to-video',
        name: 'Luma Ray 2 (图生视频)',
        description: 'Luma Ray 2 图生视频（旧代）',
        modes: ['image-to-video'],
        mediaType: 'video',
        provider: this.name,
        asOf: '2027-01-02',
        lifecycle: 'legacy',
        replacementModelId: 'fal-ai/veo3.1',
      },
      {
        id: 'fal-ai/wan/v2.2-a14b/image-to-video',
        name: 'Wan 2.2 (图生视频)',
        description: '阿里万相 2.2（旧代），支持 LoRA',
        modes: ['image-to-video'],
        mediaType: 'video',
        provider: this.name,
        asOf: '2027-01-02',
        lifecycle: 'legacy',
        replacementModelId: 'alibaba/wan-3.0/image-to-video',
      },
    ]

    if (mediaType) {
      return models.filter((m) => m.mediaType === mediaType)
    }

    return models
  }

  // ==================== private methods ====================

  /** Map fal.ai task status to unified status */
  private mapStatus(falStatus: string): TaskStatusEnum {
    const statusMap: Record<string, TaskStatusEnum> = {
      IN_QUEUE: 'pending',
      IN_PROGRESS: 'processing',
      COMPLETED: 'completed',
      FAILED: 'failed',
    }
    return statusMap[falStatus] ?? 'pending'
  }

  /**
   * Parse a taskId
   * fal.ai task IDs are encoded as "modelId::requestId"
   */
  private parseTaskId(taskId: string): [string, string] {
    const separatorIndex = taskId.indexOf('::')
    if (separatorIndex === -1) {
      throw new ProviderError(
        '无效的任务 ID 格式，应为 "modelId::requestId"',
        'INVALID_TASK_ID',
        this.name
      )
    }
    return [
      taskId.substring(0, separatorIndex),
      taskId.substring(separatorIndex + 2),
    ]
  }

  /** Parse fal.ai response into the unified result format */
  private parseResult(
    taskId: string,
    result: FalResultResponse,
    modelId: string
  ): ImageResult | VideoResult {
    // image result
    if (result.images && result.images.length > 0) {
      return {
        taskId,
        imageUrls: result.images.map((img) => img.url),
        modelId,
        seed: result.seed,
        duration: result.timings?.inference,
      }
    }

    // video result (single video)
    if (result.video) {
      return {
        taskId,
        videoUrls: [result.video.url],
        modelId,
        processingTime: result.timings?.inference,
      }
    }

    // video result (multiple videos)
    if (result.videos && result.videos.length > 0) {
      return {
        taskId,
        videoUrls: result.videos.map((v) => v.url),
        modelId,
        processingTime: result.timings?.inference,
      }
    }

    throw new ProviderError('无法解析返回结果', 'PARSE_ERROR', this.name)
  }
}
