/**
 * ffmpeg / ffprobe binary path resolution — allows commands to target the bundled binary,
 * supporting Electron packaging.
 *
 * Development: falls back to `ffmpeg` / `ffprobe` on the system PATH (same behaviour as before).
 * Electron package: the main process injects the absolute paths extracted from ffmpeg-static /
 * @ffprobe-installer into FFMPEG_PATH / FFPROBE_PATH, so users don't need to install ffmpeg themselves.
 *
 * Note: return values are interpolated into shell command strings; paths may contain spaces —
 * callers must wrap them in double quotes.
 */

import { execFile } from "node:child_process";
import { promisify } from "node:util";

/** Path to the ffmpeg executable (callers must quote it if it contains spaces) */
export function ffmpegBin(): string {
  return process.env.FFMPEG_PATH || "ffmpeg";
}

/** Path to the ffprobe executable (callers must quote it if it contains spaces) */
export function ffprobeBin(): string {
  return process.env.FFPROBE_PATH || "ffprobe";
}

// FFmpeg 9 removed -filter_complex_script. Both spellings load the graph
// from a file and keep long scripts, quotes and user text off the command line.
export function filterScriptFlagForVersion(output: string) {
  const major = Number(output.match(/^ffmpeg version n?(\d+)/im)?.[1]);
  const format = Number(output.match(/^libavformat\s+(\d+)\./m)?.[1]);
  return major >= 9 || format >= 63 ? "-/filter_complex" : "-filter_complex_script";
}

const scriptFlags = new Map<string, Promise<string>>();
export function filterScriptFlag(binary = ffmpegBin()) {
  let flag = scriptFlags.get(binary);
  if (!flag) {
    flag = promisify(execFile)(binary, ["-version"], { timeout: 5000 })
      .then(({ stdout }) => filterScriptFlagForVersion(stdout)).catch(() => "-filter_complex_script");
    scriptFlags.set(binary, flag);
  }
  return flag;
}
