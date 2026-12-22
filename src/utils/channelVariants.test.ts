import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { PlaylistItem } from "../types/models.ts";
import { groupChannelVariants, parseVariantName } from "./channelVariants.ts";

function item(title: string, groupTitle = "PORTUGAL", id = title): PlaylistItem {
  return {
    id,
    sourceId: id,
    playlistId: "p",
    displayName: title,
    title,
    url: `http://h/${id}`,
    streamUrl: `http://h/${id}`,
    groupTitle,
    kind: "live",
    rawAttributes: {},
    duration: null,
    section: "live",
    metadata: {},
  };
}

describe("parseVariantName", () => {
  it("reads bracketed tags", () => {
    assert.deepEqual(parseVariantName("BTV [FHD]"), { base: "BTV", key: "btv", variant: "FHD" });
    assert.equal(parseVariantName("DAZN 1 [HD]").variant, "HD");
    assert.equal(parseVariantName("BTV [HEVC]").variant, "HEVC");
    assert.equal(parseVariantName("SPORT TV 1 [4K]").variant, "4K");
    assert.equal(parseVariantName("SPORT TV 1 (UHD)").variant, "4K");
  });

  it("reads bare trailing tags", () => {
    assert.deepEqual(parseVariantName("DAZN 1 LOW"), { base: "DAZN 1", key: "dazn 1", variant: "LOW" });
    assert.equal(parseVariantName("RTP 1 FHD").variant, "FHD");
    assert.equal(parseVariantName("RTP 1 H265").variant, "HEVC");
  });

  it("treats a name without a tag as normal", () => {
    assert.deepEqual(parseVariantName("RTP 1"), { base: "RTP 1", key: "rtp 1", variant: "normal" });
  });

  it("does not treat words that only contain a tag as a tag", () => {
    assert.equal(parseVariantName("CANAL HD+").variant, "normal");
    assert.equal(parseVariantName("HOLLYWOOD").variant, "normal");
    assert.equal(parseVariantName("HD").variant, "normal");
  });

  it("keeps the country prefix in the key", () => {
    assert.notEqual(parseVariantName("FR: TF1 [HD]").key, parseVariantName("TF1 [HD]").key);
    assert.equal(parseVariantName("FR: TF1 [HD]").key, parseVariantName("FR:TF1").key);
  });

  it("ignores case and extra spaces in the key", () => {
    assert.equal(parseVariantName("  Rtp  1 [hd] ").key, "rtp 1");
  });
});

describe("groupChannelVariants", () => {
  it("joins the versions of one channel, best first", () => {
    const groups = groupChannelVariants([
      item("DAZN 1 LOW", "NET FRACA - PT"),
      item("DAZN 1"),
      item("DAZN 1 [FHD]"),
      item("DAZN 1 [HD]"),
      item("RTP 1"),
    ]);
    assert.equal(groups.length, 2);
    assert.equal(groups[0].name, "DAZN 1");
    assert.deepEqual(
      groups[0].variants.map((v) => v.tag),
      ["FHD", "HD", "normal", "LOW"],
    );
    assert.deepEqual(groups[0].groups, ["NET FRACA - PT", "PORTUGAL"]);
    assert.equal(groups[1].name, "RTP 1");
  });

  it("keeps two entries with the same tag", () => {
    const groups = groupChannelVariants([item("BTV [HD]", "A", "a"), item("BTV [HD]", "B", "b")]);
    assert.equal(groups[0].variants.length, 2);
    assert.deepEqual(
      groups[0].variants.map((v) => v.label),
      ["HD", "HD 2"],
    );
  });

  it("uses the logo of the first version that has one", () => {
    const a = item("BTV");
    const b = { ...item("BTV [HD]"), logo: "http://logo" };
    assert.equal(groupChannelVariants([a, b])[0].logo, "http://logo");
  });
});
