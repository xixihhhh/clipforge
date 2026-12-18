// @vitest-environment node
import { mkdtemp, rm, writeFile } from "fs/promises";
import { tmpdir } from "os";
import { join } from "path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  detectAudioBeatsFromSamples,
  detectAudioBeatsWithFfmpeg,
  snapCutsToBeats,
  snapShotDurationsToBeats,
  synthesizeBeatGridFromBpm,
} from "@/lib/video-composer/beat-sync";

/** Synthesize a deterministic mono PCM pulse train (decayed 120Hz kick bursts at target timestamps). */
function makeSyntheticPulseWave(durationSec: number, sampleRate: number, beatTimesSec: number[]): Float32Array {
  const totalSamples = Math.round(durationSec * sampleRate);
  const samples = new Float32Array(totalSamples);
  const burstLen = Math.round(0.065 * sampleRate);

  for (const beatSec of beatTimesSec) {
    const startIdx = Math.round(beatSec * sampleRate);
    for (let i = 0; i < burstLen; i++) {
      const idx = startIdx + i;
      if (idx < 0 || idx >= totalSamples) continue;
      const t = i / sampleRate;
      const env = Math.exp(-t * 45);
      const val = Math.sin(2 * Math.PI * 110 * t) * 0.9 * env;
      samples[idx] = Math.max(-1, Math.min(1, samples[idx] + val));
    }
  }
  return samples;
}

/** Encode mono Float32 PCM samples into a valid RIFF/WAVE 16-bit PCM buffer. */
function encodeMonoWav16(samples: Float32Array, sampleRate: number): Buffer {
  const dataSize = samples.length * 2;
  const buf = Buffer.alloc(44 + dataSize);
  buf.write("RIFF", 0, "ascii");
  buf.writeUInt32LE(36 + dataSize, 4);
  buf.write("WAVE", 8, "ascii");
  buf.write("fmt ", 12, "ascii");
  buf.writeUInt32LE(16, 16); // PCM chunk size
  buf.writeUInt16LE(1, 20); // PCM format
  buf.writeUInt16LE(1, 22); // mono
  buf.writeUInt32LE(sampleRate, 24);
  buf.writeUInt32LE(sampleRate * 2, 28); // byte rate
  buf.writeUInt16LE(2, 32); // block align
  buf.writeUInt16LE(16, 34); // bits per sample
  buf.write("data", 36, "ascii");
  buf.writeUInt32LE(dataSize, 40);

  for (let i = 0; i < samples.length; i++) {
    const clamped = Math.max(-1, Math.min(1, samples[i]));
    buf.writeInt16LE(Math.round(clamped * 32767), 44 + i * 2);
  }
  return buf;
}

describe("detectAudioBeatsFromSamples", () => {
  it("detects periodic beats from a deterministic 120 BPM synthetic pulse wave", () => {
    const sampleRate = 22050;
    const expectedBeats = [0.5, 1.0, 1.5, 2.0, 2.5, 3.0, 3.5, 4.0];
    const pcm = makeSyntheticPulseWave(4.6, sampleRate, expectedBeats);

    const res = detectAudioBeatsFromSamples(pcm, { sampleRate });
    expect(res.beats.length).toBeGreaterThanOrEqual(expectedBeats.length - 1);
    expect(res.beats.length).toBeLessThanOrEqual(expectedBeats.length + 1);
    expect(res.estimatedBpm).not.toBeNull();
    expect(Math.abs((res.estimatedBpm ?? 0) - 120)).toBeLessThanOrEqual(6);

    for (const target of expectedBeats) {
      const closest = res.beats.reduce(
        (best, b) => (Math.abs(b.timeSec - target) < Math.abs(best.timeSec - target) ? b : best),
        res.beats[0],
      );
      expect(Math.abs(closest.timeSec - target)).toBeLessThanOrEqual(0.06);
      expect(closest.strength).toBeGreaterThan(0.5);
    }

    // Downbeats should be flagged on a 4-beat cadence
    expect(res.beats.some((b) => b.isDownbeat)).toBe(true);
  });

  it("returns zero beats on silence or empty arrays without throwing", () => {
    expect(detectAudioBeatsFromSamples(new Float32Array(0)).beats).toEqual([]);
    const silence = new Float32Array(22050 * 2);
    const res = detectAudioBeatsFromSamples(silence, { sampleRate: 22050 });
    expect(res.beats).toEqual([]);
    expect(res.estimatedBpm).toBeNull();
    expect(res.durationSec).toBe(2);
  });
});

