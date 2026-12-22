/**
 * Groups the versions of one live channel ("BTV", "BTV [HD]", "BTV [FHD]",
 * "BTV LOW") so the list shows one row per channel with a chip per version.
 * Providers name versions with a quality tag at the end of the title.
 */

import type { PlaylistItem } from "../types/models.ts";

export type VariantTag = "4K" | "FHD" | "HD" | "HEVC" | "normal" | "LOW";

/** Display order: the provider's "best" claim first. */
export const VARIANT_ORDER: readonly VariantTag[] = ["4K", "FHD", "HD", "HEVC", "normal", "LOW"];

const TAG_ALIASES: Record<string, VariantTag> = {
  "4K": "4K",
  UHD: "4K",
  FHD: "FHD",
  "1080P": "FHD",
  HD: "HD",
  "720P": "HD",
  HEVC: "HEVC",
  H265: "HEVC",
  "H.265": "HEVC",
  LOW: "LOW",
  SD: "LOW",
};

const TAG_PATTERN = "4K|UHD|FHD|1080P|HD|720P|HEVC|H\\.?265|LOW|SD";
const BRACKETED = new RegExp(`\\s*[[(](${TAG_PATTERN})[\\])]\\s*$`, "i");
const BARE = new RegExp(`\\s+(${TAG_PATTERN})$`, "i");

export interface ParsedVariantName {
  base: string;
  /** Grouping key: lower case, single spaces, "FR: X" and "FR:X" equal. */
  key: string;
  variant: VariantTag;
}

function normaliseKey(base: string): string {
  return base.toLowerCase().replace(/\s*:\s*/g, ": ").replace(/\s+/g, " ").trim();
}

export function parseVariantName(title: string): ParsedVariantName {
  const clean = title.replace(/\s+/g, " ").trim();
  const match = clean.match(BRACKETED) ?? clean.match(BARE);
  if (match && match.index !== undefined && match.index > 0) {
    const base = clean.slice(0, match.index).trim();
    const tag = TAG_ALIASES[match[1].toUpperCase()];
    if (base && tag) return { base, key: normaliseKey(base), variant: tag };
  }
  return { base: clean, key: normaliseKey(clean), variant: "normal" };
}

export interface ChannelVariant {
  tag: VariantTag;
  /** Chip text: the tag ("normal" included), with " 2", " 3" for repeats. */
  label: string;
  item: PlaylistItem;
}

export interface ChannelGroup {
  key: string;
  name: string;
  logo?: string;
  /** Every category one of the versions is in, sorted. */
  groups: string[];
  variants: ChannelVariant[];
}

/** One group per channel, in order of first appearance. */
export function groupChannelVariants(items: readonly PlaylistItem[]): ChannelGroup[] {
  const byKey = new Map<string, ChannelGroup>();
  for (const it of items) {
    const parsed = parseVariantName(it.title);
    let group = byKey.get(parsed.key);
    if (!group) {
      group = { key: parsed.key, name: parsed.base, groups: [], variants: [] };
      byKey.set(parsed.key, group);
    }
    if (!group.logo && it.logo) group.logo = it.logo;
    if (it.groupTitle && !group.groups.includes(it.groupTitle)) group.groups.push(it.groupTitle);
    group.variants.push({ tag: parsed.variant, label: parsed.variant, item: it });
  }
  for (const group of byKey.values()) {
    group.groups.sort();
    group.variants.sort((a, b) => VARIANT_ORDER.indexOf(a.tag) - VARIANT_ORDER.indexOf(b.tag));
    const seen = new Map<VariantTag, number>();
    for (const v of group.variants) {
      const n = (seen.get(v.tag) ?? 0) + 1;
      seen.set(v.tag, n);
      if (n > 1) v.label = `${v.tag} ${n}`;
    }
  }
  return [...byKey.values()];
}
