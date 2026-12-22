/**
 * Real quality of a live stream version, read from the stderr of
 * `ffmpeg -i URL -t 8 -map 0:v:0? -map 0:a:0? -c copy -f null -` (the relay's
 * /api/probe). Providers label versions "HD"/"FHD" but a "FHD" can be 1080i
 * with less bitrate than the "HD" 720p50, so the app ranks what it measured.
 */

export interface ProbeResult {
  videoCodec: string;
  profile?: string;
  width: number;
  height: number;
  fps: number | null;
  /** true: top/bottom field first; false: progressive; null: not stated. */
  interlaced: boolean | null;
  audioCodec?: string;
  /** Average of video + audio over the sample, kilobits per second. */
  bitrateKbps: number | null;
  durationS: number | null;
}

export type QualityWarning = "interlaced" | "converted" | "lowBitrate";

export interface QualityScore {
  score: number;
  effectiveLines: number;
  warnings: QualityWarning[];
}

export interface ScoreOptions {
  /** Whether the phone plays this codec without ffmpeg converting it. */
  phoneDecodes?: (codec: string) => boolean;
  /** The player removes interlacing (later part of the work). */
  deinterlace?: boolean;
}

const INPUT_VIDEO = /^\s*Stream #0:\d+(?:\[[^\]]*\])?(?:\([^)]*\))?: Video: (\w+)(?: \(([^)]*)\))?(.*)$/m;
const INPUT_AUDIO = /^\s*Stream #0:\d+(?:\[[^\]]*\])?(?:\([^)]*\))?: Audio: (\w+)/m;
const STATS = /video:\s*([\d.]+)\s*(KiB|kB)\s+audio:\s*([\d.]+)\s*(KiB|kB)/g;
const TIME = /time=\s*(\d+):(\d+):([\d.]+)/g;

function lastMatch(re: RegExp, text: string): RegExpExecArray | null {
  let last: RegExpExecArray | null = null;
  re.lastIndex = 0;
  for (let m = re.exec(text); m; m = re.exec(text)) last = m;
  return last;
}

/** ffmpeg 7+ prints "KiB"; ffmpeg 6.1 prints "kB", also 1024 bytes. */
function kiB(value: string): number {
  return Number(value) * 1024;
}

