import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import { Readable } from "node:stream";
import type { ReadableStream as WebReadableStream } from "node:stream/web";
import { applyIptvStreamHeaders, parseProxyTarget } from "./api/proxyShared";

const copyHeader = (
  source: Headers,
  target: import("node:http").OutgoingHttpHeaders,
  name: string,
): void => {
  const value = source.get(name);
  if (value) target[name] = value;
};

// Dev-server equivalents of the serverless endpoints. On localhost the upstream
// sees YOUR residential IP, which is what makes IP-locked providers work here.
export default defineConfig({
  // The subtitle-sync worker (src/workers/subsync.worker.ts) is an ES module
  // and imports the aligner from src/utils. Vite's default worker format is
  // "iife", which cannot carry those imports through `vite build` — dev works
  // either way, so without this the worker only breaks in production.
  worker: { format: "es" },
  plugins: [
    react(),
    {
      name: "local-stream-server",
      configureServer(server) {
        // ffmpeg restream: pulls the .ts with player headers and remuxes it into
        // browser-playable HLS (api/restream/[...path].ts on Vercel).
        server.middlewares.use("/api/restream", async (req, res) => {
          const { handleRestreamNodeRequest } = await import("./api/restreamHandler");
          const handled = await handleRestreamNodeRequest(req, res);
          if (!handled && !res.headersSent) {
            res.statusCode = 404;
            res.end("Not found");
          }
        });

        // Quality measurement (relay.rs /api/probe): 8 s of the stream, no decoding.
        let probing = false;
        let killProbe: (() => Promise<void>) | null = null;
        server.middlewares.use("/api/probe/stop", async (_req, res) => {
          // Answer only once ffmpeg has exited and let go of the provider's
          // connection (one-connection accounts), like relay.rs probe_stop.
          if (killProbe) {
            await killProbe();
            await new Promise((resolve) => setTimeout(resolve, 300));
          }
          res.end("ok");
        });
        server.middlewares.use("/api/probe", async (req, res) => {
          const reqUrl = new URL(req.url ?? "", "http://localhost");
          const result = parseProxyTarget(reqUrl.searchParams.get("url"));
          if (!result.ok) {
            res.statusCode = result.status;
            res.end(result.message);
            return;
          }
          if (probing) {
            res.statusCode = 409;
            res.end("another measurement is running");
            return;
          }
          probing = true;
          const source = result.target.toString();
          const path = result.target.pathname;
          const redact = (text: string): string => {
            let out = text.split(source).join("<url>");
            if (path.length > 1) out = out.split(path).join("/<path>");
            return out.replace(/https?:\/\/[^\s'"]+/g, "<url>");
          };
          const { spawn } = await import("node:child_process");
          const { default: ffmpegPath } = await import("ffmpeg-static");
          const child = spawn(
            typeof ffmpegPath === "string" ? ffmpegPath : "ffmpeg",
            ["-hide_banner", "-nostats", "-user_agent", "Mozilla/5.0 (Linux; Android 11) AppleWebKit/537.36 ExoPlayerLib/2.18.1",
              "-headers", `Referer: ${result.target.protocol}//${result.target.host}/\r\n`,
              "-rw_timeout", "10000000", "-i", source, "-t", "8", "-map", "0:v:0?", "-map", "0:a:0?",
              "-c", "copy", "-f", "null", "-"],
            { stdio: ["ignore", "ignore", "pipe"] },
          );
          let stderr = "";
          child.stderr.on("data", (chunk: Buffer) => {
            stderr += chunk.toString("utf8");
            // Keep the stream lines (start) and the byte totals (end). Redact
            // first and cut on line breaks, so no URL is left half-hidden.
            if (stderr.length > 64 * 1024) {
              const text = redact(stderr);
              const headEnd = text.lastIndexOf("\n", 36 * 1024);
              const tailStart = text.indexOf("\n", text.length - 12 * 1024);
              stderr = text.slice(0, Math.max(headEnd, 0)) + "\n…" + (tailStart >= 0 ? text.slice(tailStart) : "");
            }
          });
          let timedOut = false;
          const timer = setTimeout(() => {
            timedOut = true;
            child.kill("SIGKILL");
          }, 25_000);
          const exited = new Promise<void>((resolve) => {
            child.once("exit", () => resolve());
            child.once("error", () => resolve());
          });
          killProbe = () => {
            child.kill("SIGKILL");
            return exited;
          };
          req.on("close", () => child.kill("SIGKILL"));
          child.on("error", (error) => {
            clearTimeout(timer);
            probing = false;
            killProbe = null;
            if (!res.headersSent) {
              res.statusCode = 502;
              res.end(`could not start ffmpeg: ${error.message}`);
            }
          });
          child.on("close", (code) => {
            clearTimeout(timer);
            probing = false;
            killProbe = null;
            if (res.writableEnded || res.destroyed) return;
            if (timedOut) {
              res.statusCode = 504;
              res.end("measurement timed out");
              return;
            }
            const redacted = redact(stderr);
            res.setHeader("content-type", "application/json");
            res.end(JSON.stringify({ ok: code === 0, exitCode: code, stderr: redacted }));
          });
        });

        // Raw byte relay (api/stream.ts on Vercel) - used for VOD / direct play.
        server.middlewares.use("/api/stream", async (req, res) => {
          try {
            const reqUrl = new URL(req.url ?? "", "http://localhost");
            const result = parseProxyTarget(reqUrl.searchParams.get("url"));
            if (!result.ok) {
              res.statusCode = result.status;
              res.end(result.message);
              return;
            }
            const { target } = result;

            const upstreamHeaders = new Headers();
            if (req.headers.range) upstreamHeaders.set("range", req.headers.range);
            if (req.headers.accept) upstreamHeaders.set("accept", req.headers.accept);
            upstreamHeaders.set("referer", `${target.protocol}//${target.host}/`);
            applyIptvStreamHeaders(upstreamHeaders, target);

            const upstream = await fetch(target.toString(), {
              method: "GET",
              headers: upstreamHeaders,
              redirect: "follow",
              cache: "no-store",
            });

            res.statusCode = upstream.status;
            const responseHeaders: import("node:http").OutgoingHttpHeaders = {
              "access-control-allow-origin": "*",
            };
            copyHeader(upstream.headers, responseHeaders, "content-type");
            copyHeader(upstream.headers, responseHeaders, "content-length");
            copyHeader(upstream.headers, responseHeaders, "accept-ranges");
            copyHeader(upstream.headers, responseHeaders, "content-range");
            copyHeader(upstream.headers, responseHeaders, "cache-control");
            res.writeHead(res.statusCode, responseHeaders);

            if (!upstream.body) {
              res.end();
              return;
            }

            const stream = Readable.fromWeb(upstream.body as WebReadableStream<Uint8Array>);
            stream.on("error", () => {
              if (!res.headersSent) res.writeHead(502);
              res.end();
            });
            req.on("close", () => stream.destroy());
            stream.pipe(res);
          } catch {
            if (!res.headersSent) res.writeHead(502);
            res.end("Relay request failed");
          }
        });
      },
    },
  ],
});
