import { createHash } from "node:crypto";
import { openAsBlob } from "node:fs";
import { lstat, readFile, realpath } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { and, desc, eq } from "drizzle-orm";
import { getDb } from "@/lib/db";
import { compositions, projects, type Shot } from "@/lib/db/schema";
import { fileNameOf, getDataDir, getOutputDir } from "@/lib/paths";
import { probeMedia } from "@/lib/media-probe";
import { scriptForProject } from "@/lib/shot-ownership";
import type { ReviewIdentity, ReviewShotItem } from "@/lib/review-page";

export const SAFE_REVIEW_ID = /^[a-zA-Z0-9-]{1,128}$/;
export const MAX_FEEDBACK_BYTES = 1024 * 1024;

function digest(value: unknown) {
  return createHash("sha256").update(JSON.stringify(value)).digest("hex");
}

/** Segment starts are computed by the composer after fades, TTS padding and skipped shots. */
export function reviewTimeline(shots: Shot[], sidecar: unknown, duration: number) {
  const map = sidecar as { boundaries?: unknown; total?: unknown; shotIds?: unknown } | undefined;
  const cuts = map?.boundaries;
  const ids = map?.shotIds;
  const total = typeof map?.total === "number" && map.total > 0 ? map.total : duration;
  const rendered = Array.isArray(ids) ? ids.map(id => shots.find(s => s.shotId === id)) : shots;
  const validCuts = Array.isArray(cuts) && cuts.length === rendered.length - 1
    && rendered.every(Boolean) && total > 0 && Number.isFinite(total)
    && cuts.every((t, i) => Number.isFinite(t) && t > (i ? cuts[i - 1] : 0) && t < total);
  const end = duration || total;
  let cursor = 0;
  const items: ReviewShotItem[] = [];
  // A partial legacy map without IDs cannot safely identify which shots were omitted.
  if (Array.isArray(cuts) && !validCuts && cuts.length !== shots.length - 1) {
    return { items, duration: end, timing: "unmapped" };
  }
  for (const [index, shot] of (validCuts ? rendered : shots).entries()) {
    if (!shot) continue;
    const startSec = cursor;
    const planned = Number.isFinite(shot.duration) && shot.duration > 0 ? shot.duration : 3;
    cursor = validCuts ? (cuts[index] ?? end) : Number((cursor + planned).toFixed(3));
    const endSec = end > 0 ? Math.min(cursor, end) : cursor;
    if (endSec > startSec) items.push({
      shotId: shot.shotId || index + 1, startSec, endSec,
      description: shot.description || `Shot ${index + 1}`,
      role: shot.type, voiceover: shot.voiceover?.trim(),
    });
  }
  return { items, duration: end || cursor, timing: validCuts ? "rendered" : "script" };
}

async function readReviewMedia(projectId: string, outputPath: string) {
  const folder = resolve(getOutputDir(), projectId);
  const path = resolve(getDataDir(), outputPath);
  if (dirname(path) !== folder || !/\.mp4$/i.test(path) || !(await lstat(path)).isFile()) return null;
  const root = await realpath(getOutputDir());
  if (await realpath(path) !== join(root, projectId, fileNameOf(path))) return null;

  // The blob is file-backed. If the source changes after opening, further reads fail.
  const blob = await openAsBlob(path, { type: "video/mp4" });
  if (!blob.size) return null;
  const probe = await probeMedia(path);
  if (!(probe.duration > 0 && probe.width > 0 && probe.height > 0)) return null;
  const mediaSha256 = await hashMedia(blob);
  let sidecar: unknown;
  try {
    const info = await lstat(path + ".timeline.json");
    if (info.isFile() && info.size <= 4 * 1024 * 1024) {
      sidecar = JSON.parse(await readFile(path + ".timeline.json", "utf8"));
    }
  } catch { /* Older outputs may lack a sidecar. */ }
  return { path, blob, probe, mediaSha256, sidecar };
}

/** Stream the exact file bytes for both the review identity and subtitle relink list. */
export async function hashMedia(blob: Blob) {
  const hash = createHash("sha256");
  const reader = blob.stream().getReader();
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      hash.update(value);
    }
  } finally {
    reader.releaseLock();
  }
  return hash.digest("hex");
}

