// @vitest-environment node
import { NextRequest } from "next/server";
import { describe, expect, it } from "vitest";
import { POST as exportCutStudioPost } from "@/app/api/project/[id]/export-cutstudio/route";
import {
  buildCutStudioProjectBundle,
  CLIPFORGE_CUTSTUDIO_GENERATOR,
  CUTSTUDIO_PROJECT_SCHEMA,
} from "@/lib/cutstudio-export";
import { hasLeakedHostPath } from "@/lib/nle-export";
import { buildProvenanceBundle, PROVENANCE_SCHEMA } from "@/lib/provenance-audit";
import { TIMELINE_PATCH_SCHEMA, type TimelinePatch } from "@/lib/timeline-patch";
import type { VideoQcScorecard } from "@/lib/video-qc";

const SAMPLE_QC: VideoQcScorecard = {
  schemaVersion: "1.0",
  verdict: "WARN",
  score: 82,
  platform: "douyin",
  checkedAt: "2027-01-02T00:00:00.000Z",
  probe: {
    hasVideo: true,
    hasAudio: true,
    width: 1080,
    height: 1920,
    fps: 30,
    durationSec: 9,
  },
  signals: {
    black: [],
    freeze: [{ startSec: 7.8, endSec: 9, durationSec: 1.2, atEndOfFile: true }],
    silence: [],
    astats: {
      peakLevelDb: -1.2,
      rmsLevelDb: -16.4,
      maxLevel: 0.85,
      minLevel: -0.84,
      flatFactor: 0,
      peakCount: 2,
      dynamicRangeDb: 12,
    },
    loudnessLufs: -14.2,
    truePeakDbfs: -1.1,
    loudnessRangeLu: 5.5,
  },
  safeZones: [],
  issues: [
    {
      id: "tail-freeze-1",
      code: "tail_freeze",
      severity: "high",
      level: "fail",
      startSec: 7.8,
      endSec: 9.0,
      durationSec: 1.2,
      message: {
        zh: "成片尾段检测到 1.2s 静止冻结帧（来自 /Users/secret/raw/shot-2.mp4），建议裁切尾帧。",
        en: "Detected 1.2s frozen tail frames (from /Users/secret/raw/shot-2.mp4); trim trailing freeze.",
      },
    },
    {
      id: "sub-occ-1",
      code: "subtitle_occlusion",
      severity: "medium",
      level: "warn",
      startSec: 0,
      endSec: 4,
      message: {
        zh: "第 1 镜双语字幕接近底部按钮区，建议光学断行。",
        en: "Shot 1 captions sit close to bottom chrome; apply optical line wrapping.",
      },
    },
  ],
  remediations: [
    {
      id: "rem-1",
      action: "trim_tail_freeze",
      title: { zh: "裁切尾段冻结帧", en: "Trim tail freeze" },
      description: { zh: "无损裁掉尾部 1.2 秒静止帧", en: "Trim trailing 1.2s frozen frames" },
      autoFixable: true,
      estimatedCostUsd: 0,
      fixParams: { trimEndSec: 7.8 },
    },
  ],
  summary: {
    totalIssues: 2,
    criticalCount: 0,
    highCount: 1,
    mediumCount: 1,
    lowCount: 0,
    zh: "检测到 1 项尾帧冻结与 1 项字幕安全区提醒",
    en: "Detected 1 tail freeze and 1 subtitle safe-zone warning",
  },
};

