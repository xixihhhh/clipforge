/**
 * Zero-cost BGM Beat-Synced Auto-Cutting.
 *
 * Pure Node/FFmpeg audio energy & onset-flux detector (zero AI API cost, zero native DSP deps)
 * paired with a deterministic cut & overlay snapper that aligns shot transitions and kinetic
 * overlay entrances to the nearest strong musical beat while enforcing minimum shot duration
 * and strict monotonic timestamps.
 */
import { execFile } from "child_process";
import { promisify } from "util";
import { ffmpegBin } from "@/lib/ffmpeg-path";

const execFileAsync = promisify(execFile);

export interface DetectedBeat {
  /** Timestamp in seconds (rounded to 3 decimal places). */
  timeSec: number;
  /** Relative onset strength normalized into (0, 1]. */
  strength: number;
  /** Frame RMS energy at onset in [0, 1]. */
  energy: number;
  /** True on estimated downbeats (every 4th beat from strongest early accent). */
  isDownbeat: boolean;
}

export interface BeatDetectionOptions {
  /** Sample rate of the PCM input (default 22050 Hz). */
  sampleRate?: number;
  /** Analysis window duration in milliseconds (default 46ms). */
  windowMs?: number;
  /** Frame hop duration in milliseconds (default 23ms). */
  hopMs?: number;
  /** Adaptive local-mean multiplier threshold (default 1.45, range 1.05..4.0). */
  sensitivity?: number;
  /** Minimum spacing between consecutive beats in seconds (default 0.22s ≈ 272 BPM cap). */
  minBeatIntervalSec?: number;
  /** Optional cap on total beats emitted (default 2000). */
  maxBeats?: number;
}

export interface BeatDetectionResult {
  beats: DetectedBeat[];
  estimatedBpm: number | null;
  durationSec: number;
  frameCount: number;
  averageEnergy: number;
}

export interface FfmpegBeatDetectionOptions extends BeatDetectionOptions {
  /** Override FFmpeg binary path (defaults to `ffmpegBin()`). */
  ffmpegPath?: string;
  /** Max audio duration to decode in seconds (guards memory on huge tracks, default 300s). */
  maxDurationSec?: number;
}

export type BeatSnapEventKind = "cut" | "overlay" | "hook" | "cta";

export interface BeatSnapItem {
  id?: string;
  timeSec: number;
  kind?: BeatSnapEventKind;
  /** Locked timestamps are preserved verbatim without snapping. */
  locked?: boolean;
}

export interface BeatSnapOptions {
  /** Maximum beat-snap tolerance window in seconds (default ±0.25s). */
  toleranceSec?: number;
  /** Minimum allowed duration between consecutive shot cuts in seconds (default 0.6s). */
  minShotDurationSec?: number;
  /** Optional total timeline duration in seconds (guards upper bound & trailing shot). */
  totalDurationSec?: number;
  /** Ignore weak beats below this normalized strength (default 0.2). */
  minStrength?: number;
  /** Give a mild preference to downbeats when snapping shot cuts (default true). */
  preferDownbeatsForCuts?: boolean;
}

export type BeatSnapReason =
  | "snapped"
  | "locked"
  | "no_beat_in_window"
  | "clamped_min_duration"
  | "boundary";

export interface SnappedCutItem {
  id: string;
  kind: BeatSnapEventKind;
  originalSec: number;
  snappedSec: number;
  deltaSec: number;
  snapped: boolean;
  beatTimeSec: number | null;
  beatStrength: number | null;
  reason: BeatSnapReason;
}

export interface BeatSyncPlan {
  items: SnappedCutItem[];
  snappedCount: number;
  totalCount: number;
  averageShiftMs: number;
  estimatedBpm: number | null;
}

export interface SnappedDurationsResult {
  originalDurations: number[];
  snappedDurations: number[];
  originalCuts: number[];
  snappedCuts: number[];
  plan: BeatSyncPlan;
}

