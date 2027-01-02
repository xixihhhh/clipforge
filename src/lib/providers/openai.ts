/**
 * OpenAI 官方 Provider 实现
 * 支持图片生成（文生图 + 图生图编辑）：GPT Image 系列（gpt-image-2 旗舰 / gpt-image-1.5 等），兼容 DALL·E 3/2。
 * 文档参考: https://platform.openai.com/docs/api-reference/images
 *
 * 说明：
 * - 文生图：POST /images/generations（JSON，同步返回）。
 * - 图生图（编辑）：POST /images/edits（multipart/form-data，同步返回），
 *   支持 gpt-image-* 与 dall-e-2；dall-e-3 不支持编辑。
 * - gpt-image-* 系列只返回 base64（b64_json），不支持 response_format；
 *   DALL·E 2/3 支持 response_format=url。本实现统一把 base64 包成 data URI 返回，
 *   下游落库（persistSource）已支持 data: 协议。
 * - gpt-image-2 支持任意分辨率（宽高被 16 整除、比例 1:3~3:1），竖屏带货可直接出 9:16。
 * - 视频任务支持 OpenAI 兼容自建服务的 /videos 和 /video/generations，成片带鉴权下载到本地。
 * - OpenAI Sora API 已于 2026-09-24 正式停服：默认目录已下架 sora-2 / sora-2-pro，显式调用立即拦截抛 MODEL_DEPRECATED (410)。
 */

import { BaseProvider, ProviderError } from './base'
import { downloadProviderVideo } from './video-download'
import { assertPublicUrl } from '@/lib/ssrf-guard'
import { isExplicitlyAllowedRelayHost } from './relay-host'
import { openAIRelayPaths } from './openai-relay-paths'
import type {
  ProviderConfig,
  ImageOptions,
  ImageResult,
  VideoResult,
  VideoOptions,
  TaskStatus,
  Model,
  MediaType,
} from './types'

export const OPENAI_SORA_RETIRED_DATE = '2026-09-24'
export const OPENAI_SORA_DEPRECATION_NOTE =
  'OpenAI Sora API 已于 2026-09-24 正式停服，不会再发起外部请求。请迁移至 Seedance 2.6、Muse Video 2、MAGI-2.5 / MAGI-2 或 Veo 3.1。'

export function isRetiredSoraModel(modelId: string): boolean {
  return /^(?:openai\/)?sora(?:[-_.:]|$)/i.test(modelId.trim())
}

// ==================== OpenAI API 响应类型 ====================

interface OpenAIImageResponse {
  created: number
  data: Array<{
    url?: string
    b64_json?: string
    revised_prompt?: string
  }>
  [key: string]: unknown
}

// ==================== Provider 实现 ====================

export class OpenAIProvider extends BaseProvider {
  readonly name = 'openai'
  readonly displayName = 'OpenAI'

  private readonly videoEndpoint: '/videos' | '/video/generations'
  private readonly videoStatusPath: string
  private readonly videoContentPath: string

  constructor(config: ProviderConfig) {
    const routes = openAIRelayPaths(config.baseUrl || 'https://api.openai.com/v1')
    const base = routes.endpoint.replace(/\/+$/, '')
    // A full submission URL selects the legacy compatible contract without probing or
    // retrying a billable POST against a second endpoint.
    const legacy = base.endsWith('/video/generations')
    super({ ...config, baseUrl: base.replace(/\/(video\/generations|videos)$/, '') })
    this.videoEndpoint = legacy ? '/video/generations' : '/videos'
    this.videoStatusPath = routes.status
    this.videoContentPath = routes.content
  }

  /**
   * 生成图片（同步接口）
   * 有参考图 / image-to-image 走编辑接口，否则走文生图。
   */
  async generateImage(options: ImageOptions): Promise<ImageResult> {
    const references = options.referenceImageUrls?.length
      ? options.referenceImageUrls
      : options.referenceImageUrl ? [options.referenceImageUrl] : []
    if (options.mode === 'image-to-image' || references.length) {
      return this.editImage(options, references)
    }
    return this.textToImage(options)
  }

