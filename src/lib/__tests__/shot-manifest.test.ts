import { describe, it, expect, afterEach } from "vitest";
import { mkdtemp, readFile, rm } from "fs/promises";
import { tmpdir } from "os";
import { join } from "path";
import type { Shot } from "@/lib/db/schema";
import {
  exportClipForgeShotManifest,
  importManifestToClipForgeShots,
  parseUnifiedShotManifest,
  SHOT_MANIFEST_SCHEMA_VERSION,
  ShotManifestError,
  writeClipForgeShotManifest,
  type UnifiedShotManifest,
} from "@/lib/shot-manifest";

const tempDirs: string[] = [];

afterEach(async () => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!;
    await rm(dir, { recursive: true, force: true });
  }
});

it("round trips one logical CutBridge dialogue across two global-time subtitle fragments", () => {
  const dialogue = { schema: "cutbridge.dialogues.v1", projectId: "lesson", revision: "r2",
    fps: { num: 30, den: 1, dropFrame: false }, durationUs: 4000000,
    cues: [{ dialogueId: "d1", text: "跨镜台词", semanticRevision: 1, startUs: 1600000, endUs: 2400000,
      segments: [
        { clipId: "a", assetId: "video", timelineUs: [1600000, 2000000], sourceUs: [11600000, 12000000] },
        { clipId: "b", assetId: "video", timelineUs: [2000000, 2400000], sourceUs: [30000000, 30400000] },
      ] }],
  };
  const clips = [10, 30].map((start, i) => ({
    id: i ? "b" : "a", title: "Clip", source_uri: "lesson.mp4", source_in_s: start, source_out_s: start + 2,
    timeline_in_s: 2 * i, timeline_out_s: 2 * i + 2, speed: 1,
    subtitles: [{ dialogue_id: "d1", fragment_index: i, text: "跨镜台词", start_s: i ? 2 : 1.6, end_s: i ? 2.4 : 2 }],
  }));
  const draft = importManifestToClipForgeShots({ schema_version: "1.0", source_tool: "cutbridge", fps: 30,
    aspect_ratio: "16:9", tracks: [{ id: "v1", kind: "video" }], shots: clips, dialogues: dialogue });
  expect(draft.voiceovers.map(cue => cue.dialogue_id)).toEqual(["d1", "d1"]);
  const shots: Shot[] = JSON.parse(JSON.stringify(draft.shots));
  const output = exportClipForgeShotManifest({ shots });
  expect(output.dialogues).toEqual(dialogue);
  expect(output.shots.map(s => s.subtitles)).toEqual(clips.map(s => s.subtitles));
  const retimed = exportClipForgeShotManifest({ shots: [{ ...shots[0], duration: 3 }, shots[1]] });
  expect(retimed.dialogues).toBeUndefined();
  expect(retimed.warnings?.join()).toContain("Rebuild dialogues.v1");
  expect(retimed.shots[1].subtitles[0]).toMatchObject({ dialogue_id: "d1", fragment_index: 1, start_s: 3, end_s: 3.4 });
  const revised = exportClipForgeShotManifest({ shots: [shots[0], { ...shots[1], voiceover: "修订" }] });
  expect(revised.dialogues).toBeUndefined();
  expect(revised.shots[1].subtitles[0]).toMatchObject({ dialogue_id: "d1", start_s: 2, end_s: 2.4, text: "修订" });
});

