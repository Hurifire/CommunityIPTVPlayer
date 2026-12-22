/**
 * Client for the relay's /api/probe: reads 8 s of one stream version and
 * returns its real quality. Only one measurement runs at a time.
 */

import { getRelayBase } from "./secureUrl";
import { parseProbeOutput, probeFailureReason, type ProbeResult } from "./streamQuality.ts";

/** Below this many seconds the bitrate and fps are not trustworthy. */
const MIN_PROBE_SECONDS = 4;

export type ProbeErrorKind = "busy" | "timeout" | "provider" | "unavailable";

export class ProbeError extends Error {
  readonly kind: ProbeErrorKind;
  constructor(kind: ProbeErrorKind, message: string) {
    super(message);
    this.kind = kind;
  }
}

export async function probeStream(url: string, signal?: AbortSignal): Promise<ProbeResult> {
  let response: Response;
  try {
    response = await fetch(`${getRelayBase()}/api/probe?url=${encodeURIComponent(url)}`, {
      cache: "no-store",
      signal,
    });
  } catch (error) {
    if (signal?.aborted) throw error;
    throw new ProbeError("unavailable", "O leitor local não está a responder.");
  }
  if (response.status === 409) throw new ProbeError("busy", "Já há uma medição a decorrer.");
  if (response.status === 504) throw new ProbeError("timeout", "O fornecedor não respondeu a tempo.");
  if (response.status === 404) throw new ProbeError("unavailable", "Esta versão da app não mede a qualidade.");
  if (!response.ok) throw new ProbeError("provider", (await response.text()).slice(0, 200));
  const body = (await response.json()) as { ok?: boolean; stderr?: string };
  const stderr = body.stderr ?? "";
  // A run that failed after the header still prints the stream lines: only
  // a clean run with enough seconds read counts as a measurement.
  const result = body.ok ? parseProbeOutput(stderr) : null;
  if (!result) throw new ProbeError("provider", probeFailureReason(stderr));
  if (result.durationS === null || result.durationS < MIN_PROBE_SECONDS) {
    throw new ProbeError("provider", "A versão parou antes de se conseguir medir.");
  }
  return result;
}

/** Ask the relay to kill a running measurement now. */
export async function stopProbe(): Promise<void> {
  try {
    await fetch(`${getRelayBase()}/api/probe/stop`, { method: "POST", cache: "no-store" });
  } catch {
    /* no relay: nothing is running */
  }
}