export async function loadReview(projectId: string, compositionId?: string) {
  const db = getDb();
  const proj = db.select().from(projects).where(eq(projects.id, projectId)).get();
  if (!proj) return null;
  const comp = db.select().from(compositions).where(and(
    eq(compositions.projectId, projectId), eq(compositions.status, "done"),
    compositionId ? eq(compositions.id, compositionId) : undefined,
  )).orderBy(desc(compositions.createdAt), desc(compositions.id)).get();
  if (compositionId && !comp) return null;
  const script = scriptForProject(projectId, comp?.scriptId);
  const rawShots = script?.shots ?? [];
  const media = comp?.outputPath ? await readReviewMedia(projectId, comp.outputPath).catch(() => null) : null;
  const timeline = reviewTimeline(rawShots, media?.sidecar, media?.probe.duration || (comp?.duration || 0) / 1000);
  // Hash the full script (including captions, prices and imported dialogue metadata).
  // Only digests and an allowlist of display fields leave the project.
  const projectRevision = digest({
    project: proj,
    script, timeline, composition: [comp?.id, comp?.createdAt, comp?.subtitleStyle, comp?.aigcBadge, comp?.label],
  });
  const identity: ReviewIdentity | undefined = media && comp ? {
    projectRevision, mediaSha256: media.mediaSha256,
    deliveryId: digest(["clipforge.review.v1", projectId, comp.id, projectRevision, media.mediaSha256]),
  } : undefined;
  return { proj, comp, script, rawShots, media, timeline, identity };
}

type Review = NonNullable<Awaited<ReturnType<typeof loadReview>>>;

export function reviewMetadata(review: Review) {
  return {
    schema: "clipforge.review.v1", ...review.identity, scope: "composition", revisionId: null,
    projectId: review.proj.id, compositionId: review.comp?.id,
    videoSrc: "./final.mp4", durationSec: review.timeline.duration, fps: review.media?.probe.frameRate,
    timing: review.timeline.timing,
    shots: review.timeline.items.map(({ shotId, startSec, endSec }) => ({ shotId, startSec, endSec })),
  };
}

/** A standalone caption draft has no rendered media to approve. Never silently
 * fall back to the old MP4 if a caller targets a revision. */
export function targetsCaptionRevision(input: Record<string, unknown> | URLSearchParams) {
  const get = (key: string) => input instanceof URLSearchParams ? input.get(key) : input[key];
  return ["revisionId", "baseRevisionId", "captionRevisionId"].some(key => get(key) != null)
    || (get("scope") != null && get("scope") !== "composition");
}

/** Validate only against the composition chosen by the editor, never a target selected by the file. */
export function checkFeedback(review: Review, patch: Record<string, unknown>) {
  const { identity, comp, timeline } = review;
  if (!identity || !comp || targetsCaptionRevision(patch) || patch.schema !== "clipforge.feedback.v1" || patch.projectId !== review.proj.id
    || patch.compositionId !== comp.id || patch.deliveryId !== identity.deliveryId
    || patch.mediaSha256 !== identity.mediaSha256 || patch.projectRevision !== identity.projectRevision) return null;
  if (typeof patch.decision !== "string" || !["pending", "approved", "changes_requested"].includes(patch.decision)
    || !Array.isArray(patch.annotations) || patch.annotations.length > 500) return null;
  const unique = new Map<string, { timeSec: number; xPct: number; yPct: number; note: string; category: string; severity: string; shotId: number | null }>();
  for (const item of patch.annotations) {
    if (!item || typeof item !== "object") return null;
    const { timeSec, xPct, yPct, note, category, severity } = item;
    if (!Number.isFinite(timeSec) || timeSec < 0 || timeSec > timeline.duration + 0.001
      || ![xPct, yPct].every(n => Number.isFinite(n) && n >= 0 && n <= 100)
      || typeof note !== "string" || !note.trim() || note.length > 2000
      || !["high", "medium", "critical", "low"].includes(severity)
      || !["overlay_reposition", "safe_zone_fix", "caption_fix", "shot_retake", "product_fidelity", "audio_pacing", "compliance"].includes(category)) return null;
    const shot = timeline.items.find((s, i) => timeSec >= s.startSec &&
      (timeSec < s.endSec || (i === timeline.items.length - 1 && timeSec <= s.endSec + 0.001)));
    // Never trust a supplied shot number as a seek target.
    const pin = { timeSec, xPct, yPct, note: note.trim(), category, severity, shotId: shot?.shotId ?? null };
    unique.set(digest(pin), pin);
  }
  return {
    ok: true, readOnly: true, ...identity, compositionId: comp.id, scope: "composition", revisionId: null,
    decision: patch.decision, annotations: Array.from(unique.values()),
  };
}