function round3(value: number): number {
  return Math.round(value * 1000) / 1000;
}

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

function estimateBpmFromBeats(beats: DetectedBeat[]): number | null {
  if (beats.length < 3) return null;
  const intervals: number[] = [];
  for (let i = 1; i < beats.length; i++) {
    const dt = beats[i].timeSec - beats[i - 1].timeSec;
    if (dt >= 0.22 && dt <= 2.0) {
      intervals.push(dt);
    }
  }
  if (intervals.length < 2) return null;
  intervals.sort((a, b) => a - b);
  const medianDt = intervals[Math.floor(intervals.length / 2)];
  if (!(medianDt > 0)) return null;

  let bpm = 60 / medianDt;
  while (bpm < 70) bpm *= 2;
  while (bpm > 180) bpm /= 2;
  return Math.round(bpm * 10) / 10;
}

/**
 * Pure zero-cost audio beat & onset detector over normalized mono PCM samples (`[-1, 1]`).
 *
 * Uses short-window RMS energy + half-wave rectified onset flux against a local adaptive
 * threshold with refractory peak suppression — fast, deterministic, and dependency-free.
 */
export function detectAudioBeatsFromSamples(
  samples: Float32Array | ArrayLike<number>,
  options: BeatDetectionOptions = {},
): BeatDetectionResult {
  const sampleRate =
    typeof options.sampleRate === "number" && Number.isFinite(options.sampleRate) && options.sampleRate >= 4000
      ? Math.round(options.sampleRate)
      : 22050;
  const windowMs = clamp(options.windowMs ?? 46, 10, 120);
  const hopMs = clamp(options.hopMs ?? 23, 5, windowMs);
  const sensitivity = clamp(options.sensitivity ?? 1.45, 1.05, 4.0);
  const minBeatIntervalSec = clamp(options.minBeatIntervalSec ?? 0.22, 0.08, 2.0);
  const maxBeats = Math.max(1, Math.min(10000, Math.round(options.maxBeats ?? 2000)));

  const length = samples.length;
  const durationSec = round3(length / sampleRate);
  if (length === 0) {
    return { beats: [], estimatedBpm: null, durationSec: 0, frameCount: 0, averageEnergy: 0 };
  }

  const windowSamples = Math.max(32, Math.round((windowMs / 1000) * sampleRate));
  const hopSamples = Math.max(16, Math.round((hopMs / 1000) * sampleRate));
  const frameCount = length <= windowSamples ? 1 : Math.floor((length - windowSamples) / hopSamples) + 1;

  const rms = new Float64Array(frameCount);
  let energySum = 0;

  for (let f = 0; f < frameCount; f++) {
    const start = f * hopSamples;
    const end = Math.min(length, start + windowSamples);
    let sumSq = 0;
    for (let i = start; i < end; i++) {
      const s = Number(samples[i]) || 0;
      sumSq += s * s;
    }
    const frameRms = Math.sqrt(sumSq / Math.max(1, end - start));
    rms[f] = frameRms;
    energySum += frameRms;
  }

  const averageEnergy = energySum / Math.max(1, frameCount);
  if (averageEnergy < 1e-5) {
    return { beats: [], estimatedBpm: null, durationSec, frameCount, averageEnergy: 0 };
  }

  // Onset detection function: positive RMS rise (half-wave rectified energy flux)
  const flux = new Float64Array(frameCount);
  flux[0] = rms[0];
  let maxFlux = flux[0];
  for (let f = 1; f < frameCount; f++) {
    const delta = rms[f] - rms[f - 1];
    flux[f] = delta > 0 ? delta : 0;
    if (flux[f] > maxFlux) maxFlux = flux[f];
  }

  if (maxFlux < 1e-4) {
    return { beats: [], estimatedBpm: null, durationSec, frameCount, averageEnergy: round3(averageEnergy) };
  }

  // Sliding neighborhood adaptive threshold (~0.45s radius)
  const hopSec = hopSamples / sampleRate;
  const radius = Math.max(3, Math.round(0.45 / hopSec));
  const noiseFloor = Math.max(1e-4, maxFlux * 0.08);

  const candidates: Array<{ frameIdx: number; timeSec: number; fluxVal: number; energy: number }> = [];
  for (let f = 0; f < frameCount; f++) {
    const cur = flux[f];
    if (cur <= noiseFloor) continue;

    const prev = f > 0 ? flux[f - 1] : 0;
    const next = f + 1 < frameCount ? flux[f + 1] : 0;
    if (cur < prev || cur < next) continue;
    // Tie-break flat plateaus by picking the first frame of the plateau
    if (cur === prev && f > 0) continue;

    const lo = Math.max(0, f - radius);
    const hi = Math.min(frameCount - 1, f + radius);
    let localSum = 0;
    for (let k = lo; k <= hi; k++) localSum += flux[k];
    const localMean = localSum / (hi - lo + 1);

    if (cur > localMean * sensitivity + noiseFloor * 0.5) {
      candidates.push({
        frameIdx: f,
        timeSec: round3((f * hopSamples) / sampleRate),
        fluxVal: cur,
        energy: rms[f],
      });
    }
  }

  // Refractory period suppression: keep stronger onset when two peaks fall within minBeatIntervalSec
  const suppressed: typeof candidates = [];
  for (const cand of candidates) {
    const prev = suppressed[suppressed.length - 1];
    if (prev && cand.timeSec - prev.timeSec < minBeatIntervalSec) {
      if (cand.fluxVal > prev.fluxVal) {
        suppressed[suppressed.length - 1] = cand;
      }
      continue;
    }
    suppressed.push(cand);
  }

  const kept = suppressed.slice(0, maxBeats);
  const peakFlux = kept.reduce((m, c) => Math.max(m, c.fluxVal), 1e-6);

  // Pick anchor among first 4 beats with highest onset flux to align 4/4 downbeats
  let downbeatAnchor = 0;
  let anchorFlux = -1;
  for (let i = 0; i < Math.min(4, kept.length); i++) {
    if (kept[i].fluxVal > anchorFlux) {
      anchorFlux = kept[i].fluxVal;
      downbeatAnchor = i;
    }
  }

  const beats: DetectedBeat[] = kept.map((c, idx) => ({
    timeSec: c.timeSec,
    strength: round3(clamp(c.fluxVal / peakFlux, 0.01, 1)),
    energy: round3(clamp(c.energy, 0, 1)),
    isDownbeat: ((idx - downbeatAnchor) % 4 + 4) % 4 === 0,
  }));

  return {
    beats,
    estimatedBpm: estimateBpmFromBeats(beats),
    durationSec,
    frameCount,
    averageEnergy: round3(averageEnergy),
  };
}

