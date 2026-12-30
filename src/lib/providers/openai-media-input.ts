import { ProviderError } from "./base";
import type { ImageOptions, VideoOptions } from "./types";

/** Static, reviewed capabilities. A missing modality is an empty model table. */
export interface MediaImageSpec {
  id: string;
  name: string;
  description: string;
  maxRefImages: number;
  allowsBase64Images: boolean;
}

export interface MediaVideoSpec extends MediaImageSpec {
  minSeconds: number;
  maxSeconds: number;
  defaultSeconds: number;
  durationField: "duration" | "seconds";
  resolutions: readonly string[];
  aspectRatios: readonly string[];
  maxRefVideos: number;
  maxRefAudios: number;
  maxRefTotal: number;
  audioMode: "toggle" | "always" | "none";
  multiReferenceCapable: boolean;
}

export interface OpenAIMediaDefinition {
  readonly name: string;
  readonly displayName: string;
  readonly baseUrl: string;
  readonly images: Readonly<Record<string, MediaImageSpec>>;
  readonly videos: Readonly<Record<string, MediaVideoSpec>>;
  /** First entry is the default. Keys are aspect ratios, values are API sizes. */
  readonly imageSizes: Readonly<Record<string, string>>;
}

export function cleanHttps(value: unknown): value is string {
  if (typeof value !== "string" || value.length > 2048 || !value.startsWith("https://")) return false;
  try {
    const url = new URL(value);
    return url.protocol === "https:" && !url.username && !url.password;
  } catch {
    return false;
  }
}

function nearestRatio(width: number, height: number, allowed: readonly string[]) {
  const distance = (ratio: string) => {
    const [w, h] = ratio.split(":").map(Number);
    return Math.abs(Math.log(w / h) - Math.log(width / height));
  };
  return allowed.reduce((best, ratio) => distance(ratio) < distance(best) ? ratio : best);
}

function resolutionFor({ width, height }: VideoOptions, tiers: readonly string[]) {
  const rank = (tier: string) => tier.toUpperCase() === "4K" ? 2160 : parseInt(tier, 10);
  const sorted = [...tiers].sort((a, b) => rank(a) - rank(b));
  if (!width || !height) return sorted.find(tier => tier.toLowerCase() === "720p") ?? sorted[0];
  const short = Math.min(width, height);
  const desired = short <= 540 ? 480 : short <= 900 ? 720 : short <= 1440 ? 1080 : 2160;
  return sorted.findLast(tier => rank(tier) <= desired) ?? sorted[0];
}

function withPrimary(first?: string, others: string[] = []) {
  return first ? [first, ...others.filter(item => item !== first)] : others;
}

/** Compile exactly the same payload for a free preview and a paid request. No I/O here. */
export class MediaInputs {
  constructor(private readonly definition: OpenAIMediaDefinition) {}

  private invalid(message: string, code = "UNSUPPORTED_INPUT"): never {
    throw new ProviderError(message, code, this.definition.name, 400);
  }

  private model<T extends MediaImageSpec>(table: Readonly<Record<string, T>>, modelId: string): T {
    const id = typeof modelId === "string" ? modelId.trim() : "";
    if (!Object.hasOwn(table, id)) this.invalid(`${this.definition.displayName} 不支持该模型，请重新选择`, "UNSUPPORTED_MODEL");
    return table[id];
  }

  private validate(options: ImageOptions | VideoOptions, unsupported: string[]) {
    if (typeof options.prompt !== "string" || !options.prompt.trim()) this.invalid("提示词不能为空");
    if ([options.width, options.height].some(n => n != null && (!Number.isInteger(n) || n <= 0))) {
      this.invalid("宽度和高度必须是正整数");
    }
    if (options.seed != null) unsupported.push("seed");
    if (options.guidanceScale != null) unsupported.push("guidanceScale");
    if (options.extra && Object.keys(options.extra).length) unsupported.push("extra");
    if (unsupported.length) this.invalid(`${this.definition.displayName} 不支持以下参数，请先清空再试：${unsupported.join(", ")}`);
  }

