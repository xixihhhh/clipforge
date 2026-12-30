// @vitest-environment node
import { execFile } from "node:child_process";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { ffmpegBin } from "@/lib/ffmpeg-path";
import {
  applyVideoQcFix,
  evaluateSafeZoneConflicts,
  evaluateVideoQc,
  parseAstatsOverall,
  parseBlackDetect,
  parseEbur128,
  parseFreezeDetect,
  parseSilenceDetect,
  runVideoQc,
  type VideoQcProbe,
  type VideoQcSignals,
} from "@/lib/video-qc";

const execFileAsync = promisify(execFile);

async function genClip(args: string[]): Promise<void> {
  await execFileAsync(ffmpegBin(), ["-nostdin", "-v", "error", "-y", ...args], {
    timeout: 60_000,
    maxBuffer: 16 * 1024 * 1024,
  });
}

describe("video-qc pure parsers and safe-zone rules", () => {
  it("parses blackdetect, open EOF freezedetect, silencedetect, astats and ebur128", () => {
    const stderr = [
      "[blackdetect @ 0x1] black_start:1.000 black_end:2.250 black_duration:1.250",
      "[freezedetect @ 0x2] lavfi.freezedetect.freeze_start: 4.500",
      "[silencedetect @ 0x3] silence_start: 0.500",
      "[silencedetect @ 0x3] silence_end: 3.100 | silence_duration: 2.600",
      "    I:          -14.2 LUFS",
      "    LRA:         3.5 LU",
      "  True peak:",
      "    Peak:       -1.6 dBFS",
      "[Parsed_astats_2 @ 0x4] Overall",
      "[Parsed_astats_2 @ 0x4] Peak level dB: -1.800000",
      "[Parsed_astats_2 @ 0x4] RMS level dB: -15.400000",
      "[Parsed_astats_2 @ 0x4] Max level: 0.812000",
      "[Parsed_astats_2 @ 0x4] Min level: -0.811000",
      "[Parsed_astats_2 @ 0x4] Flat factor: 0.000000",
      "[Parsed_astats_2 @ 0x4] Peak count: 12.000000",
      "[Parsed_astats_2 @ 0x4] Dynamic range: 48.000000",
    ].join("\n");

    const black = parseBlackDetect(stderr, 7.0);
    expect(black).toHaveLength(1);
    expect(black[0]).toMatchObject({ startSec: 1, endSec: 2.25, durationSec: 1.25 });

    const freeze = parseFreezeDetect(stderr, 7.0);
    expect(freeze).toHaveLength(1);
    expect(freeze[0]).toMatchObject({ startSec: 4.5, endSec: 7, durationSec: 2.5, atEndOfFile: true });

    const silence = parseSilenceDetect(stderr, 7.0);
    expect(silence).toHaveLength(1);
    expect(silence[0]).toMatchObject({ startSec: 0.5, endSec: 3.1, durationSec: 2.6 });

    const astats = parseAstatsOverall(stderr);
    expect(astats.peakLevelDb).toBeCloseTo(-1.8, 2);
    expect(astats.rmsLevelDb).toBeCloseTo(-15.4, 2);
    expect(astats.flatFactor).toBe(0);

    const ebu = parseEbur128(stderr);
    expect(ebu.loudnessLufs).toBe(-14.2);
    expect(ebu.truePeakDbfs).toBe(-1.6);
    expect(ebu.loudnessRangeLu).toBe(3.5);
  });

  it("detects Douyin / Xiaohongshu / Shorts / Reels subtitle & overlay safe-zone collisions", () => {
    const probe = { hasVideo: true, width: 1080, height: 1920 };
    const result = evaluateSafeZoneConflicts(probe, {
      platform: "douyin",
      checkPlatforms: ["douyin", "xiaohongshu", "shorts", "reels"],
      captionBottomMarginRatio: 0.12, // collides with Douyin 26%, Reels 23%, Shorts 22%, Xiaohongshu 20%
      subtitleStyle: { position: "bottom", fontSize: 64 },
      captionCues: [
        {
          startSec: 0,
          endSec: 2.5,
          text: "这是一句非常非常长的字幕文案测试用来触发右侧互动按钮安全区碰撞告警",
        },
      ],
      overlays: [{ id: "promo-badge", x: 960, y: 1700, width: 120, height: 180, startSec: 1, endSec: 4 }],
    });

    expect(result.safeZones).toHaveLength(4);
    expect(result.safeZones.map((s) => s.platform)).toEqual(["douyin", "xiaohongshu", "shorts", "reels"]);
    expect(result.issues.some((i) => i.code === "subtitle_occlusion" && i.platform === "douyin")).toBe(true);
    expect(result.issues.some((i) => i.code === "subtitle_occlusion" && i.platform === "xiaohongshu")).toBe(true);
    expect(result.issues.some((i) => i.code === "safe_zone_conflict" && i.platform === "douyin")).toBe(true);
    expect(result.remediations.some((r) => r.action === "raise_subtitle_safe_zone")).toBe(true);
  });

  it("returns clean PASS for safe subtitle clearance and valid audio/video signals", () => {
    const probe: VideoQcProbe = {
      hasVideo: true,
      hasAudio: true,
      width: 1080,
      height: 1920,
      fps: 30,
      durationSec: 10,
      videoCodec: "h264",
      audioCodec: "aac",
    };
    const signals: VideoQcSignals = {
      black: [],
      freeze: [],
      silence: [],
      astats: {
        peakLevelDb: -2.1,
        rmsLevelDb: -15.0,
        maxLevel: 0.78,
        minLevel: -0.78,
        flatFactor: 0,
        peakCount: 4,
        dynamicRangeDb: 40,
      },
      loudnessLufs: -14.1,
      truePeakDbfs: -1.8,
      loudnessRangeLu: 4.2,
    };

    const card = evaluateVideoQc(probe, signals, {
      platform: "douyin",
      captionBottomMarginRatio: 0.28,
      subtitleStyle: { position: "bottom", fontSize: 48 },
      captionCues: [{ startSec: 0, endSec: 3, text: "三秒搞定好气色" }],
    });

    expect(card.verdict).toBe("PASS");
    expect(card.score).toBe(100);
    expect(card.issues).toHaveLength(0);
  });
});

