import { randomUUID } from "node:crypto";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { copyFile, mkdir, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { NextRequest, NextResponse } from "next/server";
import sharp from "sharp";
import { getDb } from "@/lib/db";
import { assets, projects, scripts } from "@/lib/db/schema";
import { apiError } from "@/lib/api-error";
import { exampleScene, type GraphicPack } from "@/lib/example-scenes";
import { ffmpegBin, filterScriptFlag } from "@/lib/ffmpeg-path";
import { localShowcase } from "@/lib/examples";
import { getUploadsDir } from "@/lib/paths";

const LIMIT = 20 * 1024 * 1024;

async function replacement(file: FormDataEntryValue) {
  if (!(file instanceof File) || !file.size || file.size > LIMIT || !["image/png", "image/jpeg", "image/webp"].includes(file.type)) return;
  const bytes = Buffer.from(await file.arrayBuffer());
  if (!(bytes.subarray(0, 8).toString("hex") === "89504e470d0a1a0a" ||
      bytes.subarray(0, 3).toString("hex") === "ffd8ff" ||
      (bytes.subarray(0, 4).toString() === "RIFF" && bytes.subarray(8, 12).toString() === "WEBP"))) return;
  return sharp(bytes, { limitInputPixels: 64_000_000 }).rotate().resize(1400, 1400, {
    fit: "inside", withoutEnlargement: true,
  }).flatten({ background: "white" }).jpeg({ quality: 94 }).toBuffer();
}

/** Composite only the editable regions over the bundled clip. Both the title
 * and the replacement image are already rasterized. No user text in filters. */
async function customizeClip(pack: GraphicPack, index: number, name: string, picture: string | undefined,
  source: string, target: string) {
  const wide = pack === "saas";
  const art = target + ".png", graph = target + ".filter";
  const header = wide ? "crop=450:76:122:44[brand];[0:v][brand]overlay=122:44" :
    "crop=720:146:0:108[brand];[0:v][brand]overlay=0:108";
  // Match the dashboard easing in exampleScene. At t = 0.5 the card is
  // centered, giving us a stable source rectangle to move with the screen.
  const pictureLayer = wide ?
    "crop=572:350:614:166[art];[bg][art]overlay='614+30*pow(max(0,1-t),3)':'166+5*sin(2*PI*t/3)'" :
    "crop=404:404:64:354[art];[bg][art]overlay=64:354";
  const filter = picture ? "[1:v]split[a][b];[a]" + header + "[bg];[b]" + pictureLayer : "[1:v]" + header;
  try {
    await sharp(Buffer.from(exampleScene(pack, index, 0.5, name, picture))).png().toFile(art);
    await writeFile(graph, filter + "[out]");
    await promisify(execFile)(ffmpegBin(), ["-nostdin", "-v", "error", "-i", source, "-i", art,
      await filterScriptFlag(), graph, "-map", "[out]", "-an", "-c:v", "libx264", "-threads", "2",
      "-pix_fmt", "yuv420p", "-crf", "17", "-movflags", "+faststart", target], { timeout: 60_000 });
  } finally {
    await Promise.all([rm(art, { force: true }), rm(graph, { force: true })]);
  }
}

/** Only allowlisted packs, never user-supplied source paths, project IDs or model options. */
export async function POST(req: NextRequest, { params }: { params: Promise<{ pack: string }> }) {
  const { pack } = await params;
  if (pack !== "saas" && pack !== "podcast") return apiError(req, "找不到示例", "Unknown example", 404);
  const invalidImage = () => apiError(req, "请选择 20 MB 以内的 JPG、PNG 或 WebP 图片。", "Choose a JPG, PNG or WebP under 20 MB.");
  if (Number(req.headers.get("content-length")) > LIMIT + 65536) return invalidImage();
  const form = await req.formData().catch(() => null);
  if (!form) return apiError(req, "请检查示例内容", "Check the example inputs");
  const sample = localShowcase(pack, form.get("locale") === "en" ? "en" : "zh");
  const name = form.get("name") ?? sample.productName;
  const captions = form.getAll("caption");
  if (typeof name !== "string" || !name.trim() || name.length > 22 ||
      (captions.length && captions.length !== sample.shots.length) ||
      captions.some(s => typeof s !== "string" || !s.trim() || s.length > 100)) {
    return apiError(req, "请填好名称和每个镜头的字幕。", "Add a name and a caption for every shot.");
  }
  const file = form.get("image");
  const image = file !== null ? await replacement(file).catch(() => null) : null;
  if (file !== null && !image) return invalidImage();
  const picture = image ? "data:image/jpeg;base64," + image.toString("base64") : undefined;
  const customized = Boolean(image) || name.trim() !== sample.productName;
  const projectId = randomUUID(), scriptId = randomUUID();
  const directory = join(getUploadsDir(), projectId);
  const bundle = join(process.cwd(), "public", "examples", pack);
  const fileUrl = (filename: string) => "/api/files/" + projectId + "/" + filename;
  const shots = sample.shots.map((shot, i) => ({
    ...shot, voiceover: String(captions[i] ?? shot.voiceover).trim(),
  }));
  let committed = false;
  try {
    await mkdir(directory, { recursive: true });
    if (image) await writeFile(join(directory, "cover.jpg"), image, { flag: "wx" });
    else await copyFile(join(bundle, "cover.jpg"), join(directory, "cover.jpg"));
    const takes: (typeof assets.$inferInsert)[] = [];
    for (const [i, shot] of shots.entries()) {
      const filename = "shot-" + shot.shotId + ".mp4";
      const path = join(directory, filename);
      if (customized) {
        await customizeClip(pack, i, name.trim(), picture, join(bundle, filename), path);
      } else {
        await copyFile(join(bundle, filename), path);
      }
      takes.push({ projectId, scriptId, shotId: shot.shotId, filePath: fileUrl(filename),
        type: "user_upload" as const, selected: true, status: "done" as const });
    }
    getDb().transaction(tx => {
      tx.insert(projects).values({
        id: projectId, name: name.trim(), templateId: sample.id, productName: name.trim(),
        productCategory: sample.category, productImages: [fileUrl("cover.jpg")], videoMode: "graphic_montage", status: "assets",
        productionWorkflow: [
          { id: "motion", enabled: false, execution: "local", billing: "free", dependsOn: [] },
          { id: "voice", enabled: false, execution: "local", billing: "free", dependsOn: [] },
          { id: "compose", enabled: true, execution: "local", billing: "free", dependsOn: [] },
        ],
      }).run();
      tx.insert(scripts).values({ id: scriptId, projectId, title: name.trim(), selected: true,
        styleType: pack === "saas" ? "comparison" : "interview", totalDuration: sample.totalDuration, shots }).run();
      tx.insert(assets).values(takes).run();
    });
    committed = true;
    return NextResponse.json({ projectId, scriptId, templateId: sample.id, aspectRatio: sample.aspectRatio }, { status: 201 });
  } catch {
    return apiError(req, "示例保存失败，请检查本地素材和磁盘空间。", "Could not save this example. Check the bundled media and disk space.", 500);
  } finally {
    if (!committed) await rm(directory, { recursive: true, force: true });
  }
}
