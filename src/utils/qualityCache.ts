/**
 * Remembers measured quality per stream version for 7 days. The key never
 * holds credentials: Xtream URLs carry user/password in the path, so the key
 * is the host plus the stream id, or the host plus a hash of the URL.
 */

import type { PlaylistItem } from "../types/models.ts";
import type { ProbeResult } from "./streamQuality.ts";

export const QUALITY_CACHE_KEY = "ctv.quality.v1";
export const QUALITY_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;
const MAX_ENTRIES = 3000;

export interface CachedQuality {
  result: ProbeResult;
  measuredAt: number;
}

type Store = Pick<Storage, "getItem" | "setItem">;

function defaultStore(): Store | null {
  try {
    return typeof localStorage === "undefined" ? null : localStorage;
  } catch {
    return null;
  }
}

function fnv1a(text: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return (h >>> 0).toString(36);
}

export function qualityKey(item: Pick<PlaylistItem, "streamUrl" | "xuiId">): string {
  let host = "";
  try {
    host = new URL(item.streamUrl).host;
  } catch {
    host = "?";
  }
  // Xtream stream ids are numbers; an M3U "xui-id" could hold anything
  // (even a URL with a token), so only a plain number is stored as is.
  const id = item.xuiId?.trim();
  return id && /^\d{1,12}$/.test(id) ? `${host}|${id}` : `${host}|h${fnv1a(item.streamUrl)}`;
}

// Parsed once per store: the list renders hundreds of chips per frame.
const memo = new WeakMap<Store, Record<string, CachedQuality>>();

function readAll(store: Store): Record<string, CachedQuality> {
  const cached = memo.get(store);
  if (cached) return cached;
  const all = parseAll(store);
  memo.set(store, all);
  return all;
}

function parseAll(store: Store): Record<string, CachedQuality> {
  try {
    const raw = store.getItem(QUALITY_CACHE_KEY);
    const parsed = raw ? (JSON.parse(raw) as unknown) : null;
    return parsed && typeof parsed === "object" ? (parsed as Record<string, CachedQuality>) : {};
  } catch {
    return {};
  }
}

export function getCachedQuality(
  item: Pick<PlaylistItem, "streamUrl" | "xuiId">,
  now = Date.now(),
  store: Store | null = defaultStore(),
): CachedQuality | null {
  if (!store) return null;
  const entry = readAll(store)[qualityKey(item)];
  if (!entry || typeof entry.measuredAt !== "number" || !entry.result) return null;
  return now - entry.measuredAt > QUALITY_MAX_AGE_MS ? null : entry;
}

export function setCachedQuality(
  item: Pick<PlaylistItem, "streamUrl" | "xuiId">,
  result: ProbeResult,
  now = Date.now(),
  store: Store | null = defaultStore(),
): void {
  if (!store) return;
  const all = readAll(store);
  all[qualityKey(item)] = { result, measuredAt: now };
  const keys = Object.keys(all);
  if (keys.length > MAX_ENTRIES) {
    keys
      .sort((a, b) => all[a].measuredAt - all[b].measuredAt)
      .slice(0, keys.length - MAX_ENTRIES)
      .forEach((k) => delete all[k]);
  }
  memo.set(store, all);
  try {
    store.setItem(QUALITY_CACHE_KEY, JSON.stringify(all));
  } catch {
    // Storage full or blocked: measuring still works for this session.
  }
}
