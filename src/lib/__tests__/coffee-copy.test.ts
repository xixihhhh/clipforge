// @vitest-environment node
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { POST } from "@/app/api/examples/coffee/route";
import { coffeeShowcase, COFFEE_TEMPLATE_ID } from "@/lib/examples";
import { getAdTemplate } from "@/lib/ad-templates";
import { closeDbForTests, getDb } from "@/lib/db";
import { assets, projects, scripts } from "@/lib/db/schema";

const source = readFileSync("public/examples/juicer.png");
const captions = ["My morning", "Slice oranges", "Press the button", "Take it to go"];
function request(image: Blob = new Blob([source], { type: "image/png" }), lines = captions) {
  const form = new FormData();
  form.set("name", "Orange cup");
  form.set("image", image, "../unsafe.png");
  form.set("locale", "en");
  form.set("projectId", "never-reuse-this");
  lines.forEach(line => form.append("caption", line));
  return new NextRequest("http://localhost/api/examples/coffee", { method: "POST", body: form });
}

describe("Coffee showcase copy", () => {
  let dir: string;
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "clipforge-copy-"));
    vi.stubEnv("APP_DATA_DIR", dir);
    vi.stubGlobal("fetch", vi.fn(() => { throw Error("Unexpected external call"); }));
  });
  afterEach(() => {
    closeDbForTests();
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
    rmSync(dir, { recursive: true, force: true });
  });
  it("uses a versioned template and edits only a copy of the four-shot film", async () => {
    const sample = coffeeShowcase("zh");
    expect(getAdTemplate(sample.id)?.compose).toMatchObject({ aspectRatio: "9:16", bgm: "none" });
    expect(sample.videoUrl).toContain("demo-coffee-film.mp4");
    expect(sample.shots.map(s => s.duration)).toEqual([5.208, 3.125, 4.084, 2.583]);
    const result = await POST(request());
    expect(result.status).toBe(201);
    const data = await result.json();
    expect(data.templateId).toBe(COFFEE_TEMPLATE_ID);
    expect(data.projectId).not.toBe("never-reuse-this");
    closeDbForTests();
    const db = getDb();
    expect(db.select().from(projects).get()).toMatchObject({ name: "Orange cup", templateId: sample.id });
    const shotList = db.select().from(scripts).get()!.shots!;
    expect(shotList.map(s => s.voiceover)).toEqual(captions);
    expect(shotList.every(s => s.visualSource === "product_image")).toBe(true);
    expect(db.select().from(assets).all()).toHaveLength(4);
    expect(readFileSync(join(dir, "uploads", data.projectId, "product.png")).equals(source)).toBe(true);
    expect((await (await POST(request())).json()).projectId).not.toBe(data.projectId);
    expect(fetch).not.toHaveBeenCalled();
  });

  it("rejects disguised SVG and incomplete captions without creating a project", async () => {
    expect((await POST(request(new Blob(["<svg/>"], { type: "image/png" })))).status).toBe(400);
    expect((await POST(request(undefined, ["missing"]))).status).toBe(400);
    expect(getDb().select().from(projects).all()).toHaveLength(0);
  });
});
