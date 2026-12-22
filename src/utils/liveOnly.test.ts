import assert from "node:assert/strict";
import { it } from "node:test";
import type { PlaylistItem } from "../types/models.ts";
import { keepLiveOnly } from "./liveOnly.ts";

const base = { playlistId: "p", sourceId: "s", displayName: "x", title: "x", url: "u", streamUrl: "u", rawAttributes: {}, duration: null, metadata: {} };

it("keeps live channels, including catch-up ones, and drops movies and series", () => {
  const items = [
    { ...base, id: "a", kind: "live", section: "live" },
    { ...base, id: "b", kind: "live", section: "catchup" },
    { ...base, id: "c", kind: "unknown", section: "live" },
    { ...base, id: "d", kind: "movie", section: "movies" },
    { ...base, id: "e", kind: "series", section: "series" },
  ] as PlaylistItem[];
  const kept = keepLiveOnly(items);
  assert.deepEqual(kept.map((i) => i.id), ["a", "b", "c"]);
  assert.ok(kept.every((i) => i.section === "live"));
});
