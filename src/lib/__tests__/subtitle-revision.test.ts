// @vitest-environment node
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { eq } from "drizzle-orm";
import { GET, POST } from "@/app/api/project/[id]/subtitle/route";
import { GET as download } from "@/app/api/output/[...path]/route";
import { POST as draft } from "@/app/api/project/[id]/export-jianying/route";
import { PATCH as patchScript } from "@/app/api/project/[id]/scripts/route";
import { closeDbForTests, getDb } from "@/lib/db";
import { aiTasks, assets, compositions, scripts, projects, type Shot } from "@/lib/db/schema";
import { reviseSubtitles, revisionSubtitleFiles, type CaptionSlot } from "@/lib/subtitle-export";
import { buildClipForgeJianyingDraft, reviseJianyingCaptions } from "@/lib/jianying-export";

const slots: CaptionSlot[] = [
  { shotId: 7, startMs: 0, endMs: 1234, text: "Hello", price: "", source: "video" },
  { shotId: 23, startMs: 1234, endMs: 3300, text: "Coffee", price: "¥59", source: "video" },
  { shotId: 42, startMs: 3300, endMs: 5150, text: "", price: "", source: "image" },
];
const ctx = { params: Promise.resolve({ id: "p" }) };
const request = (body: unknown) => new NextRequest("http://localhost/api/project/p/subtitle", { method: "POST", body: JSON.stringify(body) });
const read = (path: string) => GET(new NextRequest("http://localhost" + path), ctx);
const info = () => read("/api/project/p/subtitle?format=revision&compositionId=original");
const run = (body: object) => POST(request({ compositionId: "original", ...body }), ctx);
const sha256 = (value: string) => createHash("sha256").update(value).digest("hex");

describe("incremental subtitle and draft patches", () => {
  it.each([
    ["Price 59", "", "38.50"], ["仅售５９．００元", "¥59", "￥38.50"],
    ["Now $59", "", "$38.50"], ["原价 1,299.00", "¥1299", "999"], ["59", "¥59.00", "38.50"],
    ["Price was 59", "", "38.50"], ["59", "", "38.50"], ["到手价 59", "", "38.50"],
  ])("blocks a stale price inside %s until both fields agree", (text, price, next) => {
    const initial = [{ ...slots[0], text, price }];
    expect(() => reviseSubtitles(initial, [{ shotId: 7, price: next }])).toThrow("镜头 7 的价格不一致");
    const { slots: revised, diff } = reviseSubtitles(initial, [{ shotId: 7, price: next, text: "Coffee 250 ml" }]);
    expect(diff.changes[0]).toMatchObject({ oldCaption: text, oldPrice: price, newCaption: "Coffee 250 ml", newPrice: next });
    expect(revisionSubtitleFiles(revised).srt).toContain("Coffee 250 ml\n" + next);
  });
  it("allows equivalent prices and catches a later caption-only rollback", () => {
    const { slots: revised } = reviseSubtitles(slots, [{ shotId: 23, text: "Price $38.50", price: "38.5" }]);
    expect(() => reviseSubtitles(revised, [{ shotId: 23, text: "Price 59" }])).toThrow("镜头 23");
    expect(() => reviseSubtitles(revised, [{ shotId: 23, price: "¥59 → ¥38.50" }])).toThrow("镜头 23");
  });
  it("reuses unchanged caption objects, formatted blocks and every unrelated track", () => {
    const { slots: revised, diff } = reviseSubtitles(slots, [{ shotId: 23, price: "¥39" }]);
    expect(revised[0]).toBe(slots[0]);
    expect(diff).toMatchObject({ affectedShotIds: [23], reusableVideoShotIds: [7, 23], reusableImageShotIds: [42],
      changes: [{ oldText: "Coffee\n¥59", newText: "Coffee\n¥39", oldPrice: "¥59", newPrice: "¥39" }],
      estimatedAdditionalModelCost: "$0.00", estimatedAdditionalModelCostUsd: 0, videoGenerationRequests: 0 });
    const prev = revisionSubtitleFiles(slots);
    const after = revisionSubtitleFiles(revised, prev.blocks, new Set(diff.affectedShotIds));
    expect(after.blocks[0]).toBe(prev.blocks[0]);
    expect(after.blocks[1]).not.toBe(prev.blocks[1]);
    const base = buildClipForgeJianyingDraft({
      draftName: "Test", clips: [{ path: "clip.mp4", durationSec: 5.15 }],
      voiceovers: [{ path: "voice.wav", startSec: 0, durationSec: 2 }],
      bgm: { path: "music.wav", ducking: { enabled: true } },
      captions: slots.map(s => ({ id: "caption-" + s.shotId, startSec: s.startMs / 1000, endSec: s.endMs / 1000, text: s.text })),
    });
    const revisedDraft = reviseJianyingCaptions(base, [revised[1]]);
    expect(revisedDraft.draftContent.materials.videos).toBe(base.draftContent.materials.videos);
    expect(revisedDraft.draftContent.materials.audios).toBe(base.draftContent.materials.audios);
    expect(revisedDraft.draftContent.materials.texts[0]).toBe(base.draftContent.materials.texts[0]);
    for (const [i, track] of base.draftContent.tracks.entries()) {
      if (track.type !== "text") expect(revisedDraft.draftContent.tracks[i]).toBe(track);
      else expect(revisedDraft.draftContent.tracks[i].segments[0]).toBe(track.segments[0]);
    }
    expect(revisedDraft.draftContent.materials.texts[1].base_content).toBe("Coffee\n¥39");
    expect(reviseJianyingCaptions(base, [])).toBe(base);
  });
  it("deletes and inserts without shifting later timecodes or interpreting WebVTT markup", () => {
    const before = revisionSubtitleFiles(slots);
    const { slots: after, diff } = reviseSubtitles(slots, [{ shotId: 42, text: "<1 & 2>" }, { shotId: 7, text: "" }]);
    const output = revisionSubtitleFiles(after, before.blocks, new Set(diff.affectedShotIds));
    expect(output.srt).toContain("1\n00:00:01,234 --> 00:00:03,300\nCoffee\n¥59");
    expect(output.blocks[0]).toBe(before.blocks[1]);
    expect(output.vtt).toContain("2\n00:00:03.300 --> 00:00:05.150\n&lt;1 &amp; 2&gt;");
  });
});