/**
 * Decode any FFmpeg-readable audio/video file to mono PCM and run zero-cost onset/beat detection.
 */
export async function detectAudioBeatsWithFfmpeg(
  audioPath: string,
  options: FfmpegBeatDetectionOptions = {},
): Promise<BeatDetectionResult> {
  const sampleRate =
    typeof options.sampleRate === "number" && Number.isFinite(options.sampleRate) && options.sampleRate >= 4000
      ? Math.round(options.sampleRate)
      : 22050;
  const maxDurationSec = clamp(options.maxDurationSec ?? 300, 1, 1800);
  const bin = options.ffmpegPath || ffmpegBin();

  const args = [
    "-v",
    "error",
    "-i",
    audioPath,
    "-t",
    String(maxDurationSec),
    "-vn",
    "-ac",
    "1",
    "-ar",
    String(sampleRate),
    "-f",
    "s16le",
    "-",
  ];

  const { stdout } = await execFileAsync(bin, args, {
    encoding: "buffer",
    maxBuffer: 64 * 1024 * 1024,
  });

  const buf = Buffer.isBuffer(stdout) ? stdout : Buffer.from(stdout);
  const sampleCount = Math.floor(buf.byteLength / 2);
  const samples = new Float32Array(sampleCount);
  for (let i = 0; i < sampleCount; i++) {
    samples[i] = buf.readInt16LE(i * 2) / 32768;
  }

  return detectAudioBeatsFromSamples(samples, { ...options, sampleRate });
}

