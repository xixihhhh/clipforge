import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { ffmpegBin, ffprobeBin } from "@/lib/ffmpeg-path";
import { createLimiter } from "@/lib/concurrency";
import { isAudibleFromVolumedetect } from "./audio-probe";

export type AudioStatus = "no_audio" | "silent" | "non_silent" | "unknown";
export type ShotAudio = {
  shotId: number; startMs: number; endMs: number;
  sourceAudio: AudioStatus; renderedAudio: AudioStatus;
};

const execute = promisify(execFile);
const limit = createLimiter(3);
const limits = { timeout: 20_000, maxBuffer: 1024 * 1024, windowsHide: true };
// Only decode the local media formats used by the draft, never playlists.
const local = ["-protocol_whitelist", "file", "-format_whitelist", "mov,matroska,webm,avi,ogg,image2,png_pipe,jpeg_pipe,webp_pipe"];
// Treat even very quiet sections as suspect. Digital silence measures -91 dB
// in volumedetect's 16-bit histogram. This is an energy test, not ASR.
export const REVISION_SILENCE_DB = -80;

/** Per-export caches also cover the case where many slots reuse one MP4. */
export function createRevisionAudioProbe(signal?: AbortSignal) {
  const run = (binary: string, args: string[]) => limit(() => execute(binary, args, { ...limits, signal }), signal);
  const streams = new Map<string, number>();
  const windows = new Map<string, AudioStatus>();
  return async (file: string, startMs: number, durationMs: number): Promise<AudioStatus> => {
    signal?.throwIfAborted();
    if (!Number.isSafeInteger(startMs) || startMs < 0 || !Number.isSafeInteger(durationMs) || durationMs <= 0) return "unknown";
    const key = JSON.stringify([file, startMs, durationMs]);
    const cached = windows.get(key);
    if (cached) return cached;
    try {
      let count = streams.get(file);
      if (count === undefined) {
        const { stdout } = await run(ffprobeBin(), ["-v", "error", ...local,
          "-show_entries", "stream=codec_type", "-of", "json", file]);
        const tracks = JSON.parse(stdout).streams as { codec_type: string }[];
        count = tracks.some(s => s.codec_type === "video") ? tracks.filter(s => s.codec_type === "audio").length : -1;
        streams.set(file, count);
      }
      if (count === 0) return "no_audio";
      if (count < 0 || count > 16) return "unknown";
      const { stderr } = await run(ffmpegBin(), ["-nostdin", "-hide_banner", "-nostats", "-xerror",
        ...local, "-ss", String(startMs / 1000), "-t", String(durationMs / 1000), "-i", file,
        "-map", "0:a", "-af", "volumedetect", "-f", "null", "-"]);
      const peaks = stderr.match(/^\[Parsed_volumedetect[^\]]*\]\s+max_volume:\s*-?(?:inf|\d+(?:\.\d+)?)\s*dB/gim) ?? [];
      const status = peaks.some(p => isAudibleFromVolumedetect(p, REVISION_SILENCE_DB))
        ? "non_silent" : peaks.length === count ? "silent" : "unknown";
      windows.set(key, status);
      return status;
    } catch {
      signal?.throwIfAborted();
      // A decoder failure or empty window must never silently clear a risk.
      if (!streams.has(file)) streams.set(file, -1);
      return "unknown";
    }
  };
}

export function audioStatus(statuses: AudioStatus[]): AudioStatus {
  if (statuses.includes("non_silent")) return "non_silent";
  if (statuses.includes("unknown") || !statuses.length) return "unknown";
  return statuses.includes("silent") ? "silent" : "no_audio";
}

export function spokenAudioRisk(shots: ShotAudio[]) {
  const affectedShots = shots.filter(row => ["non_silent", "unknown"].includes(audioStatus([row.sourceAudio, row.renderedAudio])));
  const audible = affectedShots.some(row => row.sourceAudio === "non_silent" || row.renderedAudio === "non_silent");
  return {
    level: audible ? "high" : affectedShots.length ? "unknown" : "none",
    affectedShots,
    reason: audible ? "source_clip_has_non_silent_audio" : affectedShots.length ? "audio_probe_inconclusive" : "no_audible_changes",
    actionRequired: affectedShots.length ? "listen_and_redub_or_mute_before_delivery" : "none",
  };
}