describe("caption revision routes", () => {
  let dir: string;
  let project: string;
  const original: Shot[] = slots.map(({ shotId, text, price }) => ({
    shotId, voiceover: text, duration: 2, type: "demo", visualSource: "user_upload", transition: "direct_concat",
    camera: "static", description: "demo", ...(price && { textOverlay: { text: price, style: "price" as const } }),
  }));
  const sidecar = { boundaries: [1.234, 3.3], total: 5.15, shotIds: [7, 23, 42],
    captionSources: slots.map(s => ({ ...s, scriptText: s.text, assetId: "take-" + s.shotId })) };
  const disk = (id: string, name: string) => readFileSync(join(project, "captions-" + id, name), "utf8");
  beforeEach(() => {
    vi.stubGlobal("fetch", vi.fn(() => { throw new Error("No external request or render allowed"); }));
    dir = mkdtempSync(join(tmpdir(), "cf-revise-"));
    vi.stubEnv("APP_DATA_DIR", dir);
    project = join(dir, "output", "p");
    mkdirSync(project, { recursive: true });
    mkdirSync(join(dir, "uploads", "p"), { recursive: true });
    const db = getDb();
    db.insert(projects).values({ id: "p", name: "Shot test" }).run();
    db.insert(scripts).values({ projectId: "p", id: "s", styleType: "custom", shots: original }).run();
    db.insert(scripts).values({ projectId: "p", id: "new", styleType: "custom", version: 2, selected: true,
      shots: [{ ...original[0], voiceover: "wrong version" }] }).run();
    const path = join(project, "final.mp4");
    writeFileSync(path, "immutable source");
    writeFileSync(path + ".timeline.json", JSON.stringify(sidecar));
    db.insert(compositions).values({ id: "original", projectId: "p", scriptId: "s", status: "done", outputPath: path, duration: 5150 }).run();
    for (const slot of slots) {
      const name = slot.shotId + (slot.source === "image" ? ".jpg" : ".mp4");
      writeFileSync(join(dir, "uploads", "p", name), "original");
      db.insert(assets).values({ projectId: "p", scriptId: "s", id: "take-" + slot.shotId, shotId: slot.shotId,
        filePath: "/api/files/p/" + name, type: "user_upload", status: "done", selected: false }).run();
    }
  });
  afterEach(() => {
    closeDbForTests();
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
    rmSync(dir, { recursive: true, force: true });
  });
  it("reuses original takes, follows rendered cuts and ships six portable files per revision", async () => {
    const { sourceKey, slots: before } = await (await info()).json();
    expect(before).toEqual(slots);
    const edits = [{ shotId: 23, price: "¥39" }];
    const preview = await (await run({ edits, dryRun: true })).json();
    expect(preview.revisionDiff.affectedShotIds).toEqual([23]);
    expect(readdirSync(project)).toHaveLength(2);
    const one = await (await run({ sourceKey, edits })).json();
    expect(one.revisionDiff).toMatchObject({ scriptId: "s", compositionId: "original", timing: "rendered", affectedShotIds: [23] });
    expect(JSON.parse(disk(one.revisionId, "revision-diff.json"))).toEqual(one.revisionDiff);
    expect(disk(one.revisionId, "subtitles.srt")).toContain("00:00:01,234 --> 00:00:03,300\nCoffee\n¥39");
    const d1 = JSON.parse(disk(one.revisionId, "draft_content.json"));
    expect(d1.materials.videos[0].path).toBe("media/" + sha256("original") + "/7.mp4");
    expect(d1.id).toBe(one.revisionId);
    expect(one.revisionDiff).toMatchObject({
      revisionId: one.revisionId, scope: "caption-revision", manualVerificationRequired: true,
      unchangedMediaTracks: ["originalMP4", "voiceover", "burnedInText"], priceCheckShotIds: [23],
      approvalInherited: false, newRenderAndReviewRequired: true, mediaIncluded: false,
      sourceMediaSha256: sha256("immutable source"), relinkManifest: "relink-manifest.json",
    });
    const manifest = JSON.parse(disk(one.revisionId, "relink-manifest.json"));
    expect(manifest).toMatchObject({ revisionId: one.revisionId, compositionId: "original", mediaIncluded: false });
    expect(manifest.media).toHaveLength(3);
    const meta = JSON.parse(disk(one.revisionId, "draft_meta_info.json"));
    expect(meta.draft_id).toBe(one.revisionId);
    for (const [i, entry] of manifest.media.entries()) {
      const fileName = slots[i].shotId + (i === 2 ? ".jpg" : ".mp4");
      expect(entry).toMatchObject({ fileName, materialId: d1.materials.videos[i].id, sha256: sha256("original"),
        relativePath: d1.materials.videos[i].path, bytes: 8 });
      expect(entry.relativePath).toBe(meta.draft_materials[0].value[i].file_Path);
    }
    expect(d1.materials.videos[2].type).toBe("photo");
    expect(d1.tracks[1].segments[1].target_timerange).toEqual({ start: 1234000, duration: 2066000 });
    closeDbForTests();
    const second = await draft(request({ compositionId: "original", sourceKey, baseRevisionId: one.revisionId,
      edits: [{ shotId: 7, text: "Today" }, { shotId: 42, text: "Bye" }] }), ctx);
    const two = await second.json();
    expect(two.revisionDiff.affectedShotIds).toEqual([7, 42]);
    const d2 = JSON.parse(disk(two.revisionId, "draft_content.json"));
    expect(two.revisionDiff.baseRevisionId).toBe(one.revisionId);
    expect(d2.id).not.toBe(d1.id);
    expect(d2.materials.texts[1]).toEqual(d1.materials.texts[1]);
    expect(d2.tracks[0]).toEqual(d1.tracks[0]);
    expect(disk(two.revisionId, "subtitles.vtt")).toContain("Coffee\n¥39");
    expect(disk(one.revisionId, "subtitles.vtt")).not.toContain("Today");
    expect(getDb().select().from(scripts).where(eq(scripts.id, "s")).get()?.shots).toEqual(original);
    expect(getDb().select().from(compositions).all()).toHaveLength(1);
    expect(getDb().select().from(aiTasks).all()).toHaveLength(0);
    expect(readFileSync(join(project, "final.mp4"), "utf8")).toBe("immutable source");
    const zip = await read(two.downloadUrl);
    expect(zip.headers.get("content-type")).toBe("application/zip");
    const bytes = Buffer.from(await zip.arrayBuffer());
    expect(bytes.readUInt32LE(0)).toBe(0x04034b50);
    expect(Object.keys(two.files)).toHaveLength(6);
    for (const key of Object.keys(two.files)) {
      expect(bytes.includes(key)).toBe(true);
      expect(bytes.includes(disk(two.revisionId, key))).toBe(true);
    }
    expect(bytes.includes(dir)).toBe(false);
    expect(bytes.toString()).not.toMatch(/\/Users\/|\/home\/|\/tmp\/|[A-Z]:[\\/]|\.\.\//i);
    expect(bytes.includes("caption-state.json")).toBe(false);
    expect(bytes.includes("immutable source")).toBe(false);
    expect(fetch).not.toHaveBeenCalled();
  });
  it("detects existing script edits and rejects stale previews and unrelated IDs", async () => {
    const { sourceKey } = await (await info()).json();
    await patchScript(request({ scriptId: "s", shotTexts: [{ shotId: 7, voiceover: "Hello again" }] }), ctx);
    expect((await run({ sourceKey, edits: [] })).status).toBe(409);
    const fresh = await (await run({ edits: [] })).json();
    expect(fresh.revisionDiff.changes).toMatchObject([{ shotId: 7, oldText: "Hello", newText: "Hello again" }]);
    expect((await run({ compositionId: "wrong", edits: [] })).status).toBe(404);
    expect((await run({ scriptId: "new", edits: [] })).status).toBe(409);
    expect((await run({ baseRevisionId: "../wrong", edits: [] })).status).toBe(400);
    expect((await read(fresh.downloadUrl.replace("original", "wrong"))).status).toBe(409);
    writeFileSync(join(project, "final.mp4"), "replaced video");
    expect((await run({ baseRevisionId: fresh.revisionId, edits: [] })).status).toBe(409);
  });
  it("links the finished audio mix once without recreating speech or background music", async () => {
    writeFileSync(join(project, "final.mp4.timeline.json"), JSON.stringify({ ...sidecar, audioTracks: [{ role: "dialogue" }, { role: "bgm" }] }));
    const result = await (await run({ edits: [{ shotId: 7, text: "New caption" }] })).json();
    const content = JSON.parse(disk(result.revisionId, "draft_content.json"));
    const path = "media/" + sha256("immutable source") + "/final.mp4";
    expect(content.materials.audios).toMatchObject([{ id: "original-mix", path, duration: 5150000 }]);
    const manifest = JSON.parse(disk(result.revisionId, "relink-manifest.json"));
    expect(manifest.media.at(-1)).toMatchObject({ materialId: "original-mix", fileName: "final.mp4", relativePath: path,
      bytes: 16, sha256: sha256("immutable source") });
    expect(JSON.parse(disk(result.revisionId, "draft_meta_info.json")).draft_materials[1].value[0].file_Path).toBe(path);
    expect(content.tracks[0].segments.every((s: { volume: number }) => s.volume === 0)).toBe(true);
    expect(fetch).not.toHaveBeenCalled();
  });
  it("keeps variant copy and omits dropped shots; falls back to a timed composition slice on missing takes", async () => {
    writeFileSync(join(project, "final.mp4.timeline.json"), JSON.stringify({ ...sidecar, boundaries: [1.25], shotIds: [7, 23],
      captionSources: [{ ...sidecar.captionSources[0], text: "B variant" }, sidecar.captionSources[1]] }));
    rmSync(join(dir, "uploads", "p", "23.mp4"));
    const data = await (await run({ edits: [{ shotId: 23, text: "New" }] })).json();
    expect(data.revisionDiff.compositionFallbackShotIds).toEqual([23]);
    expect(data.slots[0].text).toBe("B variant");
    const saved = JSON.parse(disk(data.revisionId, "draft_content.json"));
    expect(saved.tracks[0].segments[1].source_timerange.start).toBe(1250000);
    expect(JSON.parse(disk(data.revisionId, "relink-manifest.json")).media[1]).toMatchObject({
      shotId: 23, role: "composition", fileName: "final.mp4", sha256: sha256("immutable source"),
    });
    expect((await run({ edits: [{ shotId: 42, text: "omitted" }] })).status).toBe(400);
  });
  it("rejects a stale caption in preview, export and follow-up edits without billing", async () => {
    writeFileSync(join(project, "final.mp4.timeline.json"), JSON.stringify({ ...sidecar,
      captionSources: sidecar.captionSources.map(s => s.shotId === 23 ? { ...s, text: "Price 59" } : s) }));
    const edits = [{ shotId: 23, price: "38.50" }];
    for (const dryRun of [true, false]) {
      const invalid = await run({ edits, dryRun });
      expect(invalid.status).toBe(400);
      expect((await invalid.json()).error).toContain("镜头 23");
    }
    expect(readdirSync(project)).toHaveLength(2);
    const result = await (await run({ edits: [{ ...edits[0], text: "Price 38.50" }] })).json();
    expect(result.revisionDiff.changes).toMatchObject([{ oldCaption: "Price 59", oldPrice: "¥59",
      newCaption: "Price 38.50", newPrice: "38.50" }]);
    for (const name of ["subtitles.srt", "subtitles.vtt", "draft_content.json", "draft_meta_info.json"]) {
      const text = disk(result.revisionId, name);
      expect(text).toContain("Price 38.50");
      expect(text).not.toMatch(/Price 59|¥59/);
    }
    expect((await run({ baseRevisionId: result.revisionId, edits: [{ shotId: 23, price: "¥29" }] })).status).toBe(400);
    expect(getDb().select().from(aiTasks).all()).toHaveLength(0);
    expect(fetch).not.toHaveBeenCalled();
  });
  it("distinguishes sources with the same name and excludes host paths from project names", async () => {
    const db = getDb();
    db.update(projects).set({ name: "C:\\Users\\someone\\Project /Users/private/clip" }).run();
    mkdirSync(join(dir, "uploads", "p", "second"));
    writeFileSync(join(dir, "uploads", "p", "second", "7.mp4"), "different");
    db.update(assets).set({ filePath: "/api/files/p/second/7.mp4" }).where(eq(assets.id, "take-23")).run();
    const result = await (await run({ edits: [] })).json();
    const { media } = JSON.parse(disk(result.revisionId, "relink-manifest.json"));
    expect(media[0].fileName).toBe(media[1].fileName);
    expect(media[0].relativePath).not.toBe(media[1].relativePath);
    expect(media[1].sha256).toBe(sha256("different"));
    const zip = Buffer.from(await (await read(result.downloadUrl)).arrayBuffer());
    expect(zip.includes("Users")).toBe(false);
    expect(zip.includes(dir)).toBe(false);
  });
  it("does not redistribute pre-migration or mismatched draft files", async () => {
    const first = await (await run({ edits: [] })).json();
    const folder = join(project, "captions-" + first.revisionId);
    const direct = (name: string) => download(new NextRequest("http://localhost" + first.files["draft_content.json"]),
      { params: Promise.resolve({ path: ["p", "captions-" + first.revisionId, name] }) });
    for (const name of Object.keys(first.files)) {
      const file = await direct(name);
      expect(file.status).toBe(200);
      expect(await file.text()).toBe(disk(first.revisionId, name));
    }
    expect((await direct("caption-state.json")).status).toBe(409);
    writeFileSync(join(folder, "draft_content.json"), JSON.stringify({ path: "/Users/private/clip.mp4" }));
    expect((await read(first.downloadUrl)).status).toBe(409);
    expect((await direct("draft_content.json")).status).toBe(409);
    const state = JSON.parse(disk(first.revisionId, "caption-state.json"));
    delete state.fileDigests;
    delete state.revisionId;
    writeFileSync(join(folder, "caption-state.json"), JSON.stringify(state));
    expect((await read(first.downloadUrl)).status).toBe(409);
    expect((await direct("draft_meta_info.json")).status).toBe(409);
  });
  it.each([
    { edits: [{ shotId: 7, text: "C:\\Users\\private\\clip.mov" }] },
    { edits: [{ shotId: 7, price: "/Users/private/source.mp4" }] },
    { edits: [{ shotId: 7, text: "\\\\workstation\\share\\media" }] },
    { edits: [{ shotId: 99, price: "10" }] }, { edits: [{ shotId: 7, text: "one" }, { shotId: 7, text: "two" }] },
    { edits: [{ shotId: 7, text: "x", duration: 3 }] }, { edits: [{ shotId: 7, price: 3 }] },
    { edits: [{ shotId: 7, price: "3" }], outputDir: "../" },
  ])("rejects invalid edits without work or billing", async body => {
    expect((await run(body)).status).toBe(400);
    expect(readdirSync(project)).toHaveLength(2);
    expect(fetch).not.toHaveBeenCalled();
  });
});