  private images(spec: MediaImageSpec, refs: string[]) {
    if (refs.length > spec.maxRefImages) this.invalid(`${spec.id} 最多支持 ${spec.maxRefImages} 张图片，收到 ${refs.length} 张`);
    for (const ref of refs) {
      if (cleanHttps(ref)) continue;
      if (spec.allowsBase64Images && /^data:image\/(?:png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/i.test(ref)) continue;
      this.invalid(spec.allowsBase64Images
        ? `${spec.id} 仅支持 HTTPS 图片或 PNG、JPEG、WebP 的 Base64 数据`
        : `${spec.id} 仅支持公网 HTTPS 图片，不支持 Base64`);
    }
    return refs;
  }

  private prompt(text: string, negative?: string) {
    return negative?.trim() ? `${text}. Avoid: ${negative.trim()}` : text;
  }

  image(options: ImageOptions) {
    const spec = this.model(this.definition.images, options.modelId);
    if (!["text-to-image", "image-to-image"].includes(options.mode)) this.invalid("请选择支持的图片生成方式");
    const unsupported = [];
    if (options.count != null && options.count !== 1) unsupported.push("count（一次一张）");
    if (options.steps != null) unsupported.push("steps");
    this.validate(options, unsupported);
    const refs = withPrimary(options.referenceImageUrl, options.referenceImageUrls);
    if (spec.maxRefImages === 0 && (refs.length || options.mode === "image-to-image")) this.invalid(`${spec.id} 仅支持文生图`);
    if (options.mode === "image-to-image" && !refs.length) this.invalid("参考图编辑需要至少 1 张图片");
    const sizes = this.definition.imageSizes;
    const ratios = Object.keys(sizes);
    const { width, height } = options;
    const ratio = width && height ? nearestRatio(width, height, ratios) : ratios[0];
    return {
      model: spec.id, prompt: this.prompt(options.prompt, options.negativePrompt),
      size: sizes[ratio], n: 1, response_format: "url",
      ...(refs.length ? { images: this.images(spec, refs) } : {}),
    };
  }

  video(options: VideoOptions) {
    const spec = this.model(this.definition.videos, options.modelId);
    if (!["text-to-video", "image-to-video", "video-to-video"].includes(options.mode)) this.invalid("请选择支持的视频生成方式");
    if (options.audioEnabled != null && typeof options.audioEnabled !== "boolean") this.invalid("请检查生成音频设置");
    const unsupported = [];
    if (options.fps != null) unsupported.push("fps");
    if (options.motionStrength != null) unsupported.push("motionStrength");
    if (options.openaiSize) unsupported.push("openaiSize");
    this.validate(options, unsupported);

    const { firstFrameUrl: first, lastFrameUrl: last, width, height } = options;
    if (last && !first) this.invalid("尾帧需要同时提供首帧");
    if (first && options.referenceImageUrls?.length) this.invalid("首尾帧与参考图不能混用，请选择其中一种方式");
    const images = first ? (last ? [first, last] : [first]) : options.referenceImageUrls ?? [];
    const videos = withPrimary(options.referenceVideoUrl, options.referenceVideoUrls);
    const audios = options.referenceAudioUrls ?? [];
    const total = images.length + videos.length + audios.length;
    if (options.mode === "image-to-video" && !images.length) this.invalid("图生视频需要首帧或参考图");
    if (options.mode === "video-to-video" && !total) this.invalid("参考生视频需要至少一项参考素材");
    if (videos.length > spec.maxRefVideos) this.invalid(`${spec.id} 最多支持 ${spec.maxRefVideos} 段参考视频`);
    if (audios.length > spec.maxRefAudios) this.invalid(`${spec.id} 最多支持 ${spec.maxRefAudios} 段参考音频`);
    if (total > spec.maxRefTotal) this.invalid(`${spec.id} 参考素材总数上限为 ${spec.maxRefTotal}`);
    if (![...videos, ...audios].every(cleanHttps)) this.invalid("参考视频和音频仅支持公网 HTTPS 链接");

    const duration = options.duration ?? spec.defaultSeconds;
    if (!Number.isInteger(duration) || duration < spec.minSeconds || duration > spec.maxSeconds) {
      this.invalid(`${spec.id} 支持 ${spec.minSeconds}–${spec.maxSeconds} 秒整数时长`);
    }
    if (width && width === height && !spec.aspectRatios.includes("1:1")) this.invalid(`${spec.id} 不支持 1:1 画幅`);
    if (spec.audioMode === "always" && options.audioEnabled === false) this.invalid(`${spec.id} 不支持关闭音频`);
    if (spec.audioMode === "none" && options.audioEnabled) this.invalid(`${spec.id} 不支持生成音频`);
    const audio = spec.audioMode === "always" || (spec.audioMode === "toggle" && options.audioEnabled === true);
    let prompt = options.prompt;
    if (audio && options.audioPrompt && !prompt.includes(options.audioPrompt)) prompt += ". " + options.audioPrompt;
    else if (audio && options.voiceover && !options.audioPrompt) prompt += `. 旁白: "${options.voiceover}"`;

    return {
      model: spec.id, prompt: this.prompt(prompt, options.negativePrompt),
      ...(spec.durationField === "seconds" ? { seconds: duration } : { duration }),
      resolution: resolutionFor(options, spec.resolutions),
      ...(width && height ? { aspect_ratio: nearestRatio(width, height, spec.aspectRatios) } : {}),
      ...(images.length ? { reference_images: this.images(spec, images) } : {}),
      ...(videos.length ? { reference_videos: videos } : {}),
      ...(audios.length ? { reference_audios: audios } : {}),
      ...(spec.audioMode === "toggle" ? { generate_audio: audio } : {}),
    };
  }
}
