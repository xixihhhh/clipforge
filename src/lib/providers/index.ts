/**
 * AI Provider 工厂和注册中心
 * 统一管理所有已注册的 AI 平台 Provider
 */

import type { AIProvider, ProviderConfig, ProviderRegistration } from './types'
import { AtlasCloudProvider } from './atlas-cloud'
import { FalAIProvider } from './fal-ai'
import { VolcEngineProvider } from './volcengine'
import { ReplicateProvider } from './replicate'
import { AlibabaProvider } from './alibaba'
import { SiliconFlowProvider } from './siliconflow'
import { MuxGateProvider } from './muxgate'
import { OpenAIProvider } from './openai'
import { OpenRouterProvider } from './openrouter'
import { ImagineArtProvider } from './imagineart'
import { LxmoneProvider } from './lxmone'
import { LocalVideoProvider, inferLocalVideoBackend } from './local-video'

// ==================== Provider 注册表 ====================

/** 已注册的 Provider 列表 */
const providerRegistry: Map<string, ProviderRegistration> = new Map()

/**
 * 注册一个 Provider
 * @param registration Provider 注册信息
 */
function registerProvider(registration: ProviderRegistration): void {
  providerRegistry.set(registration.name, registration)
}

// 注册所有内置 Provider
registerProvider({
  name: 'atlas-cloud',
  displayName: 'Atlas Cloud',
  description: 'Atlas Cloud AI 平台，支持图片和视频生成',
  factory: (config) => new AtlasCloudProvider(config),
})

registerProvider({
  name: 'fal-ai',
  displayName: 'fal.ai',
  description: 'fal.ai 推理平台，支持 FLUX、Kling、Wan 等多种模型',
  factory: (config) => new FalAIProvider(config),
})

registerProvider({
  name: 'volcengine',
  displayName: '火山引擎',
  description: '字节跳动火山引擎，支持可灵（Kling）和豆包 Seedance 等模型',
  factory: (config) => new VolcEngineProvider(config),
})

registerProvider({
  name: 'alibaba',
  displayName: '阿里百炼',
  description: '阿里云百炼大模型平台，支持万相（Wan）视频生成和通义千问图片生成',
  factory: (config) => new AlibabaProvider(config),
})

registerProvider({
  name: 'siliconflow',
  displayName: '硅基流动',
  description: '硅基流动推理平台，支持 FLUX、SD3.5、万相等多种开源模型',
  factory: (config) => new SiliconFlowProvider(config),
})

registerProvider({
  name: 'replicate',
  displayName: 'Replicate',
  description: 'Replicate 模型聚合平台，支持 FLUX、Imagen、Kling、Seedance、Veo 等海量模型',
  factory: (config) => new ReplicateProvider(config),
})

registerProvider({
  name: 'openai',
  displayName: 'OpenAI',
  description: 'OpenAI 与兼容服务，支持图片编辑及异步视频生成',
  factory: (config) => new OpenAIProvider(config),
})

registerProvider({
  name: 'openrouter',
  displayName: 'OpenRouter',
  description: 'OpenRouter 图片生成、编辑和异步视频生成',
  factory: (config) => new OpenRouterProvider(config),
})

registerProvider({
  name: 'muxgate',
  displayName: 'MuxGate',
  description: 'MuxGate 异步视频，支持原生任务和 OpenAI 兼容视频接口',
  factory: (config) => new MuxGateProvider(config),
})

registerProvider({
  name: 'imagineart',
  displayName: 'ImagineArt',
  description: 'ImagineArt 平台，支持 ImagineArt 2.0 生图/编辑与 Seedance 2.5 视频生成',
  factory: (config) => new ImagineArtProvider(config),
})

registerProvider({
  name: 'lxmone',
  displayName: 'lxmone.xyz',
  description: 'lxmone.xyz 图像与视频 API，支持 Seedream 5.5、Nano Banana 3 与 Seedance 2.6 / Wan 3.0 / Kling 4.5 / MiniMax H3',
  factory: (config) => new LxmoneProvider(config),
})

registerProvider({
  name: 'local-video',
  displayName: 'Local Video (ComfyUI / LTX-2.5)',
  description: '零 API 费用本地视频生成服务，支持 ComfyUI 工作流与 OpenAI 兼容本地视频接口（LTX-2.5 / FreeVideo）',
  factory: (config) =>
    new LocalVideoProvider({
      ...config,
      backend: inferLocalVideoBackend(config.baseUrl, config.extra),
      ...(typeof config.extra?.allowLan === 'boolean' ? { allowLan: config.extra.allowLan } : {}),
      ...(typeof config.extra?.allowRemoteHost === 'boolean'
        ? { allowRemoteHost: config.extra.allowRemoteHost }
        : {}),
    }),
})

// ==================== 工厂函数 ====================