  async submitVideoTask(options: VideoOptions): Promise<{ taskId: string; modelId: string }> {
    if (isRetiredSoraModel(options.modelId)) {
      throw new ProviderError(
        `模型 "${options.modelId}" 已停服：OpenAI Sora API 已于 ${OPENAI_SORA_RETIRED_DATE} 正式停服，不会发起外部请求。请迁移至 Seedance 2.6、Muse Video 2、MAGI-2.5 / MAGI-2 或 Veo 3.1。`,
        'MODEL_DEPRECATED',
        this.name,
        410
      )
    }
    if (options.mode === 'video-to-video' || options.lastFrameUrl || options.referenceVideoUrls?.length || options.referenceAudioUrls?.length) {
      throw new ProviderError('此视频接口不支持尾帧、参考视频或参考音频', 'NOT_SUPPORTED', this.name)
    }
    if (options.mode === 'image-to-video' && !options.firstFrameUrl) {
      throw new ProviderError('图生视频缺少首帧图片', 'BAD_REFERENCE', this.name)
    }
    const duration = options.duration
    if (duration !== undefined && (!Number.isFinite(duration) || duration <= 0)) {
      throw new ProviderError('视频时长必须为正数', 'BAD_PARAMETER', this.name)
    }
    const seconds = duration === undefined ? undefined : String(duration)
    const size = options.openaiSize?.trim() || undefined
    let response: { id?: string }
    if (this.videoEndpoint === '/video/generations') {
      response = await this.videoRequest(this.videoEndpoint, {
        model: options.modelId, prompt: options.prompt, ...(seconds && { seconds }), ...(size && { size }),
        ...(options.firstFrameUrl && { input_reference: options.firstFrameUrl }),
      })
    } else {
      const form = new FormData()
      form.append('model', options.modelId)
      form.append('prompt', options.prompt)
      if (seconds) form.append('seconds', seconds)
      if (size) form.append('size', size)
      if (options.firstFrameUrl) {
        const { blob, filename } = await this.fetchReferenceImage(options.firstFrameUrl)
        form.append('input_reference', blob, filename)
      }
      response = await this.videoRequest(this.videoEndpoint, form)
    }
    if (!this.validVideoTaskId(response.id)) throw new ProviderError('视频接口未返回任务 ID，请检查服务端记录，勿直接重复提交', 'NO_TASK_ID', this.name)
    return { taskId: response.id, modelId: options.modelId }
  }

  async generateVideo(options: VideoOptions): Promise<VideoResult> {
    const { taskId } = await this.submitVideoTask(options)
    const status = await this.waitForTask(taskId)
    return this.requireResult(status.result) as VideoResult
  }

  private validVideoTaskId(value: unknown): value is string {
    return typeof value === 'string' && !!value && value.length <= 256 && value !== '.' && value !== '..' &&
      [...value].every(char => char.charCodeAt(0) >= 32 && char.charCodeAt(0) !== 127) && !this.containsVideoKey(value)
  }

  private containsVideoKey(value: string): boolean {
    const key = this.config.apiKey
    return !!key && (value.includes(key) || value.includes(encodeURIComponent(key)))
  }

  /** Relay hosts are configured by the user; never take a polling destination from an API reply. */
  private async videoRelayUrl(path: string): Promise<string> {
    let url: URL
    try { url = new URL(this.config.baseUrl + path) }
    catch { throw new ProviderError('无效的视频中转地址 / Invalid video relay endpoint', 'BAD_ENDPOINT', this.name) }
    if (url.username || url.password || url.hash || url.search ||
      (!isExplicitlyAllowedRelayHost(url.hostname) && url.protocol !== 'https:') ||
      (url.protocol !== 'http:' && url.protocol !== 'https:')) {
      throw new ProviderError('无效的视频中转地址 / Invalid video relay endpoint', 'BAD_ENDPOINT', this.name)
    }
    if (!isExplicitlyAllowedRelayHost(url.hostname)) await assertPublicUrl(url.href)
    return url.href
  }

