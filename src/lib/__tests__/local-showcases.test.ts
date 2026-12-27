// @vitest-environment node
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { execFileSync } from "node:child_process";
import { ffmpegBin } from "@/lib/ffmpeg-path";
import { NextRequest } from "next/server";
import sharp from "sharp";
import { eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { POST } from "@/app/api/examples/[pack]/route";
import { getAdTemplate } from "@/lib/ad-templates";
import { closeDbForTests, getDb } from "@/lib/db";
import { aiTasks, assets, projects, scripts } from "@/lib/db/schema";
import { exampleScene } from "@/lib/example-scenes";
import { localShowcase } from "@/lib/examples";
import { resolveUploadFilePath } from "@/lib/remote-image";

function clone(pack: string, fields?: (form: FormData) => void) {
  const form = new FormData();
  form.set("locale", "zh");
  form.set("sourcePath", "../../private");
  form.set("projectId", "must-never-be-used");
  fields?.(form);
  return POST(new NextRequest("http://localhost/api/examples/" + pack, { method: "POST", body: form }),
    { params: Promise.resolve({ pack }) });
}

let dir: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "clipforge-local-packs-"));
  vi.stubEnv("APP_DATA_DIR", dir);
  vi.stubGlobal("fetch", vi.fn(() => { throw new Error("Network unavailable"); }));
});
afterEach(() => {
  expect(fetch).not.toHaveBeenCalled();
  expect(getDb().select().from(aiTasks).all()).toHaveLength(0);
  closeDbForTests();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  rmSync(dir, { recursive: true, force: true });
});

describe.each(["saas", "podcast"] as const)("offline %s pack", pack => {
  const sample = localShowcase(pack, "zh");
  const count = pack === "saas" ? 4 : 3;
  const ratio = pack === "saas" ? "16:9" : "9:16";
  it("clones the bundled motion shots into independent projects with no keys or narration", async () => {
    expect(getAdTemplate(sample.id)?.compose).toMatchObject({ bgm: "none", aspectRatio: ratio });
    expect(sample.shots.reduce((n, s) => n + s.duration, 0)).toBe(12);
    expect(localShowcase(pack, "en").shots[0].voiceover).not.toBe(sample.shots[0].voiceover);
    expect(readFileSync("public" + sample.videoUrl).subarray(4, 8).toString()).toBe("ftyp");
    expect(readFileSync("public" + sample.cover).subarray(0, 3).toString("hex")).toBe("ffd8ff");
    const res = await clone(pack);
    expect(res.status).toBe(201);
    const { projectId, scriptId } = await res.json();
    closeDbForTests();
    const db = getDb();
    expect(projectId).not.toBe("must-never-be-used");
    const project = db.select().from(projects).get()!;
    expect(project.productionWorkflow?.filter(s => s.enabled).map(s => s.id)).toEqual(["compose"]);
    expect(project.templateId).toBe(sample.id);
    expect(db.select().from(scripts).get()).toMatchObject({ id: scriptId, shots: sample.shots, selected: true });
    const takes = db.select().from(assets).where(eq(assets.projectId, projectId)).all();
    expect(takes).toHaveLength(count);
    for (const take of takes) {
      expect(take.scriptId).toBe(scriptId);
      const file = "shot-" + take.shotId + ".mp4";
      expect(take.filePath).toBe("/api/files/" + projectId + "/" + file);
      expect(readFileSync(resolveUploadFilePath(take.filePath!)!).equals(readFileSync(join("public", "examples", pack, file)))).toBe(true);
    }
    expect((await (await clone(pack)).json()).projectId).not.toBe(projectId);
  });
  it("places a replacement image on each local card and keeps every edited line", async () => {
    const lines = sample.shots.map((s, i) => "替换 " + i);
    const input = await sharp({ create: { width: 240, height: 160, channels: 3, background: "#ee21a4" } }).png().toBuffer();
    const res = await clone(pack, f => {
      f.set("name", "My <show> & product");
      f.set("image", new Blob([new Uint8Array(input)], { type: "image/png" }), "../../bad.png");
      lines.forEach(line => f.append("caption", line));
    });
    expect(res.status).toBe(201);
    const { scriptId } = await res.json();
    const db = getDb();
    expect(db.select().from(scripts).get()?.shots?.map(s => s.voiceover)).toEqual(lines);
    const takes = db.select().from(assets).where(eq(assets.scriptId, scriptId)).all();
    expect(takes).toHaveLength(count);
    for (const take of takes) {
      const frame = execFileSync(ffmpegBin(), ["-v", "error", "-ss", "1", "-i", resolveUploadFilePath(take.filePath!)!,
        "-frames:v", "1", "-f", "image2pipe", "-vcodec", "png", "pipe:1"], { maxBuffer: 6 * 1024 * 1024 });
      const card = sharp(frame);
      const info = await card.metadata();
      expect([info.width, info.height]).toEqual(pack === "saas" ? [1280, 720] : [720, 1280]);
      const pixel = await card.extract({ left: pack === "saas" ? 900 : 230, top: pack === "saas" ? 317 : 554, width: 1, height: 1 }).raw().toBuffer();
      expect(pixel[0]).toBeGreaterThan(210);
      expect(pixel[1]).toBeLessThan(70);
      expect(pixel[2]).toBeGreaterThan(140);
    }
  }, 45_000);
  it("rejects disguised SVG, incomplete edits and external image strings", async () => {
    expect((await clone(pack, f => f.set("image", new Blob(["<svg/>"], { type: "image/png" })))).status).toBe(400);
    expect((await clone(pack, f => f.append("caption", "one"))).status).toBe(400);
    expect((await clone(pack, f => f.set("image", "https://cdn.example/file.jpg"))).status).toBe(400);
    expect((await clone("unknown")).status).toBe(404);
    expect(getDb().select().from(projects).all()).toHaveLength(0);
    expect(exampleScene(pack, 0, .1, "<script>name", "https://example.org")).not.toMatch(/<script>|example\.org/);
  });
});