export function parseProbeOutput(stderr: string): ProbeResult | null {
  // Only the input section: the output section repeats the stream lines.
  const input = stderr.split(/^Output #0/m)[0];
  const video = input.match(INPUT_VIDEO);
  if (!video) return null;
  const rest = video[3];
  const size = rest.match(/(\d{2,5})x(\d{2,5})/);
  if (!size) return null;
  const fpsMatch = rest.match(/([\d.]+) fps/) ?? rest.match(/([\d.]+) tbr/);
  const fields = rest.match(/\b(top|bottom)(?: coded)? first\b/);
  const interlaced = fields ? true : /\bprogressive\b/.test(rest) ? false : null;
  const audio = input.match(INPUT_AUDIO);

  const time = lastMatch(TIME, stderr);
  const durationS = time ? Number(time[1]) * 3600 + Number(time[2]) * 60 + Number(time[3]) : null;
  const stats = lastMatch(STATS, stderr);
  let bitrateKbps: number | null = null;
  if (stats && durationS && durationS > 0) {
    const bytes = kiB(stats[1]) + kiB(stats[3]);
    bitrateKbps = Math.round((bytes * 8) / durationS / 1000);
  }

  return {
    videoCodec: video[1].toLowerCase(),
    profile: video[2] && !video[2].includes("/") ? video[2] : undefined,
    width: Number(size[1]),
    height: Number(size[2]),
    fps: fpsMatch ? Number(fpsMatch[1]) : null,
    interlaced,
    audioCodec: audio ? audio[1].toLowerCase() : undefined,
    bitrateKbps: bitrateKbps !== null && Number.isFinite(bitrateKbps) ? bitrateKbps : null,
    durationS: durationS !== null && Number.isFinite(durationS) ? durationS : null,
  };
}

/** The relay converts every video codec except H.264 on the phone. */
const defaultPhoneDecodes = (codec: string) => codec === "h264";

export function scoreQuality(p: ProbeResult, opts: ScoreOptions = {}): QualityScore {
  const decodes = opts.phoneDecodes ?? defaultPhoneDecodes;
  const warnings: QualityWarning[] = [];
  let effectiveLines = p.height;
  if (p.interlaced) {
    // Without deinterlacing the combing hides about half the lines.
    effectiveLines = Math.round(p.height * (opts.deinterlace ? 0.75 : 0.5));
    if (!opts.deinterlace) warnings.push("interlaced");
  }
  // Interlaced 25 fps carries 50 fields per second: as fluid as 50p once
  // deinterlaced, so only progressive streams under 48 fps lose points.
  const fluid = p.interlaced ? opts.deinterlace === true : (p.fps ?? 25) >= 48;
  let score = effectiveLines * (fluid ? 1 : 0.8);
  if (!decodes(p.videoCodec)) {
    score *= 0.7;
    warnings.push("converted");
  }
  if (p.bitrateKbps !== null && p.fps) {
    const efficiency = p.videoCodec === "hevc" ? 0.6 : 1;
    const bitsPerPixel = (p.bitrateKbps * 1000) / (p.width * p.height * p.fps);
    if (bitsPerPixel < 0.05 * efficiency) warnings.push("lowBitrate");
  }
  // Bitrate only breaks ties between otherwise equal versions.
  score += (p.bitrateKbps ?? 0) / 100_000;
  return { score, effectiveLines, warnings };
}

/** Index of the best measured version, or null if none was measured. */
export function pickRecommended(
  results: readonly (ProbeResult | null | undefined)[],
  opts?: ScoreOptions,
): number | null {
  let best: number | null = null;
  let bestScore = -Infinity;
  results.forEach((r, i) => {
    if (!r) return;
    const { score } = scoreQuality(r, opts);
    if (score > bestScore) {
      bestScore = score;
      best = i;
    }
  });
  return best;
}

/** "720p", "1080i", or "1080" when ffmpeg did not say how it is scanned. */
function lines(p: ProbeResult): string {
  if (p.interlaced === null) return String(p.height);
  return `${p.height}${p.interlaced ? "i" : "p"}`;
}

function fpsText(fps: number): string {
  return Number.isInteger(fps) ? String(fps) : fps.toFixed(2).replace(".", ",");
}

/** "720p50", "1080i", "1080p25"; "1080" when the scan is unknown. */
export function qualityShort(p: ProbeResult): string {
  if (p.interlaced !== false || !p.fps) return lines(p);
  return `${lines(p)}${Math.round(p.fps)}`;
}

export function formatMbps(kbps: number): string {
  return `${(kbps / 1000).toFixed(1).replace(".", ",")} Mb/s`;
}

/** "720p · 50 i/s · 3,1 Mb/s", "1080i · entrelaçado · 4,3 Mb/s". */
export function qualitySummary(p: ProbeResult, opts?: ScoreOptions): string {
  const { warnings } = scoreQuality(p, opts);
  const parts = [lines(p)];
  if (warnings.includes("converted")) {
    parts.push("o telemóvel tem de converter");
    return parts.join(" · ");
  }
  if (warnings.includes("interlaced")) parts.push("entrelaçado");
  else if (p.fps) parts.push(`${fpsText(p.fps)} i/s`);
  if (p.bitrateKbps !== null) {
    parts.push(formatMbps(p.bitrateKbps) + (warnings.includes("lowBitrate") ? " (débito baixo)" : ""));
  }
  return parts.join(" · ");
}

/** A short Portuguese reason from a failed ffmpeg run. */
export function probeFailureReason(stderr: string): string {
  const http = stderr.match(/Server returned (\d)(\d\d|XX)\b[^\n]*/i);
  if (http) {
    const code = http[1] + http[2];
    if (code.startsWith("4")) return `O fornecedor recusou (${code}). Pode haver outra ligação aberta.`;
    return `O fornecedor falhou (${code}). Tenta outra vez daqui a pouco.`;
  }
  if (/HTTP error 4\d\d/i.test(stderr)) return "O fornecedor recusou. Pode haver outra ligação aberta.";
  if (/timed out|Connection timed out|rw_timeout/i.test(stderr)) return "O fornecedor não respondeu a tempo.";
  if (/Connection refused|Failed to resolve|Network is unreachable/i.test(stderr)) {
    return "Sem ligação ao fornecedor.";
  }
  return "Não foi possível ler esta versão.";
}
