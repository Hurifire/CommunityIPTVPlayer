import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
import {
  parseProbeOutput,
  pickRecommended,
  qualityShort,
  qualitySummary,
  scoreQuality,
} from "./streamQuality.ts";

const fixture = (name: string) =>
  readFileSync(new URL(`./__fixtures__/probe-${name}.txt`, import.meta.url), "utf8");

const i1080 = parseProbeOutput(fixture("i1080"))!;
const p720 = parseProbeOutput(fixture("p720"))!;
const hevc = parseProbeOutput(fixture("hevc"))!;

describe("parseProbeOutput", () => {
  it("reads an interlaced 1080 H.264 stream", () => {
    assert.equal(i1080.videoCodec, "h264");
    assert.equal(i1080.profile, "High");
    assert.equal(i1080.width, 1920);
    assert.equal(i1080.height, 1080);
    assert.equal(i1080.fps, 25);
    assert.equal(i1080.interlaced, true);
    assert.equal(i1080.audioCodec, "aac");
    assert.equal(i1080.durationS, 8.06);
    // (4190 + 69) KiB * 8192 bits / 8.06 s
    assert.equal(i1080.bitrateKbps, Math.round(((4190 + 69) * 8192) / 8.06 / 1000));
  });

  it("reads a progressive 720p50 stream", () => {
    assert.equal(p720.height, 720);
    assert.equal(p720.fps, 50);
    assert.equal(p720.interlaced, false);
  });

  it("reads HEVC without a field order and without audio", () => {
    assert.equal(hevc.videoCodec, "hevc");
    assert.equal(hevc.interlaced, null);
    assert.equal(hevc.audioCodec, undefined);
  });

  it("reads the older 'kB' stats line of ffmpeg 6.1", () => {
    const old = fixture("p720")
      .replace(/\[out#0\/null @ [0-9a-f]+\] /, "")
      .replace(/KiB/g, "kB");
    assert.equal(parseProbeOutput(old)!.bitrateKbps, p720.bitrateKbps);
  });

  it("gives a null bitrate, never NaN, without stats", () => {
    const cut = fixture("p720").split("Press [q]")[0];
    const result = parseProbeOutput(cut)!;
    assert.equal(result.bitrateKbps, null);
    assert.equal(result.durationS, null);
  });

  it("returns null when there is no video stream", () => {
    assert.equal(parseProbeOutput("http://x: Server returned 5XX Server Error reply"), null);
    assert.equal(parseProbeOutput(""), null);
  });
});

describe("scoreQuality", () => {
  it("ranks 720p50 above 1080i, the measured case", () => {
    assert.ok(scoreQuality(p720).score > scoreQuality(i1080).score);
  });

  it("warns about interlacing and phone conversion", () => {
    assert.deepEqual(scoreQuality(i1080).warnings, ["interlaced"]);
    assert.deepEqual(scoreQuality(hevc).warnings, ["converted"]);
    assert.deepEqual(scoreQuality(hevc, { phoneDecodes: () => true }).warnings, []);
    assert.deepEqual(scoreQuality(p720).warnings, []);
  });

  it("treats 1080i better once deinterlaced", () => {
    assert.ok(
      scoreQuality(i1080, { deinterlace: true }).effectiveLines >
        scoreQuality(i1080).effectiveLines,
    );
  });
});

describe("pickRecommended", () => {
  it("picks the best measured version and skips unmeasured ones", () => {
    assert.equal(pickRecommended([i1080, null, p720]), 2);
    assert.equal(pickRecommended([null, null]), null);
  });
});

describe("labels", () => {
  it("formats short and summary labels in Portuguese", () => {
    assert.equal(qualityShort(p720), "720p50");
    assert.equal(qualityShort(i1080), "1080i");
    // Unknown field order: no letter, and no fps glued to the height.
    assert.equal(qualityShort({ ...hevc, fps: 25 }), "1080");
    assert.equal(qualitySummary(p720), "720p · 50 i/s · 3,1 Mb/s");
    assert.equal(qualitySummary(i1080), "1080i · entrelaçado · 4,3 Mb/s");
    assert.equal(qualitySummary(hevc), "1080 · o telemóvel tem de converter");
    const starved = { ...p720, fps: 60, bitrateKbps: 1100 };
    assert.equal(qualitySummary(starved), "720p · 60 i/s · 1,1 Mb/s (débito baixo)");
  });
});
