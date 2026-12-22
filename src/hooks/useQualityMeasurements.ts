import { useCallback, useEffect, useRef, useState } from "react";
import type { PlaylistItem } from "../types/models";
import { getCachedQuality, qualityKey, setCachedQuality, type CachedQuality } from "../utils/qualityCache";
import { probeStream, ProbeError } from "../utils/probeStream";
import { stopRestream } from "../utils/xtreamStreamUrl";

export interface QualityMeasurements {
  /** Cached result for one version, or null when never measured. */
  get: (item: PlaylistItem) => CachedQuality | null;
  /** Last error for one version (this session only). */
  errorFor: (item: PlaylistItem) => string | null;
  /** Item being measured right now. */
  measuringId: string | null;
  /** Items still waiting in the queue, the current one included. */
  pending: number;
  /** Queue versions to measure, one at a time. */
  measure: (items: PlaylistItem[]) => void;
  cancel: () => void;
}

/**
 * Measures versions one after the other: many providers allow a single
 * connection, so nothing else may stream while this runs.
 */
export function useQualityMeasurements(): QualityMeasurements {
  const [version, setVersion] = useState(0);
  const [measuringId, setMeasuringId] = useState<string | null>(null);
  const [pending, setPending] = useState(0);
  const queueRef = useRef<PlaylistItem[]>([]);
  const runningRef = useRef(false);
  const abortRef = useRef<AbortController | null>(null);
  const errorsRef = useRef(new Map<string, string>());

  const run = useCallback(async () => {
    if (runningRef.current) return;
    runningRef.current = true;
    // Release any restream the player left open before taking the connection.
    await stopRestream();
    while (queueRef.current.length > 0) {
      const item = queueRef.current.shift()!;
      setPending(queueRef.current.length + 1);
      setMeasuringId(item.id);
      const controller = new AbortController();
      abortRef.current = controller;
      try {
        const result = await probeStream(item.streamUrl, controller.signal);
        setCachedQuality(item, result);
        errorsRef.current.delete(qualityKey(item));
      } catch (error) {
        // Cancelled: cancel() already emptied the queue; anything queued
        // since then still runs.
        if (controller.signal.aborted) continue;
        const message = error instanceof ProbeError ? error.message : "Não foi possível medir.";
        errorsRef.current.set(qualityKey(item), message);
        if (error instanceof ProbeError && error.kind === "unavailable") {
          queueRef.current = [];
        }
      } finally {
        abortRef.current = null;
        setVersion((v) => v + 1);
      }
    }
    setPending(0);
    setMeasuringId(null);
    runningRef.current = false;
  }, []);

  const measure = useCallback(
    (items: PlaylistItem[]) => {
      const queued = new Set(queueRef.current.map((i) => i.id));
      for (const item of items) if (!queued.has(item.id)) queueRef.current.push(item);
      setPending(queueRef.current.length + (runningRef.current ? 1 : 0));
      void run();
    },
    [run],
  );

  const cancel = useCallback(() => {
    queueRef.current = [];
    abortRef.current?.abort();
  }, []);

  useEffect(() => cancel, [cancel]);

  const get = useCallback(
    (item: PlaylistItem) => getCachedQuality(item),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- re-read after each measurement
    [version],
  );
  const errorFor = useCallback(
    (item: PlaylistItem) => errorsRef.current.get(qualityKey(item)) ?? null,
    // eslint-disable-next-line react-hooks/exhaustive-deps -- re-read after each measurement
    [version],
  );

  return { get, errorFor, measuringId, pending, measure, cancel };
}
