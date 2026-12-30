import { LXMONE_BASE_URL, LXMONE_IMAGE_SPECS, LXMONE_VIDEO_SPECS } from "../lxmone-models";
import { OpenAIMediaProvider } from "./openai-media-base";
import type { ProviderConfig } from "./types";

export {
  LXMONE_BASE_URL, LXMONE_ORIGIN, LXMONE_VIDEO_SPECS,
  getLxmoneVideoSpec, isLxmoneVideoModel, type LxmoneVideoSpec,
} from "../lxmone-models";

/** Optional BYOK adapter. The model catalog is also used by the client-side planner. */
export class LxmoneProvider extends OpenAIMediaProvider {
  constructor(config: ProviderConfig) {
    super(config, {
      name: "lxmone",
      displayName: "lxmone.xyz",
      baseUrl: LXMONE_BASE_URL,
      images: LXMONE_IMAGE_SPECS,
      videos: LXMONE_VIDEO_SPECS,
      imageSizes: {
        "1:1": "1024x1024", "16:9": "1920x1080", "9:16": "1080x1920",
        "4:3": "1440x1080", "3:4": "1080x1440", "21:9": "2560x1080",
      },
    });
  }
}