describe("ClipForge → CutStudio project bundle exporter (cutstudio.project.v1)", () => {
  it("packs clips, video-qc findings, C2PA 2.1 provenance, and optional Timeline Patch with zero host paths leaked", () => {
    const provenance = buildProvenanceBundle({
      projectId: "proj-cut-1",
      projectName: "Hydra Mist Launch",
      compositionId: "comp-99",
      compositionSha256: "a".repeat(64),
      aigcBadgeBurnedIn: true,
      generatedAt: "2027-01-02T00:00:00.000Z",
      shots: [
        {
          shotId: 1,
          assetType: "ai_generated",
          provider: "fal",
          modelId: "fal-ai/ltx-2.5/text-to-video/pro",
          outputSha256: "b".repeat(64),
          syntheticVisual: true,
          syntheticVoiceover: true,
        },
        {
          shotId: 2,
          assetType: "user_upload",
          provider: "local-upload",
          outputSha256: "c".repeat(64),
          syntheticVisual: false,
          syntheticVoiceover: true,
        },
      ],
    });

    const patch: TimelinePatch = {
      schema: TIMELINE_PATCH_SCHEMA,
      patchId: "patch-dub-en",
      actor: "agent",
      createdAt: "2027-01-02T00:00:00.000Z",
      description: "Trim trailing freeze on shot 2 and attach English dub track",
      ops: [
        {
          op: "apply_qc_fix",
          fix: "trim_tail_freeze",
          clipId: "shot-2",
          trimSec: 1.0,
        },
        {
          op: "attach_dub_track",
          trackId: "dub-en-us",
          language: "en-US",
          name: "A2 · English Dub (en-US)",
          path: "/Users/alice/Private/dub/en_master.wav",
          startSec: 0,
          durationSec: 8,
        },
      ],
    };

    const exported = buildCutStudioProjectBundle({
      projectId: "proj-cut-1",
      projectName: "Hydra Mist Launch",
      titleZh: "玻尿酸喷雾首发样片",
      compositionId: "comp-99",
      fps: 30,
      aspectRatio: "9:16",
      exportedAt: "2027-01-02T00:00:00.000Z",
      clips: [
        {
          id: "shot-1",
          shotId: 1,
          name: "Hook Bottle Reveal",
          path: "/Users/alice/Private/uploads/shot-1.mp4",
          durationSec: 4,
          voiceover: "不用去专柜，三秒喷出细腻雾感。",
          sha256: "b".repeat(64),
        },
        {
          id: "shot-2",
          shotId: 2,
          name: "Hydration Close-Up",
          path: "C:\\Users\\alice\\Videos\\shot-2.mp4",
          durationSec: 5,
          voiceover: "全天锁水，敏感肌也能放心用。",
          sha256: "c".repeat(64),
        },
      ],
      shots: [
        {
          shotId: 1,
          type: "hook",
          visualPrompt: "Macro product bottle with fine mist backlit in daylight",
          voiceover: "不用去专柜，三秒喷出细腻雾感。",
          secondarySubtitle: "Skip the counter — ultra-fine hydration mist in 3 seconds.",
        },
        {
          shotId: 2,
          type: "cta",
          visualPrompt: "Clean studio close-up with gentle camera settle",
          voiceover: "全天锁水，敏感肌也能放心用。",
          secondarySubtitle: "All-day moisture, gentle even on sensitive skin.",
        },
      ],
      videoQc: SAMPLE_QC,
      provenance,
      timelinePatch: patch,
    });

    expect(exported.schema).toBe(CUTSTUDIO_PROJECT_SCHEMA);
    expect(exported.project.schema).toBe("cutstudio.project.v1");
    expect(exported.project.timeline.fps).toEqual({ num: 30, den: 1 });
    expect(exported.project.timeline.width).toBe(1080);
    expect(exported.project.timeline.height).toBe(1920);
    // Shot 2 was 5s (150f), trimmed by 1s (30f) via TimelinePatch → 4s + 4s = 240f
    expect(exported.project.timeline.totalFrames).toBe(240);
    expect(exported.project.timeline.v1).toHaveLength(2);
    expect(exported.project.timeline.v1[0].sourcePath).toBe(`media/${"b".repeat(64)}/shot-1.mp4`);
    expect(exported.project.timeline.v1[1].sourcePath).toBe(`media/${"c".repeat(64)}/shot-2.mp4`);
    expect(exported.project.timeline.v1[1].freezeTailFrames).toBe(36);
    expect(exported.project.timeline.v1[1].qcFlags).toContain("tail-freeze-frame");

    // Dub tracks include both primary ClipForge voiceover and patched English dub track
    expect(exported.project.timeline.dubTracks).toHaveLength(2);
    expect(exported.project.timeline.subtitles).toHaveLength(2);
    expect(exported.project.timeline.subtitles[0].secondaryText).toContain("ultra-fine hydration mist");

    // QC findings mapped into CutStudio schema
    expect(exported.project.timeline.qcFindings.map((f) => f.code)).toEqual(
      expect.arrayContaining(["tail-freeze-frame", "optical-linebreak-needed"]),
    );

    // C2PA 2.1 provenance mapped cleanly onto every clip + full bundle preserved in extensions
    expect(exported.project.timeline.provenance).toHaveLength(2);
    expect(exported.project.timeline.provenance[0]).toMatchObject({
      clipId: "shot-1",
      shotId: "S01",
      generator: CLIPFORGE_CUTSTUDIO_GENERATOR,
      aiGenerated: true,
      c2paSpecVersion: "2.1",
      sha256: "b".repeat(64),
    });
    expect(exported.project.timeline.provenance[1].aiGenerated).toBe(false);
    expect(exported.project.extensions.clipforge.provenanceSchema).toBe(PROVENANCE_SCHEMA);
    expect(exported.project.extensions.clipforge.videoQc?.verdict).toBe("WARN");
    expect(exported.project.extensions.clipforge.timelinePatchSchema).toBe(TIMELINE_PATCH_SCHEMA);
    expect(exported.project.extensions.clipforge.appliedPatches).toHaveLength(1);
    expect(exported.summary.portableVerified).toBe(true);

    // Strict zero host-path leakage assertion across the entire serialized JSON
    const json = JSON.stringify(exported.project, null, 2);
    expect(hasLeakedHostPath(json)).toBe(false);
    expect(json).not.toContain("/Users/alice");
    expect(json).not.toContain("/Users/secret");
    expect(json).not.toContain("C:\\\\Users");
  });

  it("handles POST /api/project/[id]/export-cutstudio inline stateless requests cleanly", async () => {
    const req = new NextRequest("http://localhost:4414/api/project/demo-cut-01/export-cutstudio", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        projectName: "CutStudio Handoff Demo",
        fps: 24,
        aspectRatio: "16:9",
        clips: [
          {
            id: "shot-1",
            shotId: 1,
            name: "Opening Slate",
            path: "/Users/private/local/opening.mp4",
            durationSec: 3,
            voiceover: "Hello CutStudio!",
          },
        ],
        videoQc: SAMPLE_QC,
      }),
    });

    const res = await exportCutStudioPost(req, { params: Promise.resolve({ id: "demo-cut-01" }) });
    expect(res.status).toBe(200);
    const data = (await res.json()) as {
      ok: boolean;
      schema: string;
      portableVerified: boolean;
      fileName: string;
      summary: { clipsCount: number; totalFrames: number; videoQcVerdict: string };
      project: { schema: string; timeline: { fps: { num: number; den: number } } };
    };
    expect(data.ok).toBe(true);
    expect(data.schema).toBe("cutstudio.project.v1");
    expect(data.portableVerified).toBe(true);
    expect(data.fileName).toMatch(/\.cutstudio\.project\.v1\.json$/);
    expect(data.summary.clipsCount).toBe(1);
    expect(data.summary.totalFrames).toBe(72);
    expect(data.summary.videoQcVerdict).toBe("WARN");
    expect(data.project.timeline.fps).toEqual({ num: 24, den: 1 });
    expect(hasLeakedHostPath(JSON.stringify(data.project))).toBe(false);
  });
});
