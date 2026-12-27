// Node 24 · regenerate the original silent media bundled with /examples/showcase.
// No network, provider key or stock footage. Run from the repository root.
import { execFileSync, spawn } from "node:child_process";
import { once } from "node:events";
import { mkdir, writeFile, rm } from "node:fs/promises";
import { join } from "node:path";
import sharp from "sharp";
import { exampleScene } from "../src/lib/example-scenes.ts";
import { localShowcase } from "../src/lib/examples.ts";

const binary = process.env.FFMPEG_PATH || "ffmpeg";
const fps = 30;
for (const pack of ["saas", "podcast"]) {
  const sample = localShowcase(pack, "en");
  const size = pack === "saas" ? "1280x720" : "720x1280";
  const dir = join("public", "examples", pack);
  await mkdir(dir, { recursive: true });
  const names = [];
  for (const [i, shot] of sample.shots.entries()) {
    const file = "shot-" + shot.shotId + ".mp4";
    names.push(file);
    const job = spawn(binary, ["-y", "-v", "error", "-f", "rawvideo", "-pix_fmt", "rgb24", "-s", size,
      "-r", String(fps), "-i", "pipe:0", "-an", "-c:v", "libx264", "-threads", "3", "-crf", "17",
      "-pix_fmt", "yuv420p", "-movflags", "+faststart", join(dir, file)], { stdio: ["pipe", "ignore", "inherit"] });
    const finished = once(job, "close");
    try {
      for (let f = 0; f < shot.duration * fps; f++) {
        const svg = exampleScene(pack, i, f / (shot.duration * fps), sample.productName);
        const canvas = sharp(Buffer.from(svg)).removeAlpha();
        if (!i && f === fps) await canvas.clone().jpeg({ quality: 94 }).toFile(join(dir, "cover.jpg"));
        if (!job.stdin.write(await canvas.raw().toBuffer())) await once(job.stdin, "drain");
      }
    } finally {
      job.stdin.end();
    }
    const [code] = await finished;
    if (code !== 0) throw new Error("Could not render " + file);
  }
  const list = join(dir, "shots.txt");
  try {
    await writeFile(list, names.map(f => "file '" + f + "'\n").join(""));
    execFileSync(binary, ["-v", "error", "-y", "-f", "concat", "-safe", "1", "-i", list, "-c", "copy", "-movflags", "+faststart", join(dir, "demo.mp4")]);
  } finally {
    await rm(list, { force: true });
  }
}