/** Synthesize a deterministic beat grid when BPM is known (useful for dry-run planning without audio I/O). */
export function synthesizeBeatGridFromBpm(
  bpm: number,
  durationSec: number,
  offsetSec = 0,
): DetectedBeat[] {
  if (!Number.isFinite(bpm) || bpm <= 0 || !Number.isFinite(durationSec) || durationSec <= 0) {
    return [];
  }
  const safeBpm = clamp(bpm, 40, 240);
  const interval = 60 / safeBpm;
  const start = Math.max(0, Number.isFinite(offsetSec) ? offsetSec : 0);
  const beats: DetectedBeat[] = [];
  let idx = 0;
  for (let t = start; t <= durationSec + 1e-6 && beats.length < 2000; t += interval) {
    const isDownbeat = idx % 4 === 0;
    beats.push({
      timeSec: round3(t),
      strength: isDownbeat ? 1 : idx % 2 === 0 ? 0.78 : 0.62,
      energy: isDownbeat ? 0.85 : 0.65,
      isDownbeat,
    });
    idx++;
  }
  return beats;
}

function normalizeBeats(beats: Array<number | DetectedBeat>): DetectedBeat[] {
  return beats
    .map((entry, idx): DetectedBeat | null => {
      if (typeof entry === "number") {
        if (!Number.isFinite(entry) || entry < 0) return null;
        return { timeSec: round3(entry), strength: 0.8, energy: 0.7, isDownbeat: idx % 4 === 0 };
      }
      if (!entry || !Number.isFinite(entry.timeSec) || entry.timeSec < 0) return null;
      return {
        timeSec: round3(entry.timeSec),
        strength: round3(clamp(Number.isFinite(entry.strength) ? entry.strength : 0.8, 0, 1)),
        energy: round3(clamp(Number.isFinite(entry.energy) ? entry.energy : 0.7, 0, 1)),
        isDownbeat: Boolean(entry.isDownbeat),
      };
    })
    .filter((b): b is DetectedBeat => b !== null)
    .sort((a, b) => a.timeSec - b.timeSec);
}

/**
 * Snap shot transition cuts and overlay entrances to the nearest strong musical beat
 * within a configurable tolerance window (default ±0.25s), while strictly preserving
 * minimum shot duration and monotonic cut ordering.
 */
