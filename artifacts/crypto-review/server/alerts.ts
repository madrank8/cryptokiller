import { Readable } from "node:stream";
import type { ReadableStream } from "node:stream/web";
import type { Request, Response } from "express";

/**
 * Serves the scam-alert site (repo madrank8/scam-sentinel, hosted on Vercel) at cryptokiller.org/alerts.
 * Germany and France must see nothing there until a lawyer has advised, so an unknown country gets nothing either.
 */
const SITE = process.env.ALERTS_ORIGIN ?? "https://scam-sentinel-iota.vercel.app";
const BLOCKED = new Set(["DE", "FR"]);
// Handled by this server, or meaningless once the body has been unpacked.
const SKIP = new Set(["connection", "keep-alive", "transfer-encoding", "content-encoding", "content-length", "set-cookie", "strict-transport-security", "location"]);
const PASS = ["accept", "accept-language", "user-agent", "if-none-match", "range", "if-range", "rsc", "next-router-state-tree", "next-router-prefetch", "next-router-segment-prefetch", "next-url"];

function refuse(res: Response, status: number, text: string): void {
  res.status(status).set({ "Cache-Control": "private, no-store", "X-Robots-Tag": "noindex" }).type("text/plain").send(text);
}

export async function serveAlerts(req: Request, res: Response): Promise<void> {
  if (req.method !== "GET" && req.method !== "HEAD") { res.set("Allow", "GET, HEAD"); return refuse(res, 405, "Method not allowed"); }
  const country = req.get("cf-ipcountry")?.toUpperCase(); // set by Cloudflare, which overwrites anything a visitor sends
  if (!country) return refuse(res, 503, "Temporarily unavailable.");
  if (BLOCKED.has(country)) return refuse(res, 451, "This site is not available in your country.");

  const headers: Record<string, string> = { "x-visitor-country": country };
  for (const h of PASS) { const v = req.get(h); if (v) headers[h] = v; } // no cookies: they belong to the main site
  let up: globalThis.Response;
  try {
    up = await fetch(SITE + req.originalUrl, { method: req.method, headers, redirect: "manual", signal: AbortSignal.timeout(15_000) });
  } catch (err) {
    console.error("[alerts] no answer from", SITE, err);
    return refuse(res, 502, "Temporarily unavailable.");
  }
  res.status(up.status);
  up.headers.forEach((v, k) => { if (!SKIP.has(k)) res.setHeader(k, v); });
  // Safari plays a video only when it gets parts of the file with their exact length. A compressed answer has been unpacked, so its length no longer holds.
  const length = up.headers.get("content-length");
  if (length && !up.headers.get("content-encoding")) res.setHeader("Content-Length", length);
  const to = up.headers.get("location");
  if (to) res.setHeader("Location", to.startsWith(SITE) ? to.slice(SITE.length) : to);
  // Pages depend on the visitor's country, so no shared cache may keep them. Hashed assets are the same everywhere.
  if (!req.originalUrl.startsWith("/alerts/_next/static/")) res.setHeader("Cache-Control", "private, no-cache");
  if (!up.body || req.method === "HEAD") { res.end(); return; }
  Readable.fromWeb(up.body as ReadableStream).on("error", () => res.destroy()).pipe(res);
}
