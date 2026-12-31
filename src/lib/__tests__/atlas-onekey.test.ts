import { describe, it, expect } from "vitest";
import {
  ATLAS_BASE_URL,
  ATLAS_LLM_BASE_URL,
  ATLAS_ONEKEY_MODELS,
  fillAtlasModelDefaults,
} from "@/lib/atlas-onekey";

describe("fillAtlasModelDefaults", () => {
  it("两者都为空时填 Atlas 默认模型", () => {
    expect(fillAtlasModelDefaults({})).toEqual({
      image: ATLAS_ONEKEY_MODELS.image,
      video: ATLAS_ONEKEY_MODELS.video,
    });
  });

  it("用户已选则保留，不被覆盖", () => {
    expect(
      fillAtlasModelDefaults({ image: "my/custom-image", video: "my/custom-video" })
    ).toEqual({ image: "my/custom-image", video: "my/custom-video" });
  });

  it("只缺一个时只补缺的那个", () => {
    expect(fillAtlasModelDefaults({ image: "keep/this" })).toEqual({
      image: "keep/this",
      video: ATLAS_ONEKEY_MODELS.video,
    });
  });

  it("空白字符串视为未选，回退默认", () => {
    expect(fillAtlasModelDefaults({ image: "   ", video: "" })).toEqual({
      image: ATLAS_ONEKEY_MODELS.image,
      video: ATLAS_ONEKEY_MODELS.video,
    });
  });
});

describe("Atlas 一键接入预设常量", () => {
  it("baseUrl 与各档模型 id 均已配置，视频默认指向 2026-12 稳定推荐 Seedance 2.5", () => {
    expect(ATLAS_BASE_URL).toMatch(/^https:\/\/api\.atlascloud\.ai/);
    expect(ATLAS_ONEKEY_MODELS.video).toBe("bytedance/seedance-2.5/text-to-video");
    for (const id of Object.values(ATLAS_ONEKEY_MODELS)) {
      expect(id.length).toBeGreaterThan(0);
    }
  });

  // issue #24：两个网关同域不同路径，写错一个就是「模型不存在」的假报错
  it("素材网关走 /api/v1，聊天网关走 /v1，两者不可混用", () => {
    expect(ATLAS_BASE_URL).toBe("https://api.atlascloud.ai/api/v1");
    expect(ATLAS_LLM_BASE_URL).toBe("https://api.atlascloud.ai/v1");
    expect(ATLAS_LLM_BASE_URL).not.toContain("/api/v1");
  });
});