export function snapCutsToBeats(
  cuts: Array<number | BeatSnapItem>,
  beats: Array<number | DetectedBeat>,
  options: BeatSnapOptions = {},
): BeatSyncPlan {
  const toleranceSec = clamp(options.toleranceSec ?? 0.25, 0.01, 2.0);
  const minShotDurationSec = clamp(options.minShotDurationSec ?? 0.6, 0.1, 10.0);
  const minStrength = clamp(options.minStrength ?? 0.2, 0, 1);
  const preferDownbeatsForCuts = options.preferDownbeatsForCuts !== false;
  const totalDurationSec =
    typeof options.totalDurationSec === "number" && Number.isFinite(options.totalDurationSec) && options.totalDurationSec > 0
      ? round3(options.totalDurationSec)
      : undefined;

  const normalizedBeats = normalizeBeats(beats).filter((b) => b.strength >= minStrength);
  const estimatedBpm = estimateBpmFromBeats(normalizedBeats);

  const normalizedItems = cuts
    .map((entry, idx) => {
      if (typeof entry === "number") {
        return {
          originalOrder: idx,
          id: `cut-${idx + 1}`,
          kind: "cut" as BeatSnapEventKind,
          timeSec: round3(Math.max(0, Number.isFinite(entry) ? entry : 0)),
          locked: false,
        };
      }
      const kind: BeatSnapEventKind =
        entry.kind === "overlay" || entry.kind === "hook" || entry.kind === "cta" ? entry.kind : "cut";
      return {
        originalOrder: idx,
        id: entry.id?.trim() || `${kind}-${idx + 1}`,
        kind,
        timeSec: round3(Math.max(0, Number.isFinite(entry.timeSec) ? entry.timeSec : 0)),
        locked: Boolean(entry.locked),
      };
    })
    .sort((a, b) => a.timeSec - b.timeSec || a.originalOrder - b.originalOrder);

  // Count how many non-boundary cuts follow each cut so we never squeeze trailing shots below minShotDurationSec
  const cutIndices = normalizedItems
    .map((item, idx) => (item.kind === "cut" ? idx : -1))
    .filter((idx) => idx >= 0);

  let prevCutTime = 0;
  let cutRank = 0;
  const snappedItems: SnappedCutItem[] = [];

  for (let i = 0; i < normalizedItems.length; i++) {
    const item = normalizedItems[i];
    const isCut = item.kind === "cut";
    const remainingCutsAfter = isCut ? Math.max(0, cutIndices.length - 1 - cutRank) : 0;

    // Boundary check (0s or >= totalDurationSec)
    if (item.timeSec <= 0 || (totalDurationSec !== undefined && item.timeSec >= totalDurationSec)) {
      const boundSec = totalDurationSec !== undefined ? Math.min(item.timeSec, totalDurationSec) : item.timeSec;
      snappedItems.push({
        id: item.id,
        kind: item.kind,
        originalSec: item.timeSec,
        snappedSec: round3(boundSec),
        deltaSec: round3(boundSec - item.timeSec),
        snapped: false,
        beatTimeSec: null,
        beatStrength: null,
        reason: "boundary",
      });
      if (isCut) {
        prevCutTime = Math.max(prevCutTime, round3(boundSec));
        cutRank++;
      }
      continue;
    }

    // Locked items stay fixed (still updating cut watermark for subsequent cuts)
    if (item.locked) {
      snappedItems.push({
        id: item.id,
        kind: item.kind,
        originalSec: item.timeSec,
        snappedSec: item.timeSec,
        deltaSec: 0,
        snapped: false,
        beatTimeSec: null,
        beatStrength: null,
        reason: "locked",
      });
      if (isCut) {
        prevCutTime = Math.max(prevCutTime, item.timeSec);
        cutRank++;
      }
      continue;
    }

    // Allowed range for this item
    let minAllowed = 0;
    let maxAllowed = totalDurationSec ?? Infinity;
    if (isCut) {
      minAllowed = round3(prevCutTime + minShotDurationSec);
      if (totalDurationSec !== undefined) {
        // Reserve minShotDurationSec for every remaining shot after this cut (including the final shot)
        maxAllowed = round3(totalDurationSec - (remainingCutsAfter + 1) * minShotDurationSec);
      }
    }

    const candidates = normalizedBeats.filter((b) => {
      const dist = Math.abs(b.timeSec - item.timeSec);
      if (dist > toleranceSec + 1e-9) return false;
      if (b.timeSec < minAllowed - 1e-9) return false;
      if (b.timeSec > maxAllowed + 1e-9) return false;
      return true;
    });

    if (candidates.length > 0) {
      let best = candidates[0];
      let bestScore = Infinity;
      for (const b of candidates) {
        const dist = Math.abs(b.timeSec - item.timeSec);
        const strengthBonus = b.strength * 0.04;
        const downbeatBonus = preferDownbeatsForCuts && isCut && b.isDownbeat ? 0.025 : 0;
        const score = dist - strengthBonus - downbeatBonus;
        if (score < bestScore) {
          bestScore = score;
          best = b;
        }
      }
      const snappedSec = round3(best.timeSec);
      snappedItems.push({
        id: item.id,
        kind: item.kind,
        originalSec: item.timeSec,
        snappedSec,
        deltaSec: round3(snappedSec - item.timeSec),
        snapped: true,
        beatTimeSec: best.timeSec,
        beatStrength: best.strength,
        reason: "snapped",
      });
      if (isCut) {
        prevCutTime = snappedSec;
        cutRank++;
      }
      continue;
    }

    // No valid beat in window — enforce monotonicity / minShotDurationSec on original timestamp
    let fallbackSec = item.timeSec;
    let reason: BeatSnapReason = "no_beat_in_window";
    if (isCut) {
      if (fallbackSec < minAllowed) {
        fallbackSec = maxAllowed >= minAllowed ? minAllowed : Math.max(prevCutTime + 0.05, fallbackSec);
        reason = "clamped_min_duration";
      } else if (fallbackSec > maxAllowed && maxAllowed >= minAllowed) {
        fallbackSec = maxAllowed;
        reason = "clamped_min_duration";
      }
      prevCutTime = round3(fallbackSec);
      cutRank++;
    } else if (totalDurationSec !== undefined && fallbackSec > totalDurationSec) {
      fallbackSec = totalDurationSec;
      reason = "boundary";
    }

    const finalSec = round3(fallbackSec);
    snappedItems.push({
      id: item.id,
      kind: item.kind,
      originalSec: item.timeSec,
      snappedSec: finalSec,
      deltaSec: round3(finalSec - item.timeSec),
      snapped: false,
      beatTimeSec: null,
      beatStrength: null,
      reason,
    });
  }

  const snappedOnly = snappedItems.filter((i) => i.snapped);
  const avgShiftSec =
    snappedOnly.length > 0
      ? snappedOnly.reduce((sum, i) => sum + Math.abs(i.deltaSec), 0) / snappedOnly.length
      : 0;

  return {
    items: snappedItems,
    snappedCount: snappedOnly.length,
    totalCount: snappedItems.length,
    averageShiftMs: Math.round(avgShiftSec * 1000),
    estimatedBpm,
  };
}