  /** One fetch per call, including 429/timeouts. GET-only polling may recover separately. */
  private async videoRequest<T>(path: string, body?: Record<string, unknown> | FormData): Promise<T> {
    const url = await this.videoRelayUrl(path)
    const post = body !== undefined
    const uncertain = '；服务端可能已受理，请先核查任务，勿重复提交'
    const multipart = body instanceof FormData
    let response: Response
    try {
      response = await fetch(url, {
        method: post ? 'POST' : 'GET',
        headers: { ...(!multipart && { 'Content-Type': 'application/json' }), ...this.getAuthHeaders(),
          ...(!multipart && this.config.headers) },
        ...(post && { body: multipart ? body : JSON.stringify(body) }),
        redirect: 'error',
        signal: AbortSignal.timeout(this.config.timeout ?? (post ? 120000 : 30000)),
      })
    } catch (error) {
      const timedOut = error instanceof Error && ['AbortError', 'TimeoutError'].includes(error.name)
      throw new ProviderError((timedOut ? '视频请求超时' : '视频网络请求异常') + (post ? uncertain : ''),
        timedOut ? 'TIMEOUT' : 'NETWORK_ERROR', this.name)
    }
    if (!response.ok) {
      await response.body?.cancel().catch(() => {})
      throw new ProviderError(`视频请求失败 (HTTP ${response.status})` + (post ? uncertain : ''),
        'API_ERROR', this.name, response.status)
    }
    const data = await response.json().catch(() => undefined)
    if (!data || typeof data !== 'object' || Array.isArray(data)) {
      throw new ProviderError('视频响应无效' + (post ? uncertain : ''), 'INVALID_RESPONSE', this.name)
    }
    return data as T
  }

  async getTaskStatus(taskId: string): Promise<TaskStatus> {
    if (!this.validVideoTaskId(taskId)) throw new ProviderError('任务编号无效', 'BAD_TASK_ID', this.name)
    const path = this.videoStatusPath.replace('{id}', encodeURIComponent(taskId))
    const response = await this.videoRequest<{
      id?: string; status?: string; progress?: number | null; model?: string;
      error?: { message?: string; code?: string }; seconds?: string;
      video_url?: unknown; output_url?: unknown; url?: unknown; metadata?: { direct_url?: unknown };
    }>(path)
    const statuses: Record<string, TaskStatus['status']> = {
      queued: 'pending', pending: 'pending', in_progress: 'processing', processing: 'processing',
      completed: 'completed', failed: 'failed', cancelled: 'cancelled', canceled: 'cancelled',
    }
    const status = response.status && Object.hasOwn(statuses, response.status) && statuses[response.status]
    if (!status) throw new ProviderError('未知视频任务状态', 'UNKNOWN_STATUS', this.name)
    const redact = (value?: string) => typeof value !== 'string' ? undefined : this.containsVideoKey(value) ? '[REDACTED]' : value
    const result: TaskStatus = { taskId, status,
      ...(typeof response.progress === 'number' && { progress: response.progress }),
      ...(response.error && { error: redact(response.error.message), errorCode: redact(response.error.code) }),
    }
    if (status === 'completed') {
      const direct = [response.video_url, response.output_url, response.url, response.metadata?.direct_url]
        .find(value => value !== undefined && value !== null && value !== '')
      const contentPath = this.videoContentPath.replace('{id}', encodeURIComponent(taskId))
      let videoUrl: string
      if (direct === undefined) {
        const content = await this.videoRelayUrl(contentPath)
        videoUrl = await downloadProviderVideo(content, this.getAuthHeaders())
      } else {
        let target: URL
        try {
          if (typeof direct !== 'string' || this.containsVideoKey(direct)) throw new Error()
          target = new URL(direct)
          if (target.protocol !== 'https:' || target.username || target.password || target.hash) throw new Error()
          await assertPublicUrl(target.href)
        } catch {
          throw new ProviderError('视频结果地址不安全，请使用原任务编号重新查询', 'BAD_RESULT_URL', this.name)
        }
        const base = new URL(this.config.baseUrl)
        const authenticated = target.origin === base.origin && target.pathname.startsWith(base.pathname.replace(/\/+$/, '') + '/')
        videoUrl = await downloadProviderVideo(target.href, authenticated ? this.getAuthHeaders() : {})
      }
      result.result = { taskId, modelId: redact(response.model) ?? '', videoUrls: [videoUrl],
        ...(response.seconds && { duration: Number(response.seconds) }) }
    }
    return result
  }

