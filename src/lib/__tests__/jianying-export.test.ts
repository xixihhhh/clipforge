import { describe, it, expect, afterEach } from "vitest";
import { mkdtemp, readFile, rm } from "fs/promises";
import { tmpdir } from "os";
import { join } from "path";
import { NextRequest } from "next/server";
import {
  buildClipForgeJianyingDraft,
  JIANYING_TIMEBASE_US,
  secondsToMicros,
  writeClipForgeJianyingDraft,
} from "@/lib/jianying-export";
import { POST as exportJianyingRoute } from "@/app/api/project/[id]/export-jianying/route";

const tempDirs: string[] = [];

async function makeTempDir(prefix: string): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

afterEach(async () => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!;
    await rm(dir, { recursive: true, force: true });
  }
});

describe("buildClipForgeJianyingDraft", () => {
  it("builds standard Jianying draft JSON with microsecond timestamps, video, voiceover, ducked BGM, and captions", () => {
    const bundle = buildClipForgeJianyingDraft({
      draftId: "CF-DRAFT-001",
      draftName: "Summer Skincare Launch",
      fps: 30,
      width: 1080,
      height: 1920,
      nowMicros: 1_735_000_000_000_000,
      clips: [
        { name: "Hook", path: "/media/shot-1.mp4", durationSec: 3.5 },
        { name: "Demo", path: "/media/shot-2.mp4", durationSec: 4.5, sourceStartSec: 1.0 },
      ],
      voiceovers: [
        { name: "VO 1", path: "/media/vo-1.mp3", startSec: 0.5, durationSec: 2.5 },
        { name: "VO 2", path: "/media/vo-2.mp3", startSec: 4.0, durationSec: 3.0 },
      ],
      bgm: {
        name: "Upbeat Pop",
        path: "/media/bgm.mp3",
        volume: 0.4,
        ducking: { enabled: true, baseVolume: 0.4, duckedVolume: 0.1, fadeSec: 0.2 },
      },
      captions: [
        { text: "Stop skipping sunscreen!", startSec: 0.5, endSec: 3.0 },
        { text: "Zero white cast in 5 seconds.", startSec: 4.0, endSec: 7.0 },
      ],
    });

    expect(bundle.draftId).toBe("CF-DRAFT-001");
    expect(bundle.durationUs).toBe(8 * JIANYING_TIMEBASE_US);
    expect(bundle.summary).toEqual({
      videoSegments: 2,
      voiceoverSegments: 2,
      bgmSegments: 1,
      captionSegments: 2,
      bgmDuckingEnabled: true,
      bgmDuckingWindows: 2,
    });

    const content = bundle.draftContent;
    expect(content.duration).toBe(8_000_000);
    expect(content.canvas_config).toEqual({ width: 1080, height: 1920, ratio: "9:16" });
    expect(content.tracks.map((t) => `${t.type}:${t.name}`)).toEqual([
      "video:video",
      "audio:voiceover",
      "audio:bgm",
      "text:captions",
    ]);

    const videoTrack = content.tracks[0];
    expect(videoTrack.segments[0].target_timerange).toEqual({ start: 0, duration: 3_500_000 });
    expect(videoTrack.segments[1].target_timerange).toEqual({ start: 3_500_000, duration: 4_500_000 });
    expect(videoTrack.segments[1].source_timerange).toEqual({ start: 1_000_000, duration: 4_500_000 });

    const bgmTrack = content.tracks[2];
    const bgmSeg = bgmTrack.segments[0];
    expect(bgmSeg.ducking?.enabled).toBe(true);
    expect(bgmSeg.ducking?.base_volume).toBe(0.4);
    expect(bgmSeg.ducking?.ducked_volume).toBe(0.1);
    expect(bgmSeg.ducking?.windows).toHaveLength(2);
    expect(bgmSeg.common_keyframes).toHaveLength(1);
    expect(bgmSeg.common_keyframes[0].property_type).toBe("KFTypeVolume");
    expect(bgmSeg.common_keyframes[0].keyframe_list.length).toBe(8);

    const captionTrack = content.tracks[3];
    expect(captionTrack.segments).toHaveLength(2);
    expect(captionTrack.segments[0].target_timerange).toEqual({
      start: secondsToMicros(0.5),
      duration: secondsToMicros(2.5),
    });
    const parsedCaptionJson = JSON.parse(content.materials.texts[0].content);
    expect(parsedCaptionJson.text).toBe("Stop skipping sunscreen!");

    expect(bundle.draftMetaInfo.draft_id).toBe("CF-DRAFT-001");
    expect(bundle.draftMetaInfo.tm_duration).toBe(8_000_000);
    expect(bundle.draftMetaInfo.draft_materials).toHaveLength(3);
  });

  it("writes draft_content.json and draft_meta_info.json to disk", async () => {
    const outDir = await makeTempDir("clipforge-jy-");
    const written = await writeClipForgeJianyingDraft(outDir, {
      draftName: "Disk Export Test",
      clips: [{ path: "/media/a.mp4", durationSec: 4 }],
      captions: [{ text: "Hello CapCut", startSec: 0, endSec: 2 }],
    });

    const contentRaw = JSON.parse(await readFile(written.contentPath, "utf-8"));
    const metaRaw = JSON.parse(await readFile(written.metaPath, "utf-8"));
    expect(contentRaw.id).toBe(written.draft.draftId);
    expect(metaRaw.draft_id).toBe(written.draft.draftId);
    expect(metaRaw.draft_fold_path).toBe(outDir);
  });
});

describe("POST /api/project/[id]/export-jianying", () => {
  it("returns draft JSON and safely writes under project output root when outputDir is requested", async () => {
    const tempRoot = await makeTempDir("clipforge-data-");
    const prevDataDir = process.env.APP_DATA_DIR;
    process.env.APP_DATA_DIR = tempRoot;

    try {
      const req = new NextRequest("http://localhost/api/project/proj-jy-1/export-jianying", {
        method: "POST",
        headers: { "content-type": "application/json", "accept-language": "en-US" },
        body: JSON.stringify({
          draftName: "API Draft",
          platform: "tiktok",
          outputDir: "jianying-v1",
          clips: [{ path: "/tmp/c1.mp4", durationSec: 5 }],
          captions: [{ text: "Shop Now", startSec: 3, endSec: 5 }],
        }),
      });

      const res = await exportJianyingRoute(req, { params: Promise.resolve({ id: "proj-jy-1" }) });
      expect(res.status).toBe(200);
      const data = await res.json();
      expect(data.success).toBe(true);
      expect(data.written.outDir).toBe(join(tempRoot, "output", "proj-jy-1", "jianying-v1"));
      const writtenContent = JSON.parse(await readFile(data.written.contentPath, "utf-8"));
      expect(writtenContent.name).toBe("API Draft");
    } finally {
      if (prevDataDir === undefined) delete process.env.APP_DATA_DIR;
      else process.env.APP_DATA_DIR = prevDataDir;
    }
  });

  it("blocks path traversal in outputDir", async () => {
    const req = new NextRequest("http://localhost/api/project/proj-jy-1/export-jianying", {
      method: "POST",
      headers: { "content-type": "application/json", "accept-language": "en-US" },
      body: JSON.stringify({
        outputDir: "../../outside",
        clips: [{ path: "/tmp/c1.mp4", durationSec: 5 }],
      }),
    });

    const res = await exportJianyingRoute(req, { params: Promise.resolve({ id: "proj-jy-1" }) });
    expect(res.status).toBe(400);
    const data = await res.json();
    expect(data.error).toMatch(/project output root/i);
  });
});