/**
 * Convenience helper: convert an ordered list of shot durations into interior cut points,
 * snap them to beats, and return beat-synced shot durations preserving total duration.
 */
export function snapShotDurationsToBeats(
  durations: number[],
  beats: Array<number | DetectedBeat>,
  options: BeatSnapOptions = {},
): SnappedDurationsResult {
  const validDurations = durations.map((d) => round3(Math.max(0.1, Number.isFinite(d) ? d : 1)));
  if (validDurations.length <= 1) {
    return {
      originalDurations: validDurations,
      snappedDurations: validDurations,
      originalCuts: [],
      snappedCuts: [],
      plan: { items: [], snappedCount: 0, totalCount: 0, averageShiftMs: 0, estimatedBpm: null },
    };
  }

  const originalCuts: number[] = [];
  let acc = 0;
  for (let i = 0; i < validDurations.length - 1; i++) {
    acc = round3(acc + validDurations[i]);
    originalCuts.push(acc);
  }
  const totalDurationSec = round3(acc + validDurations[validDurations.length - 1]);

  const plan = snapCutsToBeats(
    originalCuts.map((t, idx) => ({ id: `shot-${idx + 1}-to-${idx + 2}`, timeSec: t, kind: "cut" })),
    beats,
    { ...options, totalDurationSec },
  );

  const snappedCuts = plan.items.map((item) => item.snappedSec);
  const snappedDurations: number[] = [];
  let prev = 0;
  for (const cut of snappedCuts) {
    snappedDurations.push(round3(cut - prev));
    prev = cut;
  }
  snappedDurations.push(round3(totalDurationSec - prev));

  return {
    originalDurations: validDurations,
    snappedDurations,
    originalCuts,
    snappedCuts,
    plan,
  };
}