const SAMPLE_CLIPFORGE_SHOTS: Shot[] = [
  {
    shotId: 1,
    type: "hook",
    duration: 3,
    description: "Unboxing wow moment",
    camera: "push_in",
    visualSource: "ai_generate",
    transition: "direct_concat",
    voiceover: "You will not believe what fits in this pouch.",
    dubLanguage: "en",
    prompt: "Macro slow push-in on matte sage pouch opening on sunlit wooden desk",
  },
  {
    shotId: 2,
    type: "demo",
    duration: 4.5,
    description: "Waterproof splash test",
    camera: "static",
    visualSource: "product_image",
    transition: "ffmpeg_fade",
    voiceover: "Splash water directly on it — stays bone dry inside.",
    dubLanguage: "en",
    referenceCut: {
      start: 12.0,
      end: 16.5,
      locked: true,
      segment: { path: "/uploads/ref-water-test.mp4", offset: 12.0 },
    },
  },
  {
    shotId: 3,
    type: "cta",
    duration: 2.5,
    description: "CTA price card",
    camera: "static",
    visualSource: "product_image",
    transition: "ffmpeg_fade",
    voiceover: "Tap the link before the flash drop ends.",
    dubLanguage: "en",
  },
];

describe("shot-manifest v1.0 exporter & round-trip", () => {
  it("exports valid UnifiedShotManifest v1.0 and round-trips back to ClipForge shots", () => {
    const manifest = exportClipForgeShotManifest({
      shots: SAMPLE_CLIPFORGE_SHOTS,
      fps: 30,
      aspectRatio: "9:16",
      projectId: "proj-cf-01",
      title: "Travel Pouch Ad",
      sourceUriByShotId: { 1: "/output/shot-1.mp4", 3: "/output/shot-3.mp4" },
      scoreByShotId: { 1: 94, 2: 88, 3: 82 },
      voiceoverTrackUri: "/output/vo.mp3",
      bgmTrackUri: "/output/bgm.mp3",
    });

    expect(manifest.schema_version).toBe(SHOT_MANIFEST_SCHEMA_VERSION);
    expect(manifest.source_tool).toBe("clipforge");
    expect(manifest.fps).toBe(30);
    expect(manifest.aspect_ratio).toBe("9:16");
    expect(manifest.tracks.map((t) => t.kind)).toEqual(["video", "audio", "audio", "subtitle"]);
    expect(manifest.tracks.map((t) => t.role)).toEqual([undefined, "voiceover", "bgm", undefined]);
    expect(manifest.shots).toHaveLength(3);

    expect(manifest.shots[0]).toMatchObject({
      id: "shot-001",
      title: "Unboxing wow moment",
      source_uri: "/output/shot-1.mp4",
      source_in_s: 0,
      source_out_s: 3,
      timeline_in_s: 0,
      timeline_out_s: 3,
      speed: 1,
      hook: "You will not believe what fits in this pouch.",
      score: 94,
    });
    expect(manifest.shots[1]).toMatchObject({
      source_uri: "/uploads/ref-water-test.mp4",
      source_in_s: 12,
      source_out_s: 16.5,
      timeline_in_s: 3,
      timeline_out_s: 7.5,
    });

    const parsed = parseUnifiedShotManifest(JSON.stringify(manifest));
    expect(parsed).toEqual(manifest);

    const imported = importManifestToClipForgeShots(parsed);
    expect(imported.sourceTool).toBe("clipforge");
    expect(imported.totalDurationSec).toBe(10);
    expect(imported.shots).toHaveLength(3);
    expect(imported.shots[0].type).toBe("hook");
    expect(imported.shots[1].referenceCut?.start).toBe(12);
    expect(imported.shots[1].referenceCut?.end).toBe(16.5);
    expect(imported.shots[2].type).toBe("cta");
    expect(imported.voiceovers).toHaveLength(3);
  });

  it("writes shot-manifest.json to disk and re-parses cleanly", async () => {
    const dir = await mkdtemp(join(tmpdir(), "clipforge-manifest-"));
    tempDirs.push(dir);
    const outFile = join(dir, "shot-manifest.json");

    const exported = await writeClipForgeShotManifest(outFile, {
      shots: SAMPLE_CLIPFORGE_SHOTS,
    });
    const raw = await readFile(outFile, "utf-8");
    expect(parseUnifiedShotManifest(raw)).toEqual(exported);
  });
});

