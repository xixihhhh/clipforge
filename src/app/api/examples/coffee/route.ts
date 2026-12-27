import { randomUUID } from "node:crypto";
import { mkdir, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { NextRequest, NextResponse } from "next/server";
import { getDb } from "@/lib/db";
import { assets, projects, scripts } from "@/lib/db/schema";
import { apiError } from "@/lib/api-error";
import { coffeeShowcase } from "@/lib/examples";
import { getUploadsDir } from "@/lib/paths";
import { probeMedia } from "@/lib/media-probe";

const LIMIT = 20 * 1024 * 1024;

function imageExtension(bytes: Buffer) {
  if (bytes.subarray(0, 8).toString("hex") === "89504e470d0a1a0a") return "png";
  if (bytes.subarray(0, 3).toString("hex") === "ffd8ff") return "jpg";
  if (bytes.subarray(0, 4).toString() === "RIFF" && bytes.subarray(8, 12).toString() === "WEBP") return "webp";
}

/** The client supplies one owned image and four captions, never a source path, model or project ID. */
export async function POST(req: NextRequest) {
  const invalid = () => apiError(req, "请选择一张 20 MB 以内的 JPG、PNG 或 WebP 图片。", "Choose a JPG, PNG or WebP image under 20 MB.");
  if (Number(req.headers.get("content-length")) > LIMIT + 65536) return invalid();
  const form = await req.formData().catch(() => null);
  const file = form?.get("image");
  if (!(file instanceof File) || !file.size || file.size > LIMIT || !["image/png", "image/jpeg", "image/webp"].includes(file.type)) return invalid();
  const bytes = Buffer.from(await file.arrayBuffer());
  const ext = imageExtension(bytes);
  if (!ext) return invalid();
  const zh = form?.get("locale") !== "en";
  const sample = coffeeShowcase(zh ? "zh" : "en");
  const name = form?.get("name");
  const captions = form?.getAll("caption");
  if (typeof name !== "string" || !name.trim() || name.length > 80 || captions?.length !== sample.shots.length ||
    captions.some(text => typeof text !== "string" || !text.trim() || text.length > 100)) {
    return apiError(req, "请填写商品名和四句字幕。", "Add the product name and all four captions.");
  }
  const projectId = randomUUID();
  const scriptId = randomUUID();
  const directory = join(getUploadsDir(), projectId);
  const filePath = `/api/files/${projectId}/product.${ext}`;
  const path = join(directory, "product." + ext);
  let saved = false;
  try {
    await mkdir(directory, { recursive: true });
    await writeFile(path, bytes, { flag: "wx" });
    const info = await probeMedia(path).catch(() => null);
    if (!info?.width || !info.height || info.width * info.height > 64_000_000) return invalid();
    const stages = zh ? ["开场", "使用过程", "细节", "包装"] : ["Opening", "In use", "Detail", "Packaging"];
    const shots = sample.shots.map((shot, i) => ({
      ...shot, description: name.trim() + " · " + stages[i], voiceover: String(captions[i]).trim(),
    }));
    getDb().transaction(tx => {
      tx.insert(projects).values({
        id: projectId, name: name.trim(), templateId: sample.id, productName: name.trim(),
        productImages: [filePath], videoMode: "product_closeup", status: "assets",
      }).run();
      tx.insert(scripts).values({
        id: scriptId, projectId, title: name.trim(), selected: true, styleType: "talking_head",
        totalDuration: sample.totalDuration, shots,
      }).run();
      tx.insert(assets).values(shots.map(({ shotId }) => ({
        projectId, scriptId, shotId, type: "product_image" as const, filePath, selected: true, status: "done" as const,
      }))).run();
    });
    saved = true;
    return NextResponse.json({ projectId, scriptId, templateId: sample.id }, { status: 201 });
  } catch {
    return apiError(req, "无法保存副本，请检查磁盘空间。", "Could not save a copy. Check available disk space.", 500);
  } finally {
    if (!saved) await rm(directory, { recursive: true, force: true });
  }
}