/**
 * 创建 Provider 实例
 * @param config Provider 配置，必须包含 name 字段
 * @returns AI Provider 实例
 * @throws 如果指定的 Provider 不存在
 *
 * @example
 * ```ts
 * const provider = createProvider({
 *   name: 'fal-ai',
 *   apiKey: 'your-api-key',
 *   baseUrl: 'https://queue.fal.run',
 * })
 *
 * const result = await provider.generateImage({
 *   modelId: 'fal-ai/flux/dev',
 *   mode: 'text-to-image',
 *   prompt: '一个可爱的猫咪',
 * })
 * ```
 */
export function createProvider(config: ProviderConfig): AIProvider {
  const registration = providerRegistry.get(config.name)

  if (!registration) {
    const available = Array.from(providerRegistry.keys()).join(', ')
    throw new Error(
      `未找到名为 "${config.name}" 的 Provider。可用的 Provider: ${available}`
    )
  }

  return registration.factory(config)
}

/**
 * 获取所有已注册的 Provider 信息
 * @returns Provider 注册信息列表
 */
export function getAvailableProviders(): Array<{
  name: string
  displayName: string
  description: string
}> {
  return Array.from(providerRegistry.values()).map((reg) => ({
    name: reg.name,
    displayName: reg.displayName,
    description: reg.description,
  }))
}

/**
 * 动态注册自定义 Provider
 * @param registration Provider 注册信息
 */
export function registerCustomProvider(registration: ProviderRegistration): void {
  registerProvider(registration)
}

// ==================== 导出类型和类 ====================

export type {
  AIProvider,
  ProviderConfig,
  ProviderRegistration,
  ImageOptions,
  ImageResult,
  VideoOptions,
  VideoResult,
  TaskStatus,
  TaskStatusEnum,
  Model,
  MediaType,
  GenerationMode,
} from './types'

export { BaseProvider, ProviderError } from './base'
export { AtlasCloudProvider } from './atlas-cloud'
export { FalAIProvider } from './fal-ai'
export { VolcEngineProvider } from './volcengine'
export { AlibabaProvider } from './alibaba'
export { SiliconFlowProvider } from './siliconflow'
export { OpenAIProvider } from './openai'
export { OpenRouterProvider } from './openrouter'
export { ImagineArtProvider } from './imagineart'
export { LxmoneProvider } from './lxmone'
export {
  LocalVideoProvider,
  assertLocalVideoHostAllowed,
  classifyLocalVideoHost,
  inferLocalVideoBackend,
  injectComfyWorkflow,
  DEFAULT_COMFY_VIDEO_WORKFLOW,
  BUILTIN_COMFY_WORKFLOWS,
  listBuiltinComfyWorkflows,
  loadBuiltinComfyWorkflow,
} from './local-video'
export type {
  LocalVideoBackend,
  LocalVideoConfig,
  LocalHostClass,
  BuiltinComfyWorkflowId,
  BuiltinComfyWorkflowMeta,
  ComfyWorkflowGraph,
  ComfyWorkflowMapping,
  ComfyWorkflowNode,
  ComfyOutputRef,
} from './local-video'

export {
  LIPSYNC_MODELS,
  LIPSYNC_PROVIDERS,
  isLocalLipSyncProvider,
  listLipSyncModels,
  resolveLipSyncModel,
  estimateLipSyncCostUsd,
  checkLipSyncSpendCap,
  buildLipSyncPlan,
  submitLipSyncTask,
  getLipSyncTaskStatus,
  waitForLipSyncTask,
  generateLipSyncVideo,
} from './lipsync'
export type {
  LipSyncMode,
  LipSyncProvider,
  LipSyncResolution,
  LipSyncModelSpec,
  LipSyncCostEstimate,
  LipSyncSpendCapCheck,
  LipSyncRequest,
  LipSyncRuntimeConfig,
  LipSyncPlan,
  LipSyncTaskHandle,
  LipSyncTaskStatus,
} from './lipsync'

export {
  FOLEY_MODELS,
  inferProductFoleyCategory,
  buildProductFoleyPrompt,
  listFoleyModels,
  resolveFoleyModel,
  estimateFoleyCostUsd,
  checkFoleySpendCap,
  buildComfyFoleyWorkflow,
  submitFoleyTask,
  getFoleyTaskStatus,
  waitForFoleyTask,
  generateFoleySfx,
} from './foley-sfx'
export type {
  FoleyProvider,
  FoleyEngine,
  ProductFoleyCategory,
  FoleyIntensity,
  FoleyModelSpec,
  ProductFoleyPromptInput,
  ProductFoleyPromptResult,
  FoleyCostEstimate,
  FoleySpendCapCheck,
  FoleySfxRequest,
  FoleyRuntimeConfig,
  FoleyTaskHandle,
  FoleyTaskStatus,
} from './foley-sfx'
