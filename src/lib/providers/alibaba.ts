/**
 * Alibaba Bailian Provider implementation
 * Supports Wan (Wanxiang) video generation and Qwen image generation models
 * Docs: https://help.aliyun.com/zh/model-studio/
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

// ==================== Alibaba Bailian API response types ====================

interface AliResponse<T = unknown> {
  request_id: string
  output: T
  usage?: Record<string, unknown>
}

interface AliAsyncOutput {
  task_id: string
  task_status: string
}

interface AliTaskOutput {
  task_id: string
  task_status: string
  task_metrics?: {
    TOTAL?: number
    SUCCEEDED?: number
    FAILED?: number
  }
  results?: Array<{
    url?: string
    code?: string
    message?: string
  }>
  video_url?: string
  cover_image_url?: string
  error_code?: string
  error_message?: string
  submit_time?: string
  end_time?: string
}

// ==================== Provider implementation ====================

export class AlibabaProvider extends BaseProvider {
  readonly name = 'alibaba'
  readonly displayName = '阿里百炼'

  constructor(config: ProviderConfig) {
    super({
      ...config,
      baseUrl: config.baseUrl || 'https://dashscope.aliyuncs.com/api/v1',
    })
  }

  /**
   * Get authentication headers - Alibaba Bailian uses API-Key auth
   */
  protected getAuthHeaders(): Record<string, string> {
    return {
      Authorization: `Bearer ${this.config.apiKey}`,
    }
  }

  /**
   * Generate an image
   */
  async generateImage(options: ImageOptions): Promise<ImageResult> {
    const body = {
      model: options.modelId,
      input: {
        prompt: options.prompt,
        negative_prompt: options.negativePrompt,
        ...(options.referenceImageUrl && {
          ref_img: options.referenceImageUrl,
        }),
      },
      parameters: {
        size: options.width && options.height
          ? `${options.width}*${options.height}`
          : undefined,
        n: options.count ?? 1,
        guidance_scale: options.guidanceScale,
        steps: options.steps,
        seed: options.seed,
        ...options.extra,
      },
    }

    // use the async task API
    const response = await this.request<AliResponse<AliAsyncOutput>>(
      '/services/aigc/text2image/image-synthesis',
      {
        method: 'POST',
        body,
        headers: {
          'X-DashScope-Async': 'enable',
        },
      }
    )

    // guard: async submission occasionally returns 200 but without output/task_id; accessing .task_id would throw TypeError
    if (!response.output?.task_id) {
      throw new ProviderError('未返回任务ID', 'NO_TASK_ID', this.name)
    }
    const taskId = response.output.task_id

    // poll until result is ready
    const finalStatus = await this.pollTaskStatus(taskId)

    // the status API does not echo back the model; backfill using the caller's modelId
    const result = this.requireResult(finalStatus.result) as ImageResult
    result.modelId = options.modelId
    return result
  }

  /**
   * Submit a video generation task without waiting for completion (two-phase mode).
   * Compatible with Wan 3.0 (`wan3.0-video`, `wan3.0-video-prime`), Wan 2.7 (`wan2.7-t2v/i2v/r2v`),
   * and legacy Wan 2.6 / 2.5 / 2.2 / 2.1 models across text-to-video, image-to-video, and reference-to-video.
   */
  async submitVideoTask(options: VideoOptions): Promise<{ taskId: string; modelId: string }> {
    // models that support audio embed the voiceover into the prompt
    let prompt = options.prompt
    if (options.audioEnabled && options.voiceover) {
      prompt = `${options.prompt}. 旁白: "${options.voiceover}"`
    }

    const isHappyWan = /^happywan(?:$|-)/i.test(options.modelId)
    const isModernWan = isHappyWan || /^wan(?:3\.0|2\.7)/i.test(options.modelId)
    if (isHappyWan) {
      if (options.duration !== undefined && (!Number.isInteger(options.duration) || options.duration < 4 || options.duration > 45)) {
        throw new ProviderError('HappyWan 时长须为 4–45 秒整数', 'BAD_PARAMETER', this.name)
      }
      const refImages = options.referenceImageUrls ?? []
      const refVideos = options.referenceVideoUrls ?? []
      const refAudios = options.referenceAudioUrls ?? []
      const totalRefs = refImages.length + refVideos.length + refAudios.length
      if (refImages.length > 50 || refVideos.length > 10 || refAudios.length > 10 || totalRefs > 70) {
        throw new ProviderError(
          `HappyWan 最多支持 50 图 + 10 视频 + 10 音频（共 70 个参考），收到 ${refImages.length} 图 / ${refVideos.length} 视频 / ${refAudios.length} 音频`,
          'REF_LIMIT_EXCEEDED',
          this.name
        )
      }
    }
    const input: Record<string, unknown> = {
      prompt,
      ...(options.negativePrompt && { negative_prompt: options.negativePrompt }),
      ...(options.firstFrameUrl && {
        img_url: options.firstFrameUrl,
      }),
      ...(options.lastFrameUrl && isModernWan && {
        last_frame_url: options.lastFrameUrl,
      }),
      ...(options.referenceVideoUrl && {
        video_url: options.referenceVideoUrl,
      }),
      ...(options.referenceImageUrls?.length && {
        reference_image_urls: options.referenceImageUrls,
      }),
      ...(options.referenceVideoUrls?.length && {
        reference_video_urls: options.referenceVideoUrls,
      }),
      ...(options.referenceAudioUrls?.length && {
        reference_audio_urls: options.referenceAudioUrls,
      }),
    }

    const parameters: Record<string, unknown> = {
      ...(options.width && options.height
        ? { size: `${options.width}*${options.height}` }
        : {}),
      ...(options.duration !== undefined && { duration: options.duration }),
      ...(options.fps !== undefined ? { fps: options.fps } : isHappyWan ? { fps: 24 } : {}),
      ...(options.motionStrength !== undefined && { motion_strength: options.motionStrength }),
      ...(options.guidanceScale !== undefined && { guidance_scale: options.guidanceScale }),
      ...(options.seed !== undefined && { seed: options.seed }),
      // pass through audio parameters (HappyWan / Wan 3.0 / 2.7 accept explicit boolean `audio`; keep `enable_audio` for legacy models)
      ...(isModernWan && options.audioEnabled !== undefined && {
        audio: options.audioEnabled,
      }),
      ...(options.audioEnabled && {
        enable_audio: true,
        ...(options.audioPrompt && { audio_prompt: options.audioPrompt }),
      }),
      ...options.extra,
    }

    const body = {
      model: options.modelId,
      input,
      parameters,
    }

    // video generation uses the async API
    const response = await this.request<AliResponse<AliAsyncOutput>>(
      '/services/aigc/video-generation/generation',
      {
        method: 'POST',
        body,
        headers: {
          'X-DashScope-Async': 'enable',
        },
      }
    )

    // guard: async submission occasionally returns 200 but without output/task_id; accessing .task_id would throw TypeError
    if (!response.output?.task_id) {
      throw new ProviderError('未返回任务ID', 'NO_TASK_ID', this.name)
    }
    return { taskId: response.output.task_id, modelId: options.modelId }
  }

  /**
   * Generate a video
   */
  async generateVideo(options: VideoOptions): Promise<VideoResult> {
    const { taskId } = await this.submitVideoTask(options)

    // poll with a longer interval since video generation takes more time
    const finalStatus = await this.pollTaskStatus(taskId, {
      interval: 5000,
    })

    // the status API does not echo back the model; backfill using the caller's modelId
    const result = this.requireResult(finalStatus.result) as VideoResult
    result.modelId = options.modelId
    return result
  }

  /**
   * Query task status
   */
  async getTaskStatus(taskId: string): Promise<TaskStatus> {
    const response = await this.request<AliResponse<AliTaskOutput>>(
      `/tasks/${taskId}`
    )

    const data = response.output
    const status = this.mapStatus(data.task_status)

    const taskStatus: TaskStatus = {
      taskId: data.task_id,
      status,
      createdAt: data.submit_time,
      updatedAt: data.end_time,
    }

    // calculate progress
    if (data.task_metrics) {
      const total = data.task_metrics.TOTAL ?? 1
      const succeeded = data.task_metrics.SUCCEEDED ?? 0
      taskStatus.progress = Math.round((succeeded / total) * 100)
    }

    // parse image result
    if (status === 'completed' && data.results && data.results.length > 0) {
      const validResults = data.results.filter((r) => r.url)
      if (validResults.length > 0) {
        taskStatus.result = {
          taskId: data.task_id,
          imageUrls: validResults.map((r) => r.url!),
          modelId: '',
        }
      }
    }

    // parse video result
    if (status === 'completed' && data.video_url) {
      taskStatus.result = {
        taskId: data.task_id,
        videoUrls: [data.video_url],
        coverImageUrl: data.cover_image_url,
        modelId: '',
      }
    }

    // failure info
    if (status === 'failed') {
      taskStatus.error = data.error_message
      taskStatus.errorCode = data.error_code
    }

    return taskStatus
  }

  /**
   * List available models
   */
  async listModels(mediaType?: MediaType): Promise<Model[]> {
    // model list verified against Alibaba Bailian official catalog (2026-12-31)
    // docs: https://help.aliyun.com/zh/model-studio/
    const models: Model[] = [
      // ==================== Video generation (HappyWan & Wan series) ====================
      // --- HappyWan (Wan 4.0-tier flagship: 45s continuous shots, 70 multimodal refs, 30+ languages native audio) ---
      {
        id: 'happywan',
        name: 'HappyWan (旗舰 · 45秒 / 70参考)',
        description: '阿里通义万相 + HappyHorse 新一代旗舰，最长 45 秒 1080p 24fps、30+ 语种原生音画、最高 70 参考（50 图+10 视频+10 音频）、支持视频编辑/续拍与 25,000 字 Prompt（DashScope 需配工作区专属 Base URL：{WorkspaceId}.{region}.maas.aliyuncs.com）',
        modes: ['text-to-video', 'image-to-video', 'video-to-video'],
        mediaType: 'video',
        provider: this.name,
        supportsAudio: true,
        asOf: '2026-12-31',
        lifecycle: 'active',
      },
      {
        id: 'happywan-prime',
        name: 'HappyWan Prime (加速版 · 45秒 / 70参考)',
        description: 'HappyWan 加速旗舰版，最长 45 秒 1080p 24fps、30+ 语种原生音画、最高 70 多模态参考（DashScope 需配工作区专属 Base URL：{WorkspaceId}.{region}.maas.aliyuncs.com）',
        modes: ['text-to-video', 'image-to-video', 'video-to-video'],
        mediaType: 'video',
        provider: this.name,
        supportsAudio: true,
        asOf: '2026-12-31',
        lifecycle: 'active',
      },
      // --- wan3.0 series ---
      {
        id: 'wan3.0-video',
        name: '万相 3.0 (全模态视频)',
        description: '阿里万相 3.0 旗舰，最高 30 秒 1080p 原生音画，支持文/图/参考生视频',
        modes: ['text-to-video', 'image-to-video', 'video-to-video'],
        mediaType: 'video',
        provider: this.name,
        supportsAudio: true,
        asOf: '2026-12-31',
        lifecycle: 'active',
      },
      {
        id: 'wan3.0-video-prime',
        name: '万相 3.0 Prime (极速版)',
        description: '万相 3.0 Prime 极速档，最高 30 秒 1080p 原生音画，支持文/图/参考生视频',
        modes: ['text-to-video', 'image-to-video', 'video-to-video'],
        mediaType: 'video',
        provider: this.name,
        supportsAudio: true,
        asOf: '2026-12-31',
        lifecycle: 'active',
      },
      // --- wan2.7 series ---
      {
        id: 'wan2.7-t2v',
        name: '万相 2.7 (文生视频)',
        description: '万相 2.7 文生视频，多镜头叙事与音画同步',
        modes: ['text-to-video'],
        mediaType: 'video',
        provider: this.name,
        supportsAudio: true,
        asOf: '2026-12-31',
        lifecycle: 'active',
      },
      {
        id: 'wan2.7-i2v',
        name: '万相 2.7 (图生视频)',
        description: '万相 2.7 图生视频，支持首尾帧与视频续写',
        modes: ['image-to-video'],
        mediaType: 'video',
        provider: this.name,
        supportsAudio: true,
        asOf: '2026-12-31',
        lifecycle: 'active',
      },
      {
        id: 'wan2.7-r2v',
        name: '万相 2.7 (参考生视频)',
        description: '万相 2.7 多主体参考与音色参考生视频',
        modes: ['image-to-video', 'video-to-video'],
        mediaType: 'video',
        provider: this.name,
        supportsAudio: true,
        asOf: '2026-12-31',
        lifecycle: 'active',
      },
      // --- wan2.6 series (legacy) ---
      {
        id: 'wan2.6-i2v-flash',
        name: '万相 2.6 Flash (图生视频)',
        description: '万相 2.6 快速图生视频',
        modes: ['image-to-video'],
        mediaType: 'video',
        provider: this.name,
        asOf: '2026-12-31',
        lifecycle: 'legacy',
        replacementModelId: 'wan3.0-video-prime',
        deprecationNote: '建议升级至 wan3.0-video-prime 或 wan2.7-i2v',
      },
      {
        id: 'wan2.6-i2v',
        name: '万相 2.6 (图生视频)',
        description: '万相 2.6 标准图生视频',
        modes: ['image-to-video'],
        mediaType: 'video',
        provider: this.name,
        asOf: '2026-12-31',
        lifecycle: 'legacy',
        replacementModelId: 'wan3.0-video',
        deprecationNote: '建议升级至 wan3.0-video 或 wan2.7-i2v',
      },
      // --- wan2.5 series (legacy) ---
      {
        id: 'wan2.5-i2v-preview',
        name: '万相 2.5 Preview (图生视频)',
        description: '万相 2.5 预览版图生视频',
        modes: ['image-to-video'],
        mediaType: 'video',
        provider: this.name,
        asOf: '2026-12-31',
        lifecycle: 'legacy',
        replacementModelId: 'wan3.0-video',
      },
      // --- wan2.2 series (legacy) ---
      {
        id: 'wan2.2-i2v-plus',
        name: '万相 2.2 Plus (图生视频)',
        description: '万相 2.2 高质量图生视频',
        modes: ['image-to-video'],
        mediaType: 'video',
        provider: this.name,
        asOf: '2026-12-31',
        lifecycle: 'legacy',
        replacementModelId: 'wan3.0-video',
      },
      // --- wanx2.1 series (legacy, kept for compatibility) ---
      {
        id: 'wanx2.1-i2v-turbo',
        name: '万相 2.1 Turbo (图生视频)',
        description: '万相 2.1 快速图生视频',
        modes: ['image-to-video'],
        mediaType: 'video',
        provider: this.name,
        asOf: '2026-12-31',
        lifecycle: 'legacy',
        replacementModelId: 'wan3.0-video-prime',
      },
      {
        id: 'wanx2.1-i2v-plus',
        name: '万相 2.1 Plus (图生视频)',
        description: '万相 2.1 高质量图生视频',
        modes: ['image-to-video'],
        mediaType: 'video',
        provider: this.name,
        asOf: '2026-12-31',
        lifecycle: 'legacy',
        replacementModelId: 'wan3.0-video',
      },
      // ==================== Image generation ====================
      {
        id: 'wanx-v1',
        name: '通义万相 (文生图)',
        description: '通义万相文生图模型',
        modes: ['text-to-image'],
        mediaType: 'image',
        provider: this.name,
        asOf: '2026-12-31',
        lifecycle: 'legacy',
      },
      {
        id: 'qwen-vl-max',
        name: '通义千问 VL Max',
        description: '通义千问视觉语言模型（图片理解/分析）',
        modes: ['text-to-image'],
        mediaType: 'image',
        provider: this.name,
        asOf: '2026-12-31',
        lifecycle: 'active',
      },
    ]

    if (mediaType) {
      return models.filter((m) => m.mediaType === mediaType)
    }

    return models
  }

  // ==================== Private methods ====================

  /** Map Alibaba Bailian task status to unified status */
  private mapStatus(aliStatus: string): TaskStatusEnum {
    const statusMap: Record<string, TaskStatusEnum> = {
      PENDING: 'pending',
      RUNNING: 'processing',
      SUCCEEDED: 'completed',
      FAILED: 'failed',
      CANCELED: 'cancelled',
      UNKNOWN: 'pending',
    }
    return statusMap[aliStatus] ?? 'pending'
  }
}