describe("cross-repo import from hotclip & dramake", () => {
  it("imports a hotclip highlight reel manifest into ClipForge shots and voiceovers", () => {
    const hotclipSample: UnifiedShotManifest = {
      schema_version: "1.0",
      source_tool: "hotclip",
      fps: 30,
      aspect_ratio: "9:16",
      tracks: [
        { id: "v1", kind: "video", name: "Highlight Clips" },
        { id: "a1", kind: "audio", name: "Source Audio", volume: 1 },
      ],
      shots: [
        {
          id: "hc-01",
          title: "Viral Hook — Crowd Reaction",
          source_uri: "file:///recordings/podcast-ep42.mp4",
          source_in_s: 142.5,
          source_out_s: 146.5,
          timeline_in_s: 0,
          timeline_out_s: 4,
          speed: 1,
          transition_in: null,
          transition_out: "cut",
          prompt: null,
          hook: "Wait until you hear what the founder admits at 2:22",
          score: 96.4,
          subtitles: [
            {
              start_s: 0,
              end_s: 4,
              text: "We almost shut down the company two weeks before launch.",
              speaker: "Founder",
              language: "en",
            },
          ],
        },
        {
          id: "hc-02",
          title: "Key Payoff Insight",
          source_uri: "file:///recordings/podcast-ep42.mp4",
          source_in_s: 151.0,
          source_out_s: 158.0,
          timeline_in_s: 4,
          timeline_out_s: 11,
          speed: 1,
          transition_in: "cut",
          transition_out: "fade",
          prompt: null,
          hook: null,
          score: 91.2,
          subtitles: [
            {
              start_s: 4,
              end_s: 7.5,
              text: "Then one 15-second demo video brought 40,000 orders overnight.",
              speaker: "Founder",
              language: "en",
            },
            {
              start_s: 7.5,
              end_s: 11,
              text: "That single hook paid for our entire year.",
              speaker: "Founder",
              language: "en",
            },
          ],
        },
      ],
    };

    const imported = importManifestToClipForgeShots(hotclipSample);
    expect(imported.sourceTool).toBe("hotclip");
    expect(imported.totalDurationSec).toBe(11);
    expect(imported.shots).toHaveLength(2);
    expect(imported.shots[0].type).toBe("hook");
    expect(imported.shots[0].visualSource).toBe("user_upload");
    expect(imported.shots[0].referenceCut).toEqual({
      start: 142.5,
      end: 146.5,
      locked: true,
      segment: { path: "file:///recordings/podcast-ep42.mp4", offset: 142.5 },
    });
    expect(imported.shots[0].textOverlay).toEqual({
      text: "Wait until you hear what the founder admits at 2:22",
      style: "title",
    });
    expect(imported.shots[1].duration).toBe(7);
    expect(imported.shots[1].transition).toBe("ffmpeg_fade");
    expect(imported.voiceovers).toHaveLength(3);
    expect(imported.voiceovers[0].speaker).toBe("Founder");
  });

  it("imports a dramake (ai-short-drama-skill) storyboard manifest into ClipForge AI shots", () => {
    const dramakeSample = {
      schema_version: "1.0",
      source_tool: "dramake",
      fps: 24,
      aspect_ratio: "9:16",
      tracks: [
        { id: "v1", kind: "video", name: "Drama Shots" },
        { id: "vo1", kind: "voiceover", name: "Dialogue" },
        { id: "bgm1", kind: "bgm", name: "Suspense Score", volume: 0.2 },
      ],
      shots: [
        {
          id: "ep01-s01",
          title: "Rooftop Confrontation Hook",
          source_uri: "",
          source_in_s: 0,
          source_out_s: 4,
          timeline_in_s: 0,
          timeline_out_s: 4,
          speed: 1,
          transition_in: null,
          transition_out: "ai_start_end",
          prompt: "Neon-lit rainy Shanghai rooftop, heroine turns around holding a golden keycard, 35mm anamorphic",
          hook: "三年后，她带着收购协议回来了",
          score: 93,
          subtitles: [
            { start_s: 0.2, end_s: 3.8, text: "这栋大楼，从今天起姓林。", speaker: "林晚", language: "zh" },
          ],
        },
        {
          id: "ep01-s02",
          title: "Villain Shocked Reaction",
          source_uri: "",
          source_in_s: 0,
          source_out_s: 3.5,
          timeline_in_s: 4,
          timeline_out_s: 7.5,
          speed: 1,
          transition_in: "ai_start_end",
          transition_out: null,
          prompt: "Close-up of CEO dropping champagne glass in slow motion, dramatic rim light",
          hook: null,
          score: 89,
          subtitles: [
            { start_s: 4.1, end_s: 7.4, text: "不可能，董事会怎么会通过？！", speaker: "顾总", language: "zh" },
          ],
        },
      ],
    };

    const imported = importManifestToClipForgeShots(dramakeSample);
    expect(imported.sourceTool).toBe("dramake");
    expect(imported.fps).toBe(24);
    expect(imported.totalDurationSec).toBe(7.5);
    expect(imported.shots).toHaveLength(2);
    expect(imported.shots[0].visualSource).toBe("ai_generate");
    expect(imported.shots[0].camera).toBe("cinematic");
    expect(imported.shots[0].transition).toBe("ai_start_end");
    expect(imported.shots[0].prompt).toContain("Shanghai rooftop");
    expect(imported.shots[1].type).toBe("demo");
    expect(imported.shots[1].dubLanguage).toBe("zh");
    expect(imported.voiceovers.map((v) => v.speaker)).toEqual(["林晚", "顾总"]);
    // Legacy track kinds ("voiceover", "bgm") normalize to canonical "audio" with role preserved
    expect(imported.tracks.map((t) => t.kind)).toEqual(["video", "audio", "audio"]);
    expect(imported.tracks.map((t) => t.role)).toEqual([undefined, "voiceover", "bgm"]);
  });

  it("normalizes legacy track_id/type/track_type fields and filters out audio/subtitle entries mixed into shots[]", () => {
    const legacyDramakeWithMixedTracks = {
      schema_version: "1.0",
      source_tool: "dramake",
      fps: 24,
      aspect_ratio: "9:16",
      tracks: [
        { track_id: "trk-v1", track_type: "video", name: "Main Visuals" },
        { track_id: "trk-a1", type: "audio", role: "dialogue", name: "Character VO" },
        { id: "trk-s1", track_type: "subtitle", name: "Captions" },
        { id: "trk-ov1", type: "overlay", name: "Price Card" },
      ],
      shots: [
        {
          id: "scene-01",
          track_id: "trk-v1",
          media_kind: "video",
          title: "Opening Hook",
          source_uri: "https://cdn.example.com/scene-01.mp4",
          source_in_s: 0,
          source_out_s: 3.5,
          timeline_in_s: 0,
          timeline_out_s: 3.5,
          speed: 1,
          transition_in: null,
          transition_out: "cut",
          prompt: "dramatic neon alley reveal",
          hook: "三年后她回来了",
          score: 95,
          subtitles: [{ start_s: 0, end_s: 3.5, text: "三年后她回来了", language: "zh" }],
        },
        {
          id: "audio-vo-01",
          track_id: "trk-a1",
          media_kind: "audio",
          title: "Dialogue Audio Stem",
          source_uri: "https://cdn.example.com/vo-01.wav",
          source_in_s: 0,
          source_out_s: 3.5,
          timeline_in_s: 0,
          timeline_out_s: 3.5,
          speed: 1,
          transition_in: null,
          transition_out: null,
          prompt: null,
          hook: null,
          score: null,
          subtitles: [],
        },
        {
          id: "sub-01",
          track_id: "trk-s1",
          title: "Subtitle Entry On Non-Video Track",
          source_uri: "",
          source_in_s: 0,
          source_out_s: 3.5,
          timeline_in_s: 0,
          timeline_out_s: 3.5,
          speed: 1,
          transition_in: null,
          transition_out: null,
          prompt: null,
          hook: null,
          score: null,
          subtitles: [],
        },
        {
          id: "ov-01",
          track_id: "trk-ov1",
          title: "Overlay Entry On Non-Video Track",
          source_uri: "",
          source_in_s: 1,
          source_out_s: 3,
          timeline_in_s: 1,
          timeline_out_s: 3,
          speed: 1,
          transition_in: null,
          transition_out: null,
          prompt: null,
          hook: null,
          score: null,
          subtitles: [],
        },
        {
          id: "scene-02",
          track_id: "trk-v1",
          title: "Payoff Shot",
          source_uri: "https://cdn.example.com/scene-02.mp4",
          source_in_s: 0,
          source_out_s: 4,
          timeline_in_s: 3.5,
          timeline_out_s: 7.5,
          speed: 1,
          transition_in: "cut",
          transition_out: null,
          prompt: "heroine drops contract on boardroom table",
          hook: null,
          score: 91,
          subtitles: [{ start_s: 3.5, end_s: 7.5, text: "从今天起，我说了算。", language: "zh" }],
        },
      ],
    };

    const parsed = parseUnifiedShotManifest(legacyDramakeWithMixedTracks);
    expect(parsed.tracks).toEqual([
      { id: "trk-v1", kind: "video", name: "Main Visuals" },
      { id: "trk-a1", kind: "audio", role: "dialogue", name: "Character VO" },
      { id: "trk-s1", kind: "subtitle", name: "Captions" },
      { id: "trk-ov1", kind: "overlay", name: "Price Card" },
    ]);
    // Audio, subtitle, and overlay entries must NOT be treated as video shots
    expect(parsed.shots.map((s) => s.id)).toEqual(["scene-01", "scene-02"]);

    const imported = importManifestToClipForgeShots(legacyDramakeWithMixedTracks);
    expect(imported.shots).toHaveLength(2);
    expect(imported.shots.map((s) => s.description)).toEqual(["Opening Hook", "Payoff Shot"]);
    expect(imported.warnings.filter((w) => w.includes("Filtered non-video"))).toHaveLength(3);
  });

  it("rejects manifests whose shots[] contain only audio/subtitle entries", () => {
    expect(() =>
      parseUnifiedShotManifest({
        schema_version: "1.0",
        source_tool: "dramake",
        fps: 24,
        aspect_ratio: "9:16",
        tracks: [{ track_id: "a1", track_type: "audio" }],
        shots: [
          {
            id: "only-audio",
            track_id: "a1",
            media_kind: "audio",
            title: "BGM",
            source_uri: "https://cdn.example.com/bgm.mp3",
            source_in_s: 0,
            source_out_s: 10,
            timeline_in_s: 0,
            timeline_out_s: 10,
            speed: 1,
            transition_in: null,
            transition_out: null,
            prompt: null,
            hook: null,
            score: null,
            subtitles: [],
          },
        ],
      }),
    ).toThrow(/at least one video shot/i);
  });

  it.each(["screenforge", "nodereel", "muxgate", "cutbridge", "revcut", "vendor.editor/v2", "dramake", "hotclip"])(
    "retains %s timing, opaque fields and warnings after JSON persistence", (source_tool) => {
      const source = { name: source_tool, revision: "prod-1" };
      const extensions = { dramake: { approved: ["E01"] } };
      const metadata = { [source_tool]: { crop: 0.8 } };
      const entry = { id: "E01", source_uri: "a.mp4", source_in_s: 0, source_out_s: 6,
        timeline_in_s: 0, timeline_out_s: 3, speed: 2, transition_out: "dissolve:0.5",
        metadata: { artist: "Alex" }, notes: [1, 2], extensions: { effects: ["glow"] } };
      const second = { id: "E02", media_kind: "image", source_uri: "b.png", source_in_s: 0, source_out_s: 5,
        timeline_in_s: 2.5, timeline_out_s: 7.5, transition_in: "dissolve:0.5",
        subtitles: [{ start_s: 3, end_s: 4, text: "two", language: "en" }] };
      const draft = importManifestToClipForgeShots({ schema_version: "1.0", source_tool, source,
        fps: 24, aspect_ratio: "16:9", extensions, metadata, audio_events: ["ambience"],
        warnings: ["producer warning"], tracks: [{ id: "v1", kind: "video" }], shots: [entry, second] });
      const persisted = JSON.parse(JSON.stringify(draft.shots));
      const output = exportClipForgeShotManifest({ shots: persisted });
      expect(output).toMatchObject({ source_tool, source, extensions, metadata, fps: 24, aspect_ratio: "16:9",
        audio_events: ["ambience"], shots: [entry, second] });
      expect(output.warnings).toEqual(expect.arrayContaining(["producer warning", expect.stringMatching(/speed/),
        expect.stringMatching(/dissolve/), expect.stringMatching(/audio_events/), expect.stringMatching(/notes/)]));
      const edited = exportClipForgeShotManifest({ shots: persisted.reverse() });
      expect(edited.shots[1]).toMatchObject({ id: "E01", speed: 2, timeline_in_s: 5 });
      expect(edited.shots[0].subtitles[0]).toMatchObject({ start_s: 0.5, end_s: 1.5 });
      expect(edited.warnings?.join()).toContain("order or duration");
    },
  );

  it("keeps sub-millisecond cue precision, source fields and unsupported track details", () => {
    const cue = { start_s: 0.000123, end_s: 0.995451, text: "cue", extensions: { cueStyle: "hidden" } };
    const source = { schema_version: "1.0", source_tool: "revcut", source: "revcut",
      fps: 30000 / 1001, aspect_ratio: "4:3",
      tracks: [{ id: "v1", kind: "video" }, { id: "z", kind: "camera", extensions: { zoom: 2 } }],
      shots: [{ id: "s1", source_uri: "/api/files/p/1.mp4", source_in_s: 0.123456, source_out_s: 1.123456,
        timeline_in_s: 0, timeline_out_s: 1, subtitles: [cue] }] };
    const draft = importManifestToClipForgeShots(source);
    const back = exportClipForgeShotManifest({ shots: draft.shots });
    expect(back.fps).toBe(source.fps);
    expect(back.shots[0]).toMatchObject(source.shots[0]!);
    expect(back.tracks[1]).toMatchObject({ id: "z", kind: "overlay", role: "camera", extensions: { zoom: 2 } });
    expect(back.warnings?.join()).toContain("camera");
    expect(back.warnings?.join()).toContain("Subtitle");
  });

  it("rejects malformed manifests with descriptive ShotManifestError", () => {
    expect(() => parseUnifiedShotManifest("{not-json")).toThrow(ShotManifestError);
    expect(() =>
      parseUnifiedShotManifest({
        schema_version: "2.0",
        source_tool: "hotclip",
        fps: 30,
        aspect_ratio: "9:16",
        tracks: [],
        shots: [],
      }),
    ).toThrow(/Unsupported schema_version/);
    expect(() =>
      parseUnifiedShotManifest({
        schema_version: "1.0",
        source_tool: "   ",
        fps: 30,
        aspect_ratio: "9:16",
        tracks: [],
        shots: [],
      }),
    ).toThrow(/Unsupported source_tool/);
    expect(() =>
      parseUnifiedShotManifest({
        schema_version: "1.0",
        source_tool: "hotclip",
        fps: 30,
        aspect_ratio: "9:16",
        tracks: [],
        shots: [
          {
            id: "bad-time",
            title: "Bad",
            source_uri: "",
            source_in_s: 5,
            source_out_s: 2,
            timeline_in_s: 0,
            timeline_out_s: 3,
            speed: 1,
            transition_in: null,
            transition_out: null,
            prompt: null,
            hook: null,
            score: null,
            subtitles: [],
          },
        ],
      }),
    ).toThrow(/invalid source range/i);
  });
});