describe("detectAudioBeatsWithFfmpeg", () => {
  let workDir: string;

  beforeEach(async () => {
    workDir = await mkdtemp(join(tmpdir(), "clipforge-beat-sync-"));
  });

  afterEach(async () => {
    await rm(workDir, { recursive: true, force: true });
  });

  it("decodes a real WAV file with bundled ffmpeg-static and detects all transient beats", async () => {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const ffmpegStatic = require("ffmpeg-static") as string | null;
    const ffmpegPath = process.env.FFMPEG_PATH || ffmpegStatic || "ffmpeg";

    const sampleRate = 22050;
    const beatTimes = [0.6, 1.2, 1.8, 2.4, 3.0, 3.6]; // 100 BPM
    const wavPath = join(workDir, "bgm-100bpm.wav");
    await writeFile(wavPath, encodeMonoWav16(makeSyntheticPulseWave(4.2, sampleRate, beatTimes), sampleRate));

    const detected = await detectAudioBeatsWithFfmpeg(wavPath, { ffmpegPath, sampleRate });
    expect(detected.durationSec).toBeGreaterThanOrEqual(4.0);
    expect(detected.beats.length).toBeGreaterThanOrEqual(beatTimes.length - 1);
    expect(detected.estimatedBpm).not.toBeNull();
    expect(Math.abs((detected.estimatedBpm ?? 0) - 100)).toBeLessThanOrEqual(6);

    for (const target of beatTimes) {
      const closest = detected.beats.reduce(
        (best, b) => (Math.abs(b.timeSec - target) < Math.abs(best.timeSec - target) ? b : best),
        detected.beats[0],
      );
      expect(Math.abs(closest.timeSec - target)).toBeLessThanOrEqual(0.06);
    }
  });
});

describe("snapCutsToBeats & snapShotDurationsToBeats", () => {
  it("snaps shot cuts and overlay entrances to the nearest strong beat within ±0.25s", () => {
    const beats = synthesizeBeatGridFromBpm(120, 12); // beats every 0.5s: 0.0, 0.5, 1.0, 1.5, ...
    const plan = snapCutsToBeats(
      [
        { id: "cut-1", timeSec: 2.12, kind: "cut" },
        { id: "ov-price", timeSec: 2.38, kind: "overlay" },
        { id: "cut-2", timeSec: 5.18, kind: "cut" },
        { id: "cut-3", timeSec: 7.86, kind: "cut" },
        { id: "cut-locked", timeSec: 9.22, kind: "cut", locked: true },
      ],
      beats,
      { toleranceSec: 0.25, minShotDurationSec: 0.8, totalDurationSec: 12 },
    );

    expect(plan.estimatedBpm).toBe(120);
    expect(plan.snappedCount).toBe(4);

    const byId = Object.fromEntries(plan.items.map((item) => [item.id, item]));
    expect(byId["cut-1"].snappedSec).toBe(2.0);
    expect(byId["ov-price"].snappedSec).toBe(2.5);
    expect(byId["cut-2"].snappedSec).toBe(5.0);
    expect(byId["cut-3"].snappedSec).toBe(8.0);
    expect(byId["cut-locked"].snapped).toBe(false);
    expect(byId["cut-locked"].snappedSec).toBe(9.22);
    expect(byId["cut-locked"].reason).toBe("locked");
  });

  it("enforces minimum shot duration and monotonic timestamps even under dense cuts", () => {
    const beats = [0.5, 1.0, 1.5, 2.0, 2.5, 3.0];
    const plan = snapCutsToBeats(
      [
        { id: "c1", timeSec: 1.05, kind: "cut" },
        { id: "c2", timeSec: 1.4, kind: "cut" }, // too close to c1 for minShotDurationSec=0.8
        { id: "c3", timeSec: 2.45, kind: "cut" },
      ],
      beats,
      { toleranceSec: 0.25, minShotDurationSec: 0.8, totalDurationSec: 4.0 },
    );

    const cuts = plan.items.map((i) => i.snappedSec);
    expect(cuts[0]).toBe(1.0);
    // c2 cannot snap to 1.5 (gap 0.5 < 0.8), so it must be clamped to >= 1.8
    expect(cuts[1]).toBeGreaterThanOrEqual(cuts[0] + 0.8 - 1e-6);
    expect(cuts[2]).toBeGreaterThanOrEqual(cuts[1] + 0.8 - 1e-6);
    // Strict monotonic ordering
    expect(cuts[0]).toBeLessThan(cuts[1]);
    expect(cuts[1]).toBeLessThan(cuts[2]);
  });

  it("leaves cuts untouched when no beat falls inside the tolerance window", () => {
    const beats = [1.0, 5.0];
    const plan = snapCutsToBeats([2.6, 3.8], beats, { toleranceSec: 0.2, minShotDurationSec: 0.5 });
    expect(plan.snappedCount).toBe(0);
    expect(plan.items.map((i) => i.snappedSec)).toEqual([2.6, 3.8]);
    expect(plan.items.every((i) => i.reason === "no_beat_in_window")).toBe(true);
  });

  it("snaps shot durations to beats while preserving total timeline duration", () => {
    const beats = synthesizeBeatGridFromBpm(120, 10);
    const res = snapShotDurationsToBeats([2.15, 2.95, 2.75, 2.15], beats, {
      toleranceSec: 0.25,
      minShotDurationSec: 0.8,
    });
    const origSum = res.originalDurations.reduce((a, b) => a + b, 0);
    const snappedSum = res.snappedDurations.reduce((a, b) => a + b, 0);
    expect(Math.abs(snappedSum - origSum)).toBeLessThan(0.002);
    expect(res.snappedCuts).toEqual([2.0, 5.0, 8.0]);
    expect(res.snappedDurations).toEqual([2.0, 3.0, 3.0, 2.0]);
  });
});
