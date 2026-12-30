// @vitest-environment jsdom
import { createHash, randomUUID } from "node:crypto";
import { mkdtemp, readFile, rm, writeFile, mkdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { describe, expect, it } from "vitest";
import {
  buildNleBundle,
  framesToFcpxmlTime,
  hasLeakedHostPath,
  resolveNleTimebase,
  sanitizePortableFileName,
} from "@/lib/nle-export";
import { verifyRelink } from "../../../mcp/relink-verify.mjs";

describe("nle-export OTIO / FCPXML 1.10 / Premiere xmeml v4", () => {
  it("keeps zero frame drift across integer and NTSC fractional frame rates", () => {
    for (const fps of [23.976, 24, 25, 29.97, 30, 59.94, 60]) {
      const bundle = buildNleBundle({
        projectName: `Drift Check ${fps}`,
        fps,
        width: 1080,
        height: 1920,
        portable: true,
        clips: [
          { shotId: 1, name: "Shot 1", path: "/Users/alice/raw/shot1.mp4", durationSec: 2.5, sourceStartSec: 0.5 },
          { shotId: 2, name: "Shot 2", path: "C:\\Users\\bob\\shot2.mp4", durationSec: 3.0 },
          { shotId: 3, name: "Shot 3", path: "../../../etc/passwd/shot3.mp4", durationSec: 4.5 },
        ],
        audioClips: [
          { name: "Voiceover", role: "dialogue", path: "/tmp/voice.wav", startSec: 0, durationSec: 10 },
          { name: "BGM", role: "music", path: "/var/bgm/track.mp3", startSec: 0, durationSec: 10, volumeDb: -16 },
        ],
        captions: [
          { startSec: 0, endSec: 2.5, text: "第一镜开场钩子 & <高亮>" },
          { startSec: 2.5, endSec: 5.5, text: "第二镜核心卖点" },
        ],
        markers: [{ timeSec: 2.5, name: "Beat Cut 1", comment: "Switch angle" }],
        exportedAt: "2026-12-30T00:00:00.000Z",
      });

      // Verify exact integer frame continuity across clips
      const clips = bundle.timeline.clips;
      expect(clips[0].timelineStartFrame).toBe(0);
      expect(clips[1].timelineStartFrame).toBe(clips[0].durationFrames);
      expect(clips[2].timelineStartFrame).toBe(clips[0].durationFrames + clips[1].durationFrames);
      expect(bundle.timeline.totalFrames).toBe(
        clips[0].durationFrames + clips[1].durationFrames + clips[2].durationFrames,
      );

      // Verify OTIO 0.18 schema & zero frame drift
      const otio = JSON.parse(bundle.documents.otio.content);
      expect(otio.OTIO_SCHEMA).toBe("Timeline.1");
      expect(otio.metadata.clipforge.otioCompatVersion).toBe("0.18");
      expect(otio.metadata.clipforge.totalFrames).toBe(bundle.timeline.totalFrames);
      const videoTrack = otio.tracks.children.find((t: { kind: string; name: string }) => t.kind === "Video" && t.name.startsWith("V1"));
      const otioFrameSum = videoTrack.children.reduce(
        (sum: number, c: { source_range: { duration: { value: number } } }) => sum + c.source_range.duration.value,
        0,
      );
      expect(otioFrameSum).toBe(bundle.timeline.totalFrames);

      // Verify FCPXML 1.10 header, version, exact rational duration & XML escaping
      const fcpxml = bundle.documents.fcpxml.content;
      expect(fcpxml).toContain('<!DOCTYPE fcpxml>');
      expect(fcpxml).toContain('<fcpxml version="1.10">');
      expect(fcpxml).toContain(`duration="${framesToFcpxmlTime(bundle.timeline.totalFrames, bundle.timeline.timebase)}"`);
      expect(fcpxml).toContain("&amp; &lt;高亮&gt;");

      // Verify Premiere xmeml v4 header, timebase, ntsc, and exact clip <start>/<end>
      const xmeml = bundle.documents.xmeml.content;
      expect(xmeml).toContain("<!DOCTYPE xmeml>");
      expect(xmeml).toContain('<xmeml version="4">');
      expect(xmeml).toContain(`<duration>${bundle.timeline.totalFrames}</duration>`);
      expect(xmeml).toContain(`<timebase>${bundle.timeline.timebase.timebase}</timebase>`);
      expect(xmeml).toContain(`<ntsc>${bundle.timeline.timebase.ntsc ? "TRUE" : "FALSE"}</ntsc>`);
      expect(xmeml).toContain(`<start>${clips[1].timelineStartFrame}</start>`);
      expect(xmeml).toContain(`<end>${clips[1].timelineStartFrame + clips[1].durationFrames}</end>`);

      // Real XML parser validation for FCPXML 1.10 and Premiere xmeml v4
      const parser = new DOMParser();
      const fcpxmlDoc = parser.parseFromString(fcpxml, "application/xml");
      expect(fcpxmlDoc.querySelector("parsererror")).toBeNull();
      expect(fcpxmlDoc.documentElement.tagName).toBe("fcpxml");
      expect(fcpxmlDoc.documentElement.getAttribute("version")).toBe("1.10");
      expect(fcpxmlDoc.querySelectorAll("spine > asset-clip")).toHaveLength(3);
      expect(fcpxmlDoc.querySelectorAll("title")).toHaveLength(2);
      expect(fcpxmlDoc.querySelectorAll("marker")).toHaveLength(1);

      const xmemlDoc = parser.parseFromString(xmeml, "application/xml");
      expect(xmemlDoc.querySelector("parsererror")).toBeNull();
      expect(xmemlDoc.documentElement.tagName).toBe("xmeml");
      expect(xmemlDoc.documentElement.getAttribute("version")).toBe("4");
      expect(xmemlDoc.querySelectorAll("video > track > clipitem")).toHaveLength(3);
      expect(xmemlDoc.querySelectorAll("audio > track")).toHaveLength(3);

      // Zero host paths leaked in any format
      expect(hasLeakedHostPath(bundle.documents.otio.content)).toBe(false);
      expect(hasLeakedHostPath(fcpxml)).toBe(false);
      expect(hasLeakedHostPath(xmeml)).toBe(false);
      expect(otio.tracks.children[0].children[0].media_references.DEFAULT_MEDIA.target_url).toBe("media/shot1.mp4");
    }
  });

  it("sanitizes unsafe filenames, traversal segments, and Windows reserved names", () => {
    expect(sanitizePortableFileName("../../secret/clip.mp4")).toBe("clip.mp4");
    expect(sanitizePortableFileName("file:///Users/mike/My Video (1).mp4")).toBe("My Video (1).mp4");
    expect(sanitizePortableFileName("C:\\Users\\mike\\CON.mp4")).toBe("_CON.mp4");
    expect(resolveNleTimebase(29.97)).toMatchObject({ timebase: 30, ntsc: true, frameDurationNum: 1001, frameDurationDen: 30000 });
    expect(framesToFcpxmlTime(30, resolveNleTimebase(30))).toBe("1s");
    expect(framesToFcpxmlTime(1, resolveNleTimebase(29.97))).toBe("1001/30000s");
  });

  it("produces a portable NLE relink package that passes offline relink-verify.mjs and catches tampering", async () => {
    const workDir = await mkdtemp(join(tmpdir(), "clipforge-nle-verify-"));
    try {
      const mediaBytes = Buffer.from("fake-mp4-content-deterministic-payload");
      const mediaSha = createHash("sha256").update(mediaBytes).digest("hex");
      const relMediaPath = `media/${mediaSha}/shot-1.mp4`;

      const bundle = buildNleBundle({
        projectName: "Portable Demo",
        fps: 30,
        width: 1080,
        height: 1920,
        portable: true,
        clips: [
          {
            id: "shot-1",
            shotId: 1,
            name: "Shot 1",
            path: "/Users/secret/shot-1.mp4",
            relativePath: relMediaPath,
            fileName: "shot-1.mp4",
            durationSec: 3,
            sha256: mediaSha,
            bytes: mediaBytes.length,
          },
        ],
        captions: [{ startSec: 0, endSec: 3, text: "Hello portable NLE" }],
      });

      const pkgDir = join(workDir, "pkg");
      const extMediaDir = join(workDir, "originals");
      await mkdir(pkgDir, { recursive: true });
      await mkdir(join(extMediaDir, mediaSha), { recursive: true });
      await writeFile(join(extMediaDir, mediaSha, "shot-1.mp4"), mediaBytes);

      const verifierCode = await readFile(resolve(process.cwd(), "mcp/relink-verify.mjs"), "utf8");
      const files = [
        bundle.documents.otio.fileName,
        bundle.documents.fcpxml.fileName,
        bundle.documents.xmeml.fileName,
        "subtitles.srt",
        "subtitles.vtt",
      ];
      const checksums: Record<string, string> = {};
      const save = async (name: string, content: string) => {
        checksums[name] = createHash("sha256").update(content, "utf8").digest("hex");
        await writeFile(join(pkgDir, name), content, "utf8");
      };
      await save(bundle.documents.otio.fileName, bundle.documents.otio.content);
      await save(bundle.documents.fcpxml.fileName, bundle.documents.fcpxml.content);
      await save(bundle.documents.xmeml.fileName, bundle.documents.xmeml.content);
      await save("subtitles.srt", bundle.subtitles.srt);
      await save("subtitles.vtt", bundle.subtitles.vtt);
      await save("relink-verify.mjs", verifierCode);

      const manifest = {
        schema: "clipforge.nle-relink-manifest.v1",
        packageId: randomUUID(),
        projectId: "proj-1",
        formats: ["otio", "fcpxml", "xmeml"],
        fps: 30,
        totalFrames: bundle.timeline.totalFrames,
        durationSec: bundle.timeline.durationSec,
        portable: true,
        mediaIncluded: false,
        files,
        media: [
          {
            materialId: "shot-1",
            role: "video",
            fileName: "shot-1.mp4",
            relativePath: relMediaPath,
            sha256: mediaSha,
            bytes: mediaBytes.length,
          },
        ],
        checksums,
      };
      await writeFile(join(pkgDir, "relink-manifest.json"), JSON.stringify(manifest, null, 2), "utf8");

      // Valid package with external mediaDir passes cleanly
      const okResult = await verifyRelink({ packageDir: pkgDir, mediaDir: extMediaDir });
      expect(okResult.ok).toBe(true);
      expect(okResult.exitCode).toBe(0);
      expect(okResult.errors).toEqual([]);
      expect(okResult.media[0].status).toBe("matched");

      // Missing external media fails cleanly
      const missingResult = await verifyRelink({ packageDir: pkgDir });
      expect(missingResult.ok).toBe(false);
      expect(missingResult.errors).toContain("missing_media");

      // Tampering an OTIO document triggers checksum failure
      await writeFile(join(pkgDir, bundle.documents.otio.fileName), bundle.documents.otio.content + " ", "utf8");
      const tamperedResult = await verifyRelink({ packageDir: pkgDir, mediaDir: extMediaDir });
      expect(tamperedResult.ok).toBe(false);
      expect(tamperedResult.errors).toContain("document_digest_mismatch");
    } finally {
      await rm(workDir, { recursive: true, force: true });
    }
  });
});