  /**
   * 获取可用模型列表（2026-12 当前 GPT Image 系列，均支持文生图 + 图生图编辑）
   * 注：OpenAI Sora API 已于 2026-09-24 停服，默认目录已移除 sora-2 / sora-2-pro。
   */
  async listModels(mediaType?: MediaType): Promise<Model[]> {
    const models: Model[] = [
      {
        id: 'gpt-image-2',
        name: 'GPT Image 2',
        description: 'OpenAI 2026 旗舰图像模型，任意分辨率（含 9:16 竖屏）、文字渲染与商品保真图生图最佳',
        modes: ['text-to-image', 'image-to-image'],
        mediaType: 'image',
        provider: this.name,
        asOf: '2026-12-31',
        lifecycle: 'active',
      },
      {
        id: 'gpt-image-1.5',
        name: 'GPT Image 1.5',
        description: '更快更省的 GPT Image 上代模型，支持图生图编辑',
        modes: ['text-to-image', 'image-to-image'],
        mediaType: 'image',
        provider: this.name,
        asOf: '2026-12-31',
        lifecycle: 'legacy',
        replacementModelId: 'gpt-image-2',
        deprecationNote: '已有新一代 GPT Image 2，建议新项目切换至 gpt-image-2',
      },
    ]

    return mediaType ? models.filter((model) => model.mediaType === mediaType) : models
  }

  // ==================== 私有方法 ====================

  /** 文生图：POST /images/generations（JSON） */
  private async textToImage(options: ImageOptions): Promise<ImageResult> {
    const model = options.modelId
    const isGptImage = model.startsWith('gpt-image')
    const isDalle3 = model.startsWith('dall-e-3')

    const body: Record<string, unknown> = {
      model,
      prompt: options.prompt,
      // DALL·E 3 仅支持 n=1；其余按请求数量（gpt-image 支持多张）
      n: isDalle3 ? 1 : (options.count ?? 1),
      size: this.pickSize(model, options.width, options.height),
      // 仅 DALL·E 系列支持 response_format；gpt-image-* 恒返回 b64_json，不能传该字段
      ...(isGptImage ? {} : { response_format: 'url' }),
      ...options.extra,
    }

    const response = await this.request<OpenAIImageResponse>('/images/generations', {
      method: 'POST',
      body,
      timeout: 120000, // 生图较慢，超时设为 2 分钟
    })

    return this.mapResult(model, response)
  }

  /** 图生图（编辑）：POST /images/edits（multipart） */
  private async editImage(options: ImageOptions, references: string[]): Promise<ImageResult> {
    const model = options.modelId
    if (model.startsWith('dall-e-3')) {
      throw new ProviderError('DALL·E 3 不支持图生图（图片编辑），请改用 gpt-image-1', 'NOT_SUPPORTED', this.name)
    }
    if (!references.length) {
      throw new ProviderError('图生图缺少参考图', 'BAD_REFERENCE', this.name)
    }

    const isDalle2 = model.startsWith('dall-e-2')
    if (isDalle2 && references.length > 1) {
      throw new ProviderError('DALL·E 2 仅支持一张参考图，请选择支持多图编辑的模型', 'NOT_SUPPORTED', this.name)
    }

    const form = new FormData()
    form.append('model', model)
    form.append('prompt', options.prompt)
    form.append('n', String(isDalle2 ? 1 : (options.count ?? 1)))
    form.append('size', this.pickSize(model, options.width, options.height))
    // gpt-image-* 用数组字段 image[]；dall-e-2 用单字段 image
    for (const reference of references) {
      const { blob, filename } = await this.fetchReferenceImage(reference)
      form.append(isDalle2 ? 'image' : 'image[]', blob, filename)
    }
    // 仅 dall-e-2 支持 response_format；gpt-image-* 恒返回 b64_json
    if (isDalle2) form.append('response_format', 'url')

    const response = await this.postMultipart<OpenAIImageResponse>('/images/edits', form)
    return this.mapResult(model, response)
  }

  /** 解析图片响应：url 直接用，b64_json 包成 data URI */
  private mapResult(model: string, response: OpenAIImageResponse): ImageResult {
    const imageUrls = (response.data ?? [])
      .map((d) => d.url ?? (d.b64_json ? `data:image/png;base64,${d.b64_json}` : undefined))
      .filter((u): u is string => Boolean(u))

    if (imageUrls.length === 0) {
      throw new ProviderError('生成成功但未返回图片数据', 'NO_RESULT', this.name)
    }

    return {
      taskId: `openai-img-${response.created ?? Date.now()}`,
      imageUrls,
      modelId: model,
    }
  }

