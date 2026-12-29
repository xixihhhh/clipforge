/**
 * lxmone.xyz Provider
 * Fixed-host image and video API adapter for https://lxmone.xyz/v1.
 *
 * Endpoints (verified against https://lxmone.xyz/api/v1/docs/model-catalog?lang=en):
 * - Image text-to-image:  POST /v1/images/generations
 * - Image reference edit: POST /v1/images/edits
 * - Video submit:         POST /v1/videos
 * - Video poll:           GET  /v1/videos/{id}
 * - Video content:        GET  /v1/videos/{id}/content (manual redirect + stripped auth on CDN hop)
 *
 * Curated models:
 * - Image: seedream-5.5 (text-to-image + up to 9 reference images), nano-banana-3 (text-to-image)
 * - Video: seedance-2.6, seedance-2.6-flash, wan3.0-fixed, kling-4.5-preview, minimax-h3-15s
 *
 * Security & billing invariants:
 * - Credentials are locked to https://lxmone.xyz/v1 (custom baseUrl overrides are ignored).
 * - All authenticated JSON endpoints pass redirect: "error".
 * - Billable POST requests are single-attempt with Idempotency-Key (zero blind retries).
 * - Output URLs are restricted to https:// only.
 */
import { randomUUID } from 'node:crypto'
import { assertPublicUrl } from '@/lib/ssrf-guard'
import { BaseProvider, ProviderError } from './base'
import { downloadProviderVideo } from './video-download'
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

export const LXMONE_ORIGIN = 'https://lxmone.xyz'
export const LXMONE_BASE_URL = `${LXMONE_ORIGIN}/v1`

