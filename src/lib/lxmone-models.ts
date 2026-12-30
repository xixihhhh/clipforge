// Browser-safe model capabilities shared by planning, UI and the server adapter.
import type { MediaImageSpec, MediaVideoSpec } from './providers/openai-media-input'

export const LXMONE_ORIGIN = 'https://lxmone.xyz'
export const LXMONE_BASE_URL = `${LXMONE_ORIGIN}/v1`

export type LxmoneVideoSpec = MediaVideoSpec

export const LXMONE_IMAGE_SPECS: Readonly<Record<string, MediaImageSpec>> = {
  'seedream-5.5': {
    id: 'seedream-5.5', name: 'Seedream 5.5 (lxmone.xyz)',
    description: '文生图与参考图编辑（最多 9 张参考图），支持 1K/2K 与多种常见画幅',
    maxRefImages: 9, allowsBase64Images: true,
  },
  'nano-banana-3': {
    id: 'nano-banana-3', name: 'Nano Banana 3 (lxmone.xyz)',
    description: '高分辨率文生图模型，支持多种常见画幅',
    maxRefImages: 0, allowsBase64Images: false,
  },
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

export function getLxmoneVideoSpec(modelId: string | null | undefined): LxmoneVideoSpec | undefined {
  const id = typeof modelId === "string" ? modelId.trim() : ""
  return id && Object.hasOwn(LXMONE_VIDEO_SPECS, id) ? LXMONE_VIDEO_SPECS[id] : undefined
}

export function isLxmoneVideoModel(modelId: string | null | undefined): boolean {
  return Boolean(getLxmoneVideoSpec(modelId))
}