  /**
   * 把参考图（data URI 或 http(s) URL）取成 Blob，供 multipart 上传
   */
  private async fetchReferenceImage(ref: string): Promise<{ blob: Blob; filename: string }> {
    if (ref.startsWith('data:')) {
      const comma = ref.indexOf(',')
      if (comma === -1) throw new ProviderError('参考图 data URI 解析失败', 'BAD_REFERENCE', this.name)
      const mime = ref.slice(5, comma).split(';')[0] || 'image/png'
      const buf = Buffer.from(ref.slice(comma + 1), 'base64')
      return { blob: new Blob([new Uint8Array(buf)], { type: mime }), filename: `image.${this.extFromMime(mime)}` }
    }
    const resp = await fetch(ref)
    if (!resp.ok) throw new ProviderError(`参考图下载失败: ${resp.status}`, 'BAD_REFERENCE', this.name)
    const blob = await resp.blob()
    const mime = blob.type || resp.headers.get('content-type') || 'image/png'
    return { blob, filename: `image.${this.extFromMime(mime)}` }
  }

  /** multipart POST：不手动设 Content-Type，让 fetch 自动带 boundary */
  private async postMultipart<T>(path: string, form: FormData, timeoutMs = 120000): Promise<T> {
    const url = `${this.config.baseUrl}${path}`
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), timeoutMs)
    try {
      const resp = await fetch(url, {
        method: 'POST',
        headers: { Authorization: `Bearer ${this.config.apiKey}` },
        body: form,
        signal: controller.signal,
      })
      if (!resp.ok) {
        const errBody = await resp.text().catch(() => '')
        throw new ProviderError(
          `API 请求失败: ${resp.status} ${resp.statusText} - ${errBody}`,
          'API_ERROR',
          this.name,
          resp.status
        )
      }
      return (await resp.json()) as T
    } catch (e) {
      if (e instanceof ProviderError) throw e
      const isTimeout = e instanceof DOMException && e.name === 'AbortError'
      throw new ProviderError(
        isTimeout ? `请求超时（${timeoutMs}ms），服务端可能已受理并计费，请先核查任务，勿重复提交` : `网络请求异常: ${e instanceof Error ? e.message : String(e)}`,
        isTimeout ? 'TIMEOUT' : 'NETWORK_ERROR',
        this.name
      )
    } finally {
      clearTimeout(timer)
    }
  }

  /** MIME → 文件扩展名 */
  private extFromMime(mime: string): string {
    if (mime.includes('webp')) return 'webp'
    if (mime.includes('jpeg') || mime.includes('jpg')) return 'jpg'
    return 'png'
  }

  /**
   * 把请求的宽高映射成 OpenAI 各模型允许的 size 字符串（按横/竖/方就近取值）
   */
  private pickSize(model: string, width?: number, height?: number): string {
    const w = width ?? 1024
    const h = height ?? 1024
    const ratio = w / h
    // DALL·E 3 允许：1024x1024 / 1792x1024 / 1024x1792
    if (model.startsWith('dall-e-3')) {
      if (ratio > 1.2) return '1792x1024'
      if (ratio < 0.83) return '1024x1792'
      return '1024x1024'
    }
    // DALL·E 2 仅方图
    if (model.startsWith('dall-e-2')) return '1024x1024'
    // gpt-image-2 / 2-2026-*：支持任意分辨率，按真实比例就近取（带货可直接出 9:16）
    if (model.startsWith('gpt-image-2')) return this.fitArbitrarySize(w, h)
    // 其余 gpt-image-*（1 / 1.5 / mini）：标准三档 1024x1024 / 1536x1024 / 1024x1536
    if (ratio > 1.2) return '1536x1024'
    if (ratio < 0.83) return '1024x1536'
    return '1024x1024'
  }

  /**
   * gpt-image-2 任意分辨率适配：把长边收到 1536（控成本/时延），
   * 宽高对齐到 16 的倍数，并把比例夹到 1:3 ~ 3:1（API 约束）
   */
  private fitArbitrarySize(width: number, height: number): string {
    const LONG = 1536
    let w = width
    let h = height
    const longest = Math.max(w, h)
    if (longest > LONG) {
      const s = LONG / longest
      w *= s
      h *= s
    }
    const round16 = (n: number) => Math.max(256, Math.round(n / 16) * 16)
    w = round16(w)
    h = round16(h)
    // 比例夹到 1:3 ~ 3:1
    if (w / h > 3) w = round16(h * 3)
    if (h / w > 3) h = round16(w * 3)
    return `${w}x${h}`
  }
}