const TASK_ID_RE = /^[a-zA-Z0-9._:-]{1,256}$/
const DATA_IMAGE_RE = /^data:image\/(?:png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/i
const BASE64_RE = /^[A-Za-z0-9+/=]+$/
const MAX_URL_LENGTH = 2048

export interface LxmoneVideoSpec {
  id: string
  name: string
  description: string
  minSeconds: number
  maxSeconds: number
  defaultSeconds: number
  durationField: 'duration' | 'seconds'
  resolutions: readonly string[]
  aspectRatios: readonly string[]
  maxRefImages: number
  maxRefVideos: number
  maxRefAudios: number
  maxRefTotal: number
  allowsBase64Images: boolean
  /**
   * - 'toggle': accepts generate_audio boolean
   * - 'always': native audio-video always generated; do not send generate_audio
   * - 'none': no native audio toggle supported
   */
  audioMode: 'toggle' | 'always' | 'none'
  /** True when the model supports multi-subject reference-to-video / storyboard film */
  multiReferenceCapable: boolean
}

export const LXMONE_VIDEO_SPECS: Readonly<Record<string, LxmoneVideoSpec>> = {
  'seedance-2.6': {
    id: 'seedance-2.6',
    name: 'Seedance 2.6 (lxmone.xyz)',
    description: '文/图/多模态参考生视频，5–30 秒，720p/1080p/4K，支持音频生成开关',
    minSeconds: 5,
    maxSeconds: 30,
    defaultSeconds: 5,
    durationField: 'duration',
    resolutions: ['720p', '1080p', '4K'],
    aspectRatios: ['16:9', '9:16', '1:1', '4:3', '3:4', '21:9'],
    maxRefImages: 30,
    maxRefVideos: 10,
    maxRefAudios: 10,
    maxRefTotal: 50,
    allowsBase64Images: true,
    audioMode: 'toggle',
    multiReferenceCapable: true,
  },
  'seedance-2.6-flash': {
    id: 'seedance-2.6-flash',
    name: 'Seedance 2.6 Flash (lxmone.xyz)',
    description: 'Seedance 2.6 快速版，4–30 秒，480p/720p/1080p，支持多模态参考',
    minSeconds: 4,
    maxSeconds: 30,
    defaultSeconds: 5,
    durationField: 'duration',
    resolutions: ['480p', '720p', '1080p'],
    aspectRatios: ['16:9', '9:16', '1:1', '4:3', '3:4', '21:9'],
    maxRefImages: 10,
    maxRefVideos: 5,
    maxRefAudios: 5,
    maxRefTotal: 20,
    allowsBase64Images: true,
    audioMode: 'none',
    multiReferenceCapable: true,
  },
  'wan3.0-fixed': {
    id: 'wan3.0-fixed',
    name: 'Wan 3.0 Fixed (lxmone.xyz)',
    description: '万相 3.0，5–30 秒，720p/1080p，支持公网 HTTPS 参考素材与音频生成',
    minSeconds: 5,
    maxSeconds: 30,
    defaultSeconds: 5,
    durationField: 'duration',
    resolutions: ['720p', '1080p'],
    aspectRatios: ['16:9', '9:16', '1:1', '4:3', '3:4', '21:9'],
    maxRefImages: 10,
    maxRefVideos: 5,
    maxRefAudios: 5,
    maxRefTotal: 20,
    allowsBase64Images: false,
    audioMode: 'toggle',
    multiReferenceCapable: true,
  },
  'kling-4.5-preview': {
    id: 'kling-4.5-preview',
    name: 'Kling 4.5 Preview (lxmone.xyz)',
    description: '可灵 4.5 Preview，10–45 秒，480p/1080p，支持公网 HTTPS 首尾帧（最多 2 张图）',
    minSeconds: 10,
    maxSeconds: 45,
    defaultSeconds: 10,
    durationField: 'duration',
    resolutions: ['480p', '1080p'],
    aspectRatios: ['16:9', '9:16', '1:1', '4:3', '3:4', '21:9'],
    maxRefImages: 2,
    maxRefVideos: 0,
    maxRefAudios: 0,
    maxRefTotal: 2,
    allowsBase64Images: false,
    audioMode: 'none',
    multiReferenceCapable: false,
  },
  'minimax-h3-15s': {
    id: 'minimax-h3-15s',
    name: 'MiniMax H3 15s (lxmone.xyz)',
    description: 'MiniMax H3 原生音画同出视频，2–15 秒，720p（16:9 / 9:16），支持多模态参考',
    minSeconds: 2,
    maxSeconds: 15,
    defaultSeconds: 15,
    durationField: 'seconds',
    resolutions: ['720p'],
    aspectRatios: ['16:9', '9:16'],
    maxRefImages: 7,
    maxRefVideos: 3,
    maxRefAudios: 3,
    maxRefTotal: 13,
    allowsBase64Images: true,
    audioMode: 'always',
    multiReferenceCapable: true,
  },
}

interface LxmoneImageSpec {
  id: string
  name: string
  description: string
  maxRefImages: number
}

const LXMONE_IMAGE_SPECS: Readonly<Record<string, LxmoneImageSpec>> = {
  'seedream-5.5': {
    id: 'seedream-5.5',
    name: 'Seedream 5.5 (lxmone.xyz)',
    description: '文生图与参考图编辑（最多 9 张参考图），支持 1K/2K 与多种常见画幅',
    maxRefImages: 9,
  },
  'nano-banana-3': {
    id: 'nano-banana-3',
    name: 'Nano Banana 3 (lxmone.xyz)',
    description: '高分辨率文生图模型，支持多种常见画幅',
    maxRefImages: 0,
  },
}

const IMAGE_SIZE_BY_RATIO: ReadonlyArray<{ ratio: string; size: string; w: number; h: number }> = [
  { ratio: '1:1', size: '1024x1024', w: 1, h: 1 },
  { ratio: '16:9', size: '1920x1080', w: 16, h: 9 },
  { ratio: '9:16', size: '1080x1920', w: 9, h: 16 },
  { ratio: '4:3', size: '1440x1080', w: 4, h: 3 },
  { ratio: '3:4', size: '1080x1440', w: 3, h: 4 },
  { ratio: '21:9', size: '2560x1080', w: 21, h: 9 },
]

export function getLxmoneVideoSpec(modelId: string | null | undefined): LxmoneVideoSpec | undefined {
  if (!modelId) return undefined
  return LXMONE_VIDEO_SPECS[modelId.trim()]
}

export function isLxmoneVideoModel(modelId: string | null | undefined): boolean {
  return Boolean(getLxmoneVideoSpec(modelId))
}

interface LxmoneImageResponse {
  id?: string
  data?: Array<{ url?: string; b64_json?: string; media_type?: string }>
  error?: string | { message?: string }
}

interface LxmoneVideoCreateResponse {
  id?: string
  task_id?: string
  request_id?: string
  status?: string
  model?: string
  error?: string | { message?: string }
}

interface LxmoneVideoStatusResponse {
  id?: string
  task_id?: string
  request_id?: string
  status?: string
  progress?: number
  model?: string
  url?: string
  video_url?: string
  output_url?: string
  urls?: unknown[]
  videos?: Array<{ url?: string } | string>
  metadata?: { direct_url?: string }
  error?: string | { message?: string }
  message?: string
}

class LxmonePollRetryError extends ProviderError {
  retryAfterMs?: number

  constructor(message: string, code: string, statusCode: number, retryAfterMs?: number) {
    super(message, code, 'lxmone', statusCode)
    this.retryAfterMs = retryAfterMs
  }
}

function isHttpsUrlString(value: string): boolean {
  if (!value.startsWith('https://') || value.length > MAX_URL_LENGTH) {
    return false
  }
  try {
    const parsed = new URL(value)
    return parsed.protocol === 'https:' && !parsed.username && !parsed.password
  } catch {
    return false
  }
}

function isCleanHttpsUrl(value: unknown): value is string {
  return typeof value === 'string' && isHttpsUrlString(value)
}

function nearestRatio(
  width: number | undefined,
  height: number | undefined,
  allowed: readonly string[]
): string | undefined {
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

function pickImageSize(width: number | undefined, height: number | undefined): string {
  if (!width || !height) return '1024x1024'
  const target = Math.log(width / height)
  let best = IMAGE_SIZE_BY_RATIO[0]
  let bestDistance = Infinity
  for (const entry of IMAGE_SIZE_BY_RATIO) {
    const distance = Math.abs(Math.log(entry.w / entry.h) - target)
    if (distance < bestDistance) {
      bestDistance = distance
      best = entry
    }
  }
  return best.size
}

/** Pick highest offered tier at or below the requested resolution (never silently upscales 720p to 1080p). */
function pickVideoResolution(
  width: number | undefined,
  height: number | undefined,
  allowed: readonly string[]
): string {
  const rank = (tier: string): number => (tier.toUpperCase() === '4K' ? 2160 : parseInt(tier, 10))
  const sorted = [...allowed].sort((a, b) => rank(a) - rank(b))
  if (!width || !height) {
    return sorted.find((r) => r.toLowerCase() === '720p') ?? sorted[0]
  }
  const shortSide = Math.min(width, height)
  const wanted = shortSide <= 540 ? 480 : shortSide <= 900 ? 720 : shortSide <= 1440 ? 1080 : 2160
  return [...sorted].reverse().find((t) => rank(t) <= wanted) ?? sorted[0]
}

function parseRetryAfterMs(header: string | null): number | undefined {
  if (!header) return undefined
  const trimmed = header.trim()
  if (/^\d+(?:\.\d+)?$/.test(trimmed)) {
    const sec = Number(trimmed)
    if (Number.isFinite(sec) && sec >= 0) return Math.min(60_000, Math.max(1_000, Math.round(sec * 1000)))
  }
  const parsedDate = Date.parse(trimmed)
  if (Number.isFinite(parsedDate)) {
    const delta = parsedDate - Date.now()
    return Math.min(60_000, Math.max(1_000, delta))
  }
  return undefined
}

function extractErrorDetail(payload: unknown): string | undefined {
  if (!payload || typeof payload !== 'object') return undefined
  const obj = payload as { error?: string | { message?: string }; message?: string }
  if (typeof obj.error === 'string' && obj.error.trim()) return obj.error.trim()
  if (obj.error && typeof obj.error === 'object' && typeof obj.error.message === 'string' && obj.error.message.trim()) {
    return obj.error.message.trim()
  }
  if (typeof obj.message === 'string' && obj.message.trim()) return obj.message.trim()
  return undefined
}

export class LxmoneProvider extends BaseProvider {
  readonly name = 'lxmone'
  readonly displayName = 'lxmone.xyz'

  constructor(config: ProviderConfig) {
    // Pin credentials strictly to https://lxmone.xyz/v1; never allow custom baseUrl overrides.
    super({
      ...config,
      name: 'lxmone',
      apiKey: config.apiKey?.trim() ?? '',
      baseUrl: LXMONE_BASE_URL,
    })
  }

  protected getAuthHeaders(): Record<string, string> {
    if (!this.config.apiKey) {
      throw new ProviderError('请先填写 lxmone.xyz API Key', 'AUTH_REQUIRED', this.name, 401)
    }
    return { Authorization: `Bearer ${this.config.apiKey}` }
  }

  private redact(text: string): string {
    const key = this.config.apiKey
    return key ? text.split(key).join('[REDACTED]') : text
  }

  // ==================== image ====================

  async generateImage(options: ImageOptions): Promise<ImageResult> {
    this.assertNoUnsupportedImageParams(options)
    const spec = LXMONE_IMAGE_SPECS[options.modelId]
    if (!spec) {
      throw new ProviderError(
        `lxmone.xyz 暂不支持图片模型 "${options.modelId}"，可用: seedream-5.5 / nano-banana-3`,
        'UNSUPPORTED_MODEL',
        this.name
      )
    }

    const references = [
      ...(options.referenceImageUrl ? [options.referenceImageUrl] : []),
      ...(options.referenceImageUrls ?? []).filter((u) => u !== options.referenceImageUrl),
    ]

    if (spec.maxRefImages === 0 && (references.length > 0 || options.mode === 'image-to-image')) {
      throw new ProviderError(
        `${options.modelId} 仅支持文生图，不支持参考图编辑；如需参考图编辑请改用 seedream-5.5`,
        'UNSUPPORTED_INPUT',
        this.name
      )
    }
    if (options.mode === 'image-to-image' && references.length === 0) {
      throw new ProviderError(`${options.modelId} 参考图编辑需要至少 1 张参考图`, 'UNSUPPORTED_INPUT', this.name)
    }
    if (references.length > spec.maxRefImages) {
      throw new ProviderError(
        `${options.modelId} 最多支持 ${spec.maxRefImages} 张参考图，收到 ${references.length} 张`,
        'UNSUPPORTED_INPUT',
        this.name
      )
    }

    const validatedRefs = references.map((ref) => this.validateImageInput(ref, true, options.modelId))
    const prompt = this.buildPrompt(options.prompt, options.negativePrompt)
    const size = pickImageSize(options.width, options.height)
    const isEdit = validatedRefs.length > 0
    const path = isEdit ? '/images/edits' : '/images/generations'
    const payload: Record<string, unknown> = {
      model: options.modelId,
      prompt,
      size,
      n: 1,
      response_format: 'url',
      ...(isEdit ? { images: validatedRefs } : {}),
    }

    const response = await this.postBillable<LxmoneImageResponse>(path, payload)
    const imageUrls = (response?.data ?? []).flatMap((item) => {
      if (isCleanHttpsUrl(item?.url)) return [item.url]
      if (typeof item?.b64_json === 'string' && BASE64_RE.test(item.b64_json)) {
        const mime = item.media_type && /^image\/(?:png|jpeg|webp)$/.test(item.media_type)
          ? item.media_type
          : 'image/png'
        return [`data:${mime};base64,${item.b64_json}`]
      }
      return []
    })

    if (imageUrls.length === 0) {
      throw new ProviderError(
        'lxmone.xyz 未返回有效的 https 图片结果，请先核对平台任务记录',
        'NO_RESULT',
        this.name
      )
    }

    return {
      taskId: typeof response.id === 'string' && response.id ? response.id : randomUUID(),
      modelId: options.modelId,
      imageUrls,
    }
  }

  // ==================== video ====================

  async submitVideoTask(options: VideoOptions): Promise<{ taskId: string; modelId: string }> {
    this.assertNoUnsupportedVideoParams(options)
    const spec = getLxmoneVideoSpec(options.modelId)
    if (!spec) {
      throw new ProviderError(
        `lxmone.xyz 暂不支持视频模型 "${options.modelId}"，可用: ${Object.keys(LXMONE_VIDEO_SPECS).join(' / ')}`,
        'UNSUPPORTED_MODEL',
        this.name
      )
    }

    if (options.lastFrameUrl && !options.firstFrameUrl) {
      throw new ProviderError('尾帧需要同时提供首帧', 'UNSUPPORTED_INPUT', this.name)
    }

    const frameImages = [
      ...(options.firstFrameUrl ? [options.firstFrameUrl] : []),
      ...(options.lastFrameUrl ? [options.lastFrameUrl] : []),
    ]
    const refImages = options.referenceImageUrls ?? []
    const refVideos = [
      ...(options.referenceVideoUrl ? [options.referenceVideoUrl] : []),
      ...(options.referenceVideoUrls ?? []).filter((u) => u !== options.referenceVideoUrl),
    ]
    const refAudios = options.referenceAudioUrls ?? []

    if (frameImages.length > 0 && refImages.length > 0) {
      throw new ProviderError(
        '首尾帧与参考图数组不能混用，请将首帧放入参考图序列或仅使用首尾帧',
        'UNSUPPORTED_INPUT',
        this.name
      )
    }

    const allImages = frameImages.length > 0 ? frameImages : refImages
    if (options.mode === 'image-to-video' && allImages.length === 0) {
      throw new ProviderError('图生视频需要提供首帧或参考图', 'UNSUPPORTED_INPUT', this.name)
    }
    if (options.mode === 'video-to-video' && allImages.length === 0 && refVideos.length === 0 && refAudios.length === 0) {
      throw new ProviderError('参考生视频需要至少一项参考素材', 'UNSUPPORTED_INPUT', this.name)
    }

    if (allImages.length > spec.maxRefImages) {
      throw new ProviderError(
        `${spec.id} 最多支持 ${spec.maxRefImages} 张图片，收到 ${allImages.length} 张`,
        'UNSUPPORTED_INPUT',
        this.name
      )
    }
    if (refVideos.length > spec.maxRefVideos) {
      throw new ProviderError(
        spec.maxRefVideos === 0
          ? `${spec.id} 不支持参考视频输入`
          : `${spec.id} 最多支持 ${spec.maxRefVideos} 段参考视频，收到 ${refVideos.length} 段`,
        'UNSUPPORTED_INPUT',
        this.name
      )
    }
    if (refAudios.length > spec.maxRefAudios) {
      throw new ProviderError(
        spec.maxRefAudios === 0
          ? `${spec.id} 不支持参考音频输入`
          : `${spec.id} 最多支持 ${spec.maxRefAudios} 段参考音频，收到 ${refAudios.length} 段`,
        'UNSUPPORTED_INPUT',
        this.name
      )
    }
    const totalRefs = allImages.length + refVideos.length + refAudios.length
    if (totalRefs > spec.maxRefTotal) {
      throw new ProviderError(
        `${spec.id} 参考素材总数上限为 ${spec.maxRefTotal}，收到 ${totalRefs}`,
        'UNSUPPORTED_INPUT',
        this.name
      )
    }

    // Validate duration strictly against model bounds to prevent silent truncation or over-billing.
    const duration = options.duration ?? spec.defaultSeconds
    if (!Number.isFinite(duration) || !Number.isInteger(duration) || duration < spec.minSeconds || duration > spec.maxSeconds) {
      throw new ProviderError(
        `${spec.id} 支持 ${spec.minSeconds}–${spec.maxSeconds} 秒整数时长，收到 ${String(options.duration)}`,
        'UNSUPPORTED_INPUT',
        this.name
      )
    }

    // Validate aspect ratio strictly for fixed-ratio models like minimax-h3-15s (16:9 / 9:16 only).
    let aspectRatio: string | undefined
    if (options.width && options.height) {
      if (spec.aspectRatios.length === 2 && options.width === options.height) {
        throw new ProviderError(
          `${spec.id} 仅支持 ${spec.aspectRatios.join(' / ')} 画幅，不支持 1:1`,
          'UNSUPPORTED_INPUT',
          this.name
        )
      }
      aspectRatio = nearestRatio(options.width, options.height, spec.aspectRatios)
    }

    // Validate audio option against model audio mode.
    if (spec.audioMode === 'always' && options.audioEnabled === false) {
      throw new ProviderError(
        `${spec.id} 为原生音画同出模型，不支持关闭音频`,
        'UNSUPPORTED_INPUT',
        this.name
      )
    }
    if (spec.audioMode === 'none' && options.audioEnabled === true) {
      throw new ProviderError(
        `${spec.id} 不支持音频生成开关，请关闭音频选项或改用 seedance-2.6 / wan3.0-fixed / minimax-h3-15s`,
        'UNSUPPORTED_INPUT',
        this.name
      )
    }

    const validatedImages = allImages.map((ref) =>
      this.validateImageInput(ref, spec.allowsBase64Images, spec.id)
    )
    const validatedVideos = refVideos.map((ref) => this.validateHttpsMediaUrl(ref, '参考视频'))
    const validatedAudios = refAudios.map((ref) => this.validateHttpsMediaUrl(ref, '参考音频'))

    let promptText = options.prompt
    const wantsAudio = spec.audioMode === 'always' || (spec.audioMode === 'toggle' && options.audioEnabled === true)
    if (wantsAudio && options.audioPrompt && !promptText.includes(options.audioPrompt)) {
      promptText = `${promptText}. ${options.audioPrompt}`
    } else if (wantsAudio && options.voiceover && !options.audioPrompt) {
      promptText = `${promptText}. 旁白: "${options.voiceover}"`
    }
    const prompt = this.buildPrompt(promptText, options.negativePrompt)

    const resolution = pickVideoResolution(options.width, options.height, spec.resolutions)
    const payload: Record<string, unknown> = {
      model: spec.id,
      prompt,
      [spec.durationField]: duration,
      resolution,
      ...(aspectRatio ? { aspect_ratio: aspectRatio } : {}),
      ...(validatedImages.length > 0 ? { reference_images: validatedImages } : {}),
      ...(validatedVideos.length > 0 ? { reference_videos: validatedVideos } : {}),
      ...(validatedAudios.length > 0 ? { reference_audios: validatedAudios } : {}),
      ...(spec.audioMode === 'toggle' ? { generate_audio: options.audioEnabled ?? false } : {}),
    }

    const created = await this.postBillable<LxmoneVideoCreateResponse>(
      '/videos',
      payload,
      options.idempotencyKey
    )
    const taskId = created?.id || created?.task_id || created?.request_id
    if (typeof taskId !== 'string' || !TASK_ID_RE.test(taskId)) {
      throw new ProviderError(
        'lxmone.xyz 提交响应缺少有效任务 ID，请先检查平台记录，不要重复提交',
        'INVALID_RESPONSE',
        this.name
      )
    }
    return { taskId, modelId: spec.id }
  }

  async generateVideo(options: VideoOptions): Promise<VideoResult> {
    const startTime = Date.now()
    const { taskId, modelId } = await this.submitVideoTask(options)
    const finalStatus = await this.waitForTask(taskId)
    const result = this.requireResult(finalStatus.result) as VideoResult
    result.modelId = modelId
    result.duration = options.duration
    result.processingTime = Date.now() - startTime
    const spec = getLxmoneVideoSpec(modelId)
    result.hasAudio = spec?.audioMode === 'always' ? true : (options.audioEnabled ?? false)
    return result
  }

  async waitForTask(
    taskId: string,
    options: { interval?: number; maxAttempts?: number } = {}
  ): Promise<TaskStatus> {
    const interval = options.interval ?? 10_000
    const maxAttempts = options.maxAttempts ?? 120
    const maxConsecutiveErrors = 5
    let consecutiveErrors = 0
    let conflictCount = 0

    for (let attempt = 0; attempt < maxAttempts; attempt++) {
      let status: TaskStatus
      try {
        status = await this.getTaskStatus(taskId)
        consecutiveErrors = 0
        conflictCount = 0
      } catch (error) {
        if (error instanceof LxmonePollRetryError) {
          if (error.statusCode === 429) {
            await this.sleep(error.retryAfterMs ?? 15_000)
            continue
          }
          if (error.statusCode === 409) {
            conflictCount++
            const backoff = Math.min(30_000, interval * Math.pow(2, Math.min(conflictCount - 1, 3)))
            await this.sleep(backoff)
            continue
          }
        }
        consecutiveErrors++
        if (consecutiveErrors >= maxConsecutiveErrors) {
          const err = new ProviderError(
            `任务状态查询连续失败 ${consecutiveErrors} 次（任务 ${taskId} 可能仍在云端执行，未必失败）: ${error instanceof Error ? error.message : String(error)}`,
            'STATUS_UNKNOWN',
            this.name
          )
          err.taskId = taskId
          throw err
        }
        await this.sleep(interval)
        continue
      }

      if (status.status === 'failed' || status.status === 'cancelled') {
        const err = new ProviderError(
          `任务失败: ${status.error ?? '未知错误'}`,
          status.errorCode ?? 'TASK_FAILED',
          this.name
        )
        err.taskId = taskId
        throw err
      }
      if (status.status === 'completed') {
        return status
      }
      await this.sleep(interval)
    }

    const err = new ProviderError(
      `任务轮询超时，已尝试 ${maxAttempts} 次（任务 ${taskId} 可能仍在云端执行）`,
      'POLL_TIMEOUT',
      this.name
    )
    err.taskId = taskId
    throw err
  }

  async getTaskStatus(taskId: string): Promise<TaskStatus> {
    if (typeof taskId !== 'string' || !TASK_ID_RE.test(taskId)) {
      throw new ProviderError('lxmone.xyz 任务 ID 无效', 'UNSUPPORTED_INPUT', this.name, 400)
    }

    const headers = this.getAuthHeaders()
    const url = `${LXMONE_BASE_URL}/videos/${encodeURIComponent(taskId)}`
    let response: Response
    try {
      response = await fetch(url, {
        method: 'GET',
        headers,
        redirect: 'error',
        cache: 'no-store',
        signal: AbortSignal.timeout(this.config.timeout ?? 30_000),
      })
    } catch (error) {
      const isTimeout = error instanceof DOMException && error.name === 'AbortError'
      throw new ProviderError(
        isTimeout ? '查询 lxmone.xyz 任务状态超时' : '查询 lxmone.xyz 任务状态网络异常',
        isTimeout ? 'TIMEOUT' : 'NETWORK_ERROR',
        this.name
      )
    }

    if (response.status === 429) {
      const retryAfterMs = parseRetryAfterMs(response.headers.get('retry-after'))
      throw new LxmonePollRetryError('lxmone.xyz 状态查询限流 (HTTP 429)', 'RATE_LIMITED', 429, retryAfterMs)
    }
    if (response.status === 409) {
      throw new LxmonePollRetryError('lxmone.xyz 任务状态暂未就绪 (HTTP 409)', 'TASK_CONFLICT', 409)
    }
    if (!response.ok) {
      const detail = await response.text().catch(() => '')
      throw new ProviderError(
        `lxmone.xyz 查询任务失败 (HTTP ${response.status})${detail ? `: ${this.redact(detail).slice(0, 200)}` : ''}`,
        'API_ERROR',
        this.name,
        response.status
      )
    }

    const payload = (await response.json().catch(() => null)) as LxmoneVideoStatusResponse | null
    if (!payload || typeof payload.status !== 'string' || !payload.status.trim()) {
      throw new ProviderError('lxmone.xyz 任务状态响应缺少 status 字段', 'INVALID_RESPONSE', this.name)
    }

    const rawStatus = payload.status.trim().toLowerCase()
    const mapped = this.mapVideoStatus(rawStatus)
    if (!mapped) {
      throw new ProviderError(`lxmone.xyz 返回未知任务状态: ${rawStatus}`, 'INVALID_RESPONSE', this.name)
    }

    const taskStatus: TaskStatus = {
      taskId,
      status: mapped,
      ...(typeof payload.progress === 'number' ? { progress: payload.progress } : {}),
    }

    if (mapped === 'failed') {
      const detail = extractErrorDetail(payload)
      if (rawStatus === 'unverified') {
        taskStatus.error = detail
          ? `任务结果待核验（${this.redact(detail)}），请保留任务 ID 联系平台核查，不要自动重试提交`
          : '任务结果待核验，请保留任务 ID 联系平台核查，不要自动重试提交'
      } else {
        taskStatus.error = detail ? this.redact(detail) : `lxmone.xyz 视频任务未完成 (${rawStatus})`
      }
      return taskStatus
    }

    if (mapped === 'completed') {
      const directUrls = this.extractDirectVideoUrls(payload, taskId)
      if (directUrls.length > 0) {
        taskStatus.result = {
          taskId,
          videoUrls: directUrls,
          modelId: payload.model ?? '',
        } as VideoResult
      } else {
        const localUrl = await this.downloadVideoContent(taskId, headers)
        taskStatus.result = {
          taskId,
          videoUrls: [localUrl],
          modelId: payload.model ?? '',
        } as VideoResult
      }
    }

    return taskStatus
  }

  private mapVideoStatus(raw: string): TaskStatusEnum | undefined {
    switch (raw) {
      case 'queued':
      case 'pending':
        return 'pending'
      case 'processing':
      case 'in_progress':
      case 'running':
        return 'processing'
      case 'completed':
      case 'succeeded':
        return 'completed'
      case 'failed':
      case 'unverified':
      case 'cancelled':
      case 'canceled':
      case 'expired':
      case 'rejected':
        return 'failed'
      default:
        return undefined
    }
  }

  private extractDirectVideoUrls(payload: LxmoneVideoStatusResponse, taskId: string): string[] {
    const contentPath = `/v1/videos/${encodeURIComponent(taskId)}/content`
    const candidates: unknown[] = [
      payload.metadata?.direct_url,
      payload.video_url,
      payload.output_url,
      payload.url,
      ...(Array.isArray(payload.urls) ? payload.urls : []),
      ...(Array.isArray(payload.videos)
        ? payload.videos.map((v) => (typeof v === 'string' ? v : v?.url))
        : []),
    ]
    const seen = new Set<string>()
    const out: string[] = []
    for (const candidate of candidates) {
      if (!isCleanHttpsUrl(candidate)) continue
      const parsed = new URL(candidate)
      // Authenticated /v1/videos/{id}/content must go through the manual-redirect downloader, not be handed out raw.
      if (parsed.origin === LXMONE_ORIGIN && parsed.pathname === contentPath && !parsed.search) {
        continue
      }
      if (!seen.has(candidate)) {
        seen.add(candidate)
        out.push(candidate)
      }
    }
    return out
  }

  /**
   * Download video via GET /v1/videos/{id}/content.
   * Uses redirect: 'manual' so if lxmone.xyz redirects to a third-party CDN host,
   * Authorization is stripped and the target URL is SSRF-validated before download.
   */
  private async downloadVideoContent(taskId: string, headers: Record<string, string>): Promise<string> {
    const contentUrl = `${LXMONE_BASE_URL}/videos/${encodeURIComponent(taskId)}/content`
    let probe: Response
    try {
      probe = await fetch(contentUrl, {
        method: 'GET',
        headers,
        redirect: 'manual',
        signal: AbortSignal.timeout(30_000),
      })
    } catch {
      throw new ProviderError('视频下载连接失败，请使用原任务 ID 重试查询', 'DOWNLOAD_FAILED', this.name)
    }

    if ([301, 302, 303, 307, 308].includes(probe.status)) {
      await probe.body?.cancel().catch(() => {})
      const location = probe.headers.get('location')
      if (!location) {
        throw new ProviderError('视频重定向缺少目标地址', 'DOWNLOAD_FAILED', this.name)
      }
      let target: URL
      try {
        target = new URL(location, contentUrl)
      } catch {
        throw new ProviderError('视频重定向目标地址无效', 'DOWNLOAD_FAILED', this.name)
      }
      if (target.protocol !== 'https:' || target.username || target.password) {
        throw new ProviderError('视频下载地址必须是安全 https 链接', 'DOWNLOAD_FAILED', this.name)
      }
      await assertPublicUrl(target.href)
      // Never forward Authorization on redirect hops to third-party CDN hosts.
      const downloadHeaders = target.origin === LXMONE_ORIGIN ? headers : {}
      try {
        return await downloadProviderVideo(target.href, downloadHeaders)
      } catch {
        throw new ProviderError('视频下载未完成，请使用原任务 ID 重新查询', 'DOWNLOAD_FAILED', this.name)
      }
    }

    await probe.body?.cancel().catch(() => {})
    if (!probe.ok) {
      throw new ProviderError(`视频下载失败 (HTTP ${probe.status})`, 'DOWNLOAD_FAILED', this.name, probe.status)
    }

    try {
      return await downloadProviderVideo(contentUrl, headers)
    } catch {
      throw new ProviderError('视频下载未完成，请使用原任务 ID 重新查询', 'DOWNLOAD_FAILED', this.name)
    }
  }

  // ==================== shared helpers ====================

  /**
   * Single-attempt billable POST with Idempotency-Key and redirect: 'error'.
   * Zero blind retries so timeouts/5xx/network drops can never double-bill.
   */
  private async postBillable<T>(
    path: string,
    body: Record<string, unknown>,
    idempotencyKey?: string
  ): Promise<T> {
    const authHeaders = this.getAuthHeaders()
    const key = idempotencyKey?.trim() || randomUUID()
    const url = `${LXMONE_BASE_URL}${path}`
    const timeoutMs = this.config.timeout ?? 120_000

    let response: Response
    try {
      response = await fetch(url, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...authHeaders,
          'Idempotency-Key': key,
        },
        body: JSON.stringify(body),
        redirect: 'error',
        signal: AbortSignal.timeout(timeoutMs),
      })
    } catch (error) {
      const isTimeout = error instanceof DOMException && error.name === 'AbortError'
      throw new ProviderError(
        isTimeout
          ? `lxmone.xyz 请求超时（${timeoutMs}ms）——服务端可能已受理该任务，请先核对平台记录，不要重复提交`
          : 'lxmone.xyz 网络请求异常——服务端可能已受理该任务，请先核对平台记录，不要重复提交',
        isTimeout ? 'TIMEOUT' : 'NETWORK_ERROR',
        this.name
      )
    }

    if (!response.ok) {
      const raw = await response.text().catch(() => '')
      let detail: string | undefined
      try {
        detail = extractErrorDetail(JSON.parse(raw))
      } catch {
        detail = raw.trim() || undefined
      }
      const uncertain = response.status >= 500 || response.status === 408
      const err = new ProviderError(
        `lxmone.xyz 请求失败 (HTTP ${response.status})${detail ? `: ${this.redact(detail).slice(0, 200)}` : ''}${uncertain ? '，任务可能已受理，请先核对平台记录，不要重复提交' : ''}`,
        'API_ERROR',
        this.name,
        response.status
      )
      throw err
    }

    const parsed = (await response.json().catch(() => null)) as T | null
    if (!parsed || typeof parsed !== 'object') {
      throw new ProviderError('lxmone.xyz 返回了无效的 JSON 响应', 'INVALID_RESPONSE', this.name)
    }
    return parsed
  }

  private validateImageInput(ref: string, allowsBase64: boolean, modelId: string): string {
    if (isHttpsUrlString(ref)) return ref
    if (allowsBase64 && DATA_IMAGE_RE.test(ref)) return ref
    if (!allowsBase64 && ref.startsWith('data:')) {
      throw new ProviderError(
        `${modelId} 仅支持公网 https 图片链接，不支持 Base64 图片输入`,
        'UNSUPPORTED_INPUT',
        this.name
      )
    }
    throw new ProviderError(
      allowsBase64
        ? `${modelId} 仅支持安全 https 图片链接或 PNG/JPEG/WebP Base64 数据`
        : `${modelId} 仅支持公开 https 图片链接`,
      'UNSUPPORTED_INPUT',
      this.name
    )
  }

  private validateHttpsMediaUrl(ref: string, label: string): string {
    if (isHttpsUrlString(ref)) return ref
    throw new ProviderError(`${label}仅支持公开 https 链接`, 'UNSUPPORTED_INPUT', this.name)
  }

  private buildPrompt(prompt: string, negativePrompt?: string): string {
    const full = negativePrompt?.trim() ? `${prompt}. Avoid: ${negativePrompt.trim()}` : prompt
    if (!full.trim()) {
      throw new ProviderError('提示词不能为空', 'UNSUPPORTED_INPUT', this.name)
    }
    return full
  }

  private assertNoUnsupportedImageParams(options: ImageOptions): void {
    const unsupported: string[] = []
    if (options.count != null && options.count !== 1) unsupported.push('count（一次一张）')
    if (options.seed != null) unsupported.push('seed')
    if (options.steps != null) unsupported.push('steps')
    if (options.guidanceScale != null) unsupported.push('guidanceScale')
    if (options.extra && Object.keys(options.extra).length > 0) unsupported.push('extra')
    if (unsupported.length > 0) {
      throw new ProviderError(
        `lxmone.xyz 图片模型不支持参数: ${unsupported.join(', ')}，请在生成设置中清空后重试`,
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
    if (options.allowCustomPassthrough && !isLxmoneVideoModel(options.modelId)) {
      unsupported.push('allowCustomPassthrough')
    }
    if (options.extra && Object.keys(options.extra).length > 0) unsupported.push('extra')
    if (unsupported.length > 0) {
      throw new ProviderError(
        `lxmone.xyz 视频模型不支持参数: ${unsupported.join(', ')}，请在生成设置中清空后重试`,
        'UNSUPPORTED_INPUT',
        this.name
      )
    }
  }

  async listModels(mediaType?: MediaType): Promise<Model[]> {
    const imageModels: Model[] = Object.values(LXMONE_IMAGE_SPECS).map((spec) => ({
      id: spec.id,
      name: spec.name,
      description: spec.description,
      modes: spec.maxRefImages > 0 ? ['text-to-image', 'image-to-image'] : ['text-to-image'],
      mediaType: 'image',
      provider: this.name,
    }))

    const videoModels: Model[] = Object.values(LXMONE_VIDEO_SPECS).map((spec) => ({
      id: spec.id,
      name: spec.name,
      description: spec.description,
      modes: spec.multiReferenceCapable
        ? ['text-to-video', 'image-to-video', 'video-to-video']
        : ['text-to-video', 'image-to-video'],
      mediaType: 'video',
      provider: this.name,
      supportsAudio: spec.audioMode !== 'none',
    }))

    const all = [...imageModels, ...videoModels]
    if (mediaType) return all.filter((m) => m.mediaType === mediaType)
    return all
  }
}
