import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  QUALITY_CACHE_KEY,
  QUALITY_MAX_AGE_MS,
  getCachedQuality,
  qualityKey,
  setCachedQuality,
} from "./qualityCache.ts";
import type { ProbeResult } from "./streamQuality.ts";

function memoryStore() {
  const data = new Map<string, string>();
  return {
    data,
    getItem: (k: string) => data.get(k) ?? null,
    setItem: (k: string, v: string) => void data.set(k, v),
  };
}

const result: ProbeResult = {
  videoCodec: "h264",
  width: 1280,
  height: 720,
  fps: 50,
  interlaced: false,
  bitrateKbps: 3100,
  durationS: 8,
};

const xtream = { streamUrl: "http://srv.example:8080/live/joao/segredo123/4567.ts", xuiId: "4567" };
const m3u = { streamUrl: "http://cdn.example/canal.m3u8?token=segredo123" };

describe("qualityKey", () => {
  it("never contains the credentials", () => {
    assert.equal(qualityKey(xtream), "srv.example:8080|4567");
    assert.ok(!qualityKey(m3u).includes("segredo123"));
    assert.ok(qualityKey(m3u).startsWith("cdn.example|h"));
    const odd = { streamUrl: m3u.streamUrl, xuiId: "http://x/?token=segredo123" };
    assert.ok(!qualityKey(odd).includes("segredo123"));
  });
});

describe("cache", () => {
  it("returns what was stored and nothing for another stream", () => {
    const store = memoryStore();
    setCachedQuality(xtream, result, 1000, store);
    assert.deepEqual(getCachedQuality(xtream, 2000, store)?.result, result);
    assert.equal(getCachedQuality(m3u, 2000, store), null);
    assert.ok(!store.data.get(QUALITY_CACHE_KEY)!.includes("segredo123"));
  });

  it("forgets a measurement older than 7 days", () => {
    const store = memoryStore();
    setCachedQuality(xtream, result, 0, store);
    assert.equal(getCachedQuality(xtream, QUALITY_MAX_AGE_MS + 1, store), null);
  });

  it("survives corrupt storage", () => {
    const store = memoryStore();
    store.setItem(QUALITY_CACHE_KEY, "{not json");
    assert.equal(getCachedQuality(xtream, 0, store), null);
    setCachedQuality(xtream, result, 0, store);
    assert.ok(getCachedQuality(xtream, 0, store));
  });
});
