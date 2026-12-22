import type { PlaylistItem } from "../types/models.ts";

/**
 * This fork is live TV only. M3U lists mix channels with movies and series,
 * and a channel with catch-up attributes is parsed into the "catchup"
 * section, so keep live/unknown kinds and put them all in "live".
 */
export function keepLiveOnly(items: PlaylistItem[]): PlaylistItem[] {
  return items
    .filter((item) => item.kind === "live" || item.kind === "unknown")
    .map((item) => (item.section === "live" ? item : { ...item, section: "live" }));
}
