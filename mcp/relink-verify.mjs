#!/usr/bin/env node
// Shared by the offline ZIP, CLI and MCP. No network, app server, install or media decoder required.
import { createHash } from "node:crypto";
import { createReadStream, existsSync, realpathSync } from "node:fs";
import { lstat, readFile, realpath } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const sha = value => createHash("sha256").update(value).digest("hex");
const digest = value => typeof value === "string" && /^[a-f0-9]{64}$/.test(value);
const status = value => ["no_audio", "silent", "non_silent", "unknown"].includes(value);
const safeName = value => typeof value === "string" && value.length > 0 && value !== "." && value !== ".." &&
  !/[<>:"/\\|?*\x00-\x1f]/.test(value) && !/[. ]$/.test(value);

// A draft can itself contain serialized JSON text properties. Inspect their
// decoded values too. Never echo a suspect string or a local path in reports.
function hasHostPath(value, depth = 0) {
  if (depth > 60) return true;
  if (value && typeof value === "object") return Object.entries(value).some(([k, v]) =>
    hasHostPath(k, depth + 1) || hasHostPath(v, depth + 1));
  if (typeof value !== "string") return false;
  if (/^\s*[\[{]/.test(value)) {
    try { return hasHostPath(JSON.parse(value), depth + 1); } catch { /* ordinary caption */ }
  }
  const path = value.replace(/%(?:25|2f|5c|3a)/gi, c => decodeURIComponent(c))
    .replace(/%(?:2f|5c|3a)/gi, c => decodeURIComponent(c)).replaceAll("\\", "/");
  return /(?:^|\s|["'(=])(?:\/[^/\s]|\.\.\/|~\/)|(?:^|[^:])\/\/[^/\s]|file:\/|[a-z]:\/(?!\/)|\/(?:users|home|volumes|private|var|tmp|mnt|opt|root)\//im.test(path);
}

async function checkedFile(root, relative) {
  const path = join(root, relative);
  const info = await lstat(path);
  if (!info.isFile() || await realpath(path) !== path) throw new Error("unsafe file");
  return { path, size: info.size };
}

async function readDocument(root, name) {
  const { path, size } = await checkedFile(root, name);
  if ((!size && name !== "subtitles.srt") || size > 16 * 1024 * 1024) throw new Error("invalid document");
  return readFile(path);
}

async function checkMedia(root, item, external) {
  const candidates = external
    ? [item.relativePath, item.relativePath.slice("media/".length), item.fileName]
    : [item.relativePath];
  for (const relative of new Set(candidates)) {
    try {
      const { path, size } = await checkedFile(root, relative);
      if (size !== item.bytes) return "size_mismatch";
      const hash = createHash("sha256");
      for await (const chunk of createReadStream(path)) hash.update(chunk);
      return hash.digest("hex") === item.sha256 ? "matched" : "sha256_mismatch";
    } catch (error) {
      if (error.code !== "ENOENT") return "unsafe_or_unreadable_media";
    }
  }
  return "missing_media";
}

function checkAudio(diff, byShot, errors) {
  const risk = diff.spokenAudioRisk;
  const changes = diff.changedFromRender;
  if (!risk || !digest(risk.reviewKey) || !Array.isArray(changes) || !Array.isArray(risk.affectedShots) ||
      new Set(changes.map(c => c.shotId)).size !== changes.length ||
      changes.some(c => !byShot.has(c.shotId) || byShot.get(c.shotId).audioStatus !== c.sourceAudio ||
        !status(c.renderedAudio) || !Number.isSafeInteger(c.startMs) || !Number.isSafeInteger(c.endMs) ||
        c.startMs < 0 || c.startMs >= c.endMs)) {
    errors.add("invalid_audio_evidence");
    return;
  }
  const affected = changes.filter(c => [c.sourceAudio, c.renderedAudio].some(s => s === "non_silent" || s === "unknown"));
  const audible = affected.some(c => [c.sourceAudio, c.renderedAudio].includes("non_silent"));
  const level = audible ? "high" : affected.length ? "unknown" : "none";
  if (risk.level !== level || JSON.stringify(affected) !== JSON.stringify(risk.affectedShots) ||
      (level === "none" && (risk.reviewStatus !== "not_required" || risk.confirmed !== false)) ||
      (level !== "none" && risk.actionRequired !== "listen_and_redub_or_mute_before_delivery") ||
      (audible && risk.reason !== "source_clip_has_non_silent_audio")) errors.add("invalid_audio_evidence");
  if (affected.some(c => [c.sourceAudio, c.renderedAudio].includes("unknown"))) errors.add("audio_probe_inconclusive");
  if (affected.length && (risk.confirmed !== true || risk.reviewStatus !== "confirmed")) {
    errors.add(risk.reviewStatus === "needs_redub" ? "redub_required" : "unconfirmed_spoken_audio");
  }
  return { level, reviewStatus: risk.reviewStatus, affectedShotIds: affected.map(c => c.shotId) };
}

function hasHostPathInXml(xmlText) {
  const normalized = String(xmlText || "")
    .replace(/%(?:25|2f|5c|3a)/gi, c => {
      try { return decodeURIComponent(c); } catch { return c; }
    })
    .replaceAll("\\", "/");
  // Check explicit media path attributes/tags first
  const refs = [
    ...[...normalized.matchAll(/\bsrc="([^"]*)"/gi)].map(m => m[1]),
    ...[...normalized.matchAll(/<pathurl>([^<]*)<\/pathurl>/gi)].map(m => m[1]),
  ];
  for (const ref of refs) {
    if (/(?:^\/|(?<!\.)\.\.\/|~\/|file:\/|[a-z]:\/(?!\/)|\/(?:users|home|volumes|private|var|tmp|mnt|opt|root)\/)/i.test(ref)) {
      return true;
    }
  }
  return /(?:file:\/|[a-z]:\/(?!\/)|(?:^|[\s"'(=])(?:\/(?:users|home|volumes|private|var|tmp|mnt|opt|root)\/|(?<!\.)\.\.\/|~\/))/im.test(normalized);
}

async function verifyNleRelink(root, manifest, mediaDir) {
  const errors = new Set();
  const media = [];
  const filesChecked = [];
  if (typeof manifest.portable !== "boolean" || (manifest.mediaIncluded && !manifest.portable) ||
      typeof manifest.mediaIncluded !== "boolean" || !/^[a-f0-9-]{36}$/.test(manifest.packageId) ||
      !Array.isArray(manifest.files) || !manifest.files.length || manifest.files.length > 200 ||
      !Array.isArray(manifest.media) || manifest.media.length > 10000) {
    throw new Error("invalid nle manifest");
  }
  const expectedFiles = [...new Set([...manifest.files, ...(manifest.portable ? ["relink-verify.mjs"] : [])])];
  for (const name of expectedFiles) {
    if (!safeName(name)) {
      errors.add("invalid_document_name");
      continue;
    }
    const buf = await readDocument(root, name);
    if (sha(buf) !== manifest.checksums?.[name]) errors.add("document_digest_mismatch");
    filesChecked.push(name);
    if (name.endsWith(".otio")) {
      const parsed = JSON.parse(buf);
      if (parsed?.OTIO_SCHEMA !== "Timeline.1") errors.add("invalid_otio_schema");
      if (hasHostPath(parsed)) errors.add("host_path_in_nle");
    } else if (name.endsWith(".fcpxml") || name.endsWith(".xml")) {
      if (hasHostPathInXml(buf.toString("utf8"))) errors.add("host_path_in_nle");
    }
  }
  const external = mediaDir !== undefined;
  const mediaRoot = external ? await realpath(resolve(mediaDir)) : root;
  const verified = new Map();
  for (const item of manifest.media) {
    const leaf = item.relativePath?.split("/").at(-1);
    if (!digest(item.sha256) || !safeName(leaf) || !safeName(item.fileName) ||
        item.relativePath !== "media/" + item.sha256 + "/" + leaf ||
        !Number.isSafeInteger(item.bytes) || item.bytes <= 0) {
      errors.add("invalid_media_entry");
      continue;
    }
    const key = JSON.stringify([item.relativePath, item.fileName, item.bytes]);
    let result = verified.get(key);
    if (!result) {
      result = await checkMedia(mediaRoot, item, external);
      if (manifest.mediaIncluded && external && result === "matched") result = await checkMedia(root, item, false);
    }
    verified.set(key, result);
    if (result !== "matched") errors.add(result);
    media.push({ materialId: item.materialId || item.fileName, relativePath: item.relativePath, status: result });
  }
  return {
    ok: !errors.size,
    exitCode: errors.size ? 1 : 0,
    schema: "clipforge.nle-relink-manifest.v1",
    errors: [...errors],
    filesChecked,
    media,
  };
}

/** Only read the specified package and media roots. Do not copy or modify files. */
export async function verifyRelink({ packageDir, mediaDir } = {}) {
  const errors = new Set();
  const media = [];
  let audio;
  try {
    if (typeof packageDir !== "string" || !packageDir.trim() ||
        (mediaDir !== undefined && (typeof mediaDir !== "string" || !mediaDir.trim()))) throw new Error("invalid directory");
    const root = await realpath(resolve(packageDir));
    const manifest = JSON.parse(await readDocument(root, "relink-manifest.json"));
    if (manifest.schema === "clipforge.nle-relink-manifest.v1") {
      return await verifyNleRelink(root, manifest, mediaDir);
    }
    if (manifest.schema !== "clipforge.relink-manifest.v1" || typeof manifest.portable !== "boolean" ||
        (manifest.mediaIncluded && !manifest.portable) || !Array.isArray(manifest.media) ||
        !manifest.media.length || manifest.media.length > 10000 || typeof manifest.mediaIncluded !== "boolean" ||
        !digest(manifest.sourceMediaSha256) || !/^[a-f0-9-]{36}$/.test(manifest.revisionId)) throw new Error("invalid manifest");
    const documents = {};
    for (const name of ["draft_content.json", "draft_meta_info.json", "revision-diff.json", "subtitles.srt", "subtitles.vtt",
      ...(manifest.portable ? ["relink-verify.mjs"] : [])]) {
      const buf = await readDocument(root, name);
      if (sha(buf) !== manifest.checksums?.[name]) errors.add("document_digest_mismatch");
      if (name.endsWith(".json")) documents[name] = JSON.parse(buf);
    }
    const draft = documents["draft_content.json"], meta = documents["draft_meta_info.json"], diff = documents["revision-diff.json"];
    if (hasHostPath(draft) || hasHostPath(meta)) errors.add("host_path_in_draft");
    if (diff.schema !== "clipforge.revision-diff.v1" || diff.scope !== "caption-revision" ||
        diff.approvalInherited !== false || diff.newRenderAndReviewRequired !== true ||
        draft.id !== manifest.revisionId || meta.draft_id !== manifest.revisionId ||
        ["revisionId", "compositionId", "projectId", "sourceMediaSha256", "portable", "mediaIncluded"]
          .some(field => manifest[field] !== diff[field])) errors.add("revision_mismatch");
    const refs = [...draft.materials.videos, ...draft.materials.audios];
    const metaRefs = meta.draft_materials.flatMap(group => group.value).filter(m => m.file_Path);
    const byId = new Map(manifest.media.map(item => [item.materialId, item]));
    const byShot = new Map();
    for (const [items, key] of [[refs, "path"], [metaRefs, "file_Path"]]) {
      if (items.length !== byId.size || byId.size !== manifest.media.length ||
          new Set(items.map(m => m.id)).size !== items.length ||
          items.some(m => !byId.has(m.id) || byId.get(m.id).relativePath !== m[key])) errors.add("draft_manifest_mismatch");
    }
    const external = mediaDir !== undefined;
    const mediaRoot = external ? await realpath(resolve(mediaDir)) : root;
    const verified = new Map();
    for (const item of manifest.media) {
      const name = item.relativePath?.split("/").at(-1);
      const mix = item.role === "original-mix";
      if (!digest(item.sha256) || !status(item.audioStatus) || !safeName(name) || !safeName(item.fileName) ||
          item.relativePath !== "media/" + item.sha256 + "/" + name ||
          !Number.isSafeInteger(item.bytes) || item.bytes <= 0 ||
          (mix ? item.materialId !== "original-mix" || item.sha256 !== manifest.sourceMediaSha256 :
            !["image", "video", "composition"].includes(item.role) || !Number.isSafeInteger(item.shotId) ||
            (item.role === "composition" && item.sha256 !== manifest.sourceMediaSha256) ||
            item.materialId !== "shot-" + item.shotId || byShot.has(item.shotId))) {
        errors.add("invalid_media_entry");
        continue;
      }
      if (!mix) byShot.set(item.shotId, item);
      const key = JSON.stringify([item.relativePath, item.fileName, item.bytes]);
      let result = verified.get(key);
      if (!result) {
        result = await checkMedia(mediaRoot, item, external);
        // An external match cannot excuse a corrupt bundled source.
        if (manifest.mediaIncluded && external && result === "matched") result = await checkMedia(root, item, false);
      }
      verified.set(key, result);
      if (result !== "matched") errors.add(result);
      media.push({ materialId: item.materialId, relativePath: item.relativePath, status: result });
    }
    if (!byShot.size) errors.add("missing_video_tracks");
    audio = checkAudio(diff, byShot, errors);
  } catch {
    errors.add("missing_or_invalid_package");
  }
  return { ok: !errors.size, exitCode: errors.size ? 1 : 0, errors: [...errors], media, spokenAudioRisk: audio,
    deliveryApproved: false, newRenderAndReviewRequired: true };
}

const self = fileURLToPath(import.meta.url);
if (process.argv[1] && existsSync(process.argv[1]) && realpathSync(process.argv[1]) === self) {
  const args = process.argv.slice(2);
  const options = { packageDir: existsSync(join(dirname(self), "relink-manifest.json")) ? dirname(self) : "." };
  while (args.length) {
    const option = args.shift();
    if (!["--package", "--media-dir"].includes(option) || !args.length || args[0].startsWith("--")) {
      console.error("Usage: node relink-verify.mjs [--package DIR] [--media-dir DIR]");
      process.exit(1);
    }
    options[option === "--package" ? "packageDir" : "mediaDir"] = args.shift();
  }
  const result = await verifyRelink(options);
  console.log(JSON.stringify(result, null, 2));
  process.exitCode = result.exitCode;
}