describe("video-qc real FFmpeg deterministic integration", () => {
  let dir = "";
  let normalVideo = "";
  let blackVideo = "";
  let tailFreezeVideo = "";
  let silenceVideo = "";
  let clippedVideo = "";
  let noAudioVideo = "";

  beforeAll(async () => {
    dir = await mkdtemp(join(tmpdir(), "clipforge-video-qc-"));
    normalVideo = join(dir, "normal.mp4");
    blackVideo = join(dir, "black.mp4");
    tailFreezeVideo = join(dir, "tail-freeze.mp4");
    silenceVideo = join(dir, "silence.mp4");
    clippedVideo = join(dir, "clipped.mp4");
    noAudioVideo = join(dir, "no-audio.mp4");

    // 1. Clean 4s moving 720x1280 30fps video with ~-14.8 LUFS tone (sine defaults to -18 dBFS)
    await genClip([
      "-f", "lavfi", "-i", "testsrc2=duration=4:size=720x1280:rate=30",
      "-f", "lavfi", "-i", "sine=frequency=440:duration=4",
      "-af", "volume=7dB",
      "-c:v", "libx264", "-preset", "ultrafast", "-pix_fmt", "yuv420p",
      "-c:a", "aac", "-b:a", "128k", "-ar", "48000",
      normalVideo,
    ]);

    // 2. Intentional 1.4s black section in the middle (1.5s -> 2.9s)
    await genClip([
      "-f", "lavfi", "-i", "testsrc2=duration=1.5:size=720x1280:rate=30",
      "-f", "lavfi", "-i", "color=c=black:s=720x1280:r=30:d=1.4",
      "-f", "lavfi", "-i", "testsrc2=duration=1.5:size=720x1280:rate=30",
      "-f", "lavfi", "-i", "sine=frequency=440:duration=4.4",
      "-filter_complex", "[0:v][1:v][2:v]concat=n=3:v=1:a=0[v]",
      "-map", "[v]", "-map", "3:a",
      "-af", "volume=7dB",
      "-c:v", "libx264", "-preset", "ultrafast", "-pix_fmt", "yuv420p",
      "-c:a", "aac", "-b:a", "128k", "-ar", "48000",
      blackVideo,
    ]);

    // 3. Intentional AI tail freeze: 2s moving + 2.2s cloned static last frame
    await genClip([
      "-f", "lavfi", "-i", "testsrc2=duration=2:size=720x1280:rate=30",
      "-f", "lavfi", "-i", "sine=frequency=440:duration=4.2",
      "-vf", "tpad=stop_mode=clone:stop_duration=2.2",
      "-af", "volume=7dB",
      "-c:v", "libx264", "-preset", "ultrafast", "-pix_fmt", "yuv420p",
      "-c:a", "aac", "-b:a", "128k", "-ar", "48000",
      tailFreezeVideo,
    ]);

    // 4. Intentional 3.0s dead silence in the middle
    await genClip([
      "-f", "lavfi", "-i", "testsrc2=duration=5:size=720x1280:rate=30",
      "-f", "lavfi", "-i", "sine=frequency=440:duration=1",
      "-f", "lavfi", "-i", "anullsrc=r=48000:cl=stereo:d=3",
      "-f", "lavfi", "-i", "sine=frequency=440:duration=1",
      "-filter_complex", "[1:a]aformat=sample_rates=48000:channel_layouts=stereo,volume=7dB[a0];[2:a]aformat=sample_rates=48000:channel_layouts=stereo[a1];[3:a]aformat=sample_rates=48000:channel_layouts=stereo,volume=7dB[a2];[a0][a1][a2]concat=n=3:v=0:a=1[a]",
      "-map", "0:v", "-map", "[a]",
      "-c:v", "libx264", "-preset", "ultrafast", "-pix_fmt", "yuv420p",
      "-c:a", "aac", "-b:a", "128k", "-ar", "48000",
      silenceVideo,
    ]);

    // 5. Hot clipping audio (+24 dB overloaded sine)
    await genClip([
      "-f", "lavfi", "-i", "testsrc2=duration=3:size=720x1280:rate=30",
      "-f", "lavfi", "-i", "sine=frequency=440:duration=3",
      "-af", "volume=24dB",
      "-c:v", "libx264", "-preset", "ultrafast", "-pix_fmt", "yuv420p",
      "-c:a", "aac", "-b:a", "128k", "-ar", "48000",
      clippedVideo,
    ]);

    // 6. Video with missing audio stream
    await genClip([
      "-f", "lavfi", "-i", "testsrc2=duration=2:size=720x1280:rate=30",
      "-an",
      "-c:v", "libx264", "-preset", "ultrafast", "-pix_fmt", "yuv420p",
      noAudioVideo,
    ]);
  }, 60_000);

  afterAll(async () => {
    if (dir) await rm(dir, { recursive: true, force: true });
  });

  it("returns PASS (score 100) for a clean moving video with proper loudness", async () => {
    const card = await runVideoQc(normalVideo, {
      platform: "douyin",
      expectedWidth: 720,
      expectedHeight: 1280,
      captionBottomMarginRatio: 0.28,
    });
    expect(card.verdict).toBe("PASS");
    expect(card.score).toBe(100);
    expect(card.issues).toHaveLength(0);
    expect(card.probe.width).toBe(720);
    expect(card.probe.height).toBe(1280);
    expect(card.probe.fps).toBeCloseTo(30, 0);
  }, 30_000);

  it("catches intentional black frames with accurate start/end timestamps", async () => {
    const card = await runVideoQc(blackVideo, { platform: "douyin" });
    expect(card.verdict).toBe("FAIL");
    const blackIssue = card.issues.find((i) => i.code === "black_frame");
    expect(blackIssue).toBeDefined();
    expect(blackIssue?.startSec).toBeGreaterThanOrEqual(1.3);
    expect(blackIssue?.startSec).toBeLessThanOrEqual(1.7);
    expect(blackIssue?.durationSec).toBeGreaterThanOrEqual(1.1);
  }, 30_000);

  it("catches AI tail freeze frames and deterministically fixes them to PASS via applyVideoQcFix", async () => {
    const card = await runVideoQc(tailFreezeVideo, { platform: "douyin" });
    expect(card.verdict).toBe("FAIL");
    const freezeIssue = card.issues.find((i) => i.code === "tail_freeze");
    expect(freezeIssue).toBeDefined();
    expect(freezeIssue?.startSec).toBeGreaterThanOrEqual(1.8);
    expect(freezeIssue?.startSec).toBeLessThanOrEqual(2.2);

    const trimRem = card.remediations.find((r) => r.action === "trim_tail_freeze");
    expect(trimRem?.autoFixable).toBe(true);
    const trimEndSec = Number(trimRem?.fixParams?.trimEndSec);
    expect(trimEndSec).toBeGreaterThanOrEqual(1.8);

    const fixedPath = join(dir, "tail-freeze-fixed.mp4");
    const fixed = await applyVideoQcFix({
      videoPath: tailFreezeVideo,
      outputPath: fixedPath,
      action: "trim_tail_freeze",
      trimEndSec,
      qcOptions: { platform: "douyin" },
    });
    expect(fixed.scorecard.verdict).toBe("PASS");
    expect(fixed.scorecard.issues.filter((i) => i.code === "tail_freeze")).toHaveLength(0);
    expect(fixed.scorecard.probe.durationSec).toBeLessThan(2.5);
  }, 30_000);

  it("catches dead silence segments", async () => {
    const card = await runVideoQc(silenceVideo, { platform: "douyin" });
    const silenceIssue = card.issues.find((i) => i.code === "dead_silence");
    expect(silenceIssue).toBeDefined();
    expect(silenceIssue?.startSec).toBeGreaterThanOrEqual(0.8);
    expect(silenceIssue?.durationSec).toBeGreaterThanOrEqual(2.5);
  }, 30_000);

  it("catches hot clipping audio and fixes it via normalize_loudness", async () => {
    const card = await runVideoQc(clippedVideo, { platform: "douyin" });
    expect(card.verdict).toBe("FAIL");
    expect(card.issues.some((i) => i.code === "audio_clipping")).toBe(true);
    expect(card.remediations.some((r) => r.action === "normalize_loudness")).toBe(true);

    const normalizedPath = join(dir, "clipped-normalized.mp4");
    const fixed = await applyVideoQcFix({
      videoPath: clippedVideo,
      outputPath: normalizedPath,
      action: "normalize_loudness",
      qcOptions: { platform: "douyin" },
    });
    expect(fixed.scorecard.issues.some((i) => i.code === "audio_clipping")).toBe(false);
    expect(fixed.scorecard.verdict).toBe("PASS");
  }, 30_000);

  it("fails immediately when audio stream is missing", async () => {
    const card = await runVideoQc(noAudioVideo, { platform: "douyin" });
    expect(card.verdict).toBe("FAIL");
    expect(card.issues.some((i) => i.code === "missing_audio_stream")).toBe(true);
  }, 30_000);
});
