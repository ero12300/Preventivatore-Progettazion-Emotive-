// Local preview server for E2E: serves dist/ (SPA fallback) and proxies /api to the Express server.
// Usage: node scripts/format-factory/preview-server.mjs <distDir> <apiPort> <listenPort>
import { createServer } from "node:http";
import { readFile, stat } from "node:fs/promises";
import { extname, join, resolve } from "node:path";

const distDir = resolve(process.argv[2] || "dist");
const apiPort = Number(process.argv[3] || 4267);
const listenPort = Number(process.argv[4] || 4173);
const MIME = { ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8", ".json": "application/json; charset=utf-8", ".svg": "image/svg+xml", ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".webp": "image/webp", ".ico": "image/x-icon", ".webmanifest": "application/manifest+json", ".dxf": "application/dxf", ".woff2": "font/woff2" };

const server = createServer(async (req, res) => {
  try {
    const url = new URL(req.url, "http://localhost");
    if (url.pathname.startsWith("/api/")) {
      const upstream = await fetch(`http://127.0.0.1:${apiPort}${url.pathname}${url.search}`, {
        method: req.method,
        headers: { ...req.headers, host: `127.0.0.1:${apiPort}` },
        body: ["GET", "HEAD"].includes(req.method) ? undefined : await readBody(req),
        redirect: "manual",
      });
      res.writeHead(upstream.status, Object.fromEntries(upstream.headers.entries()));
      res.end(Buffer.from(await upstream.arrayBuffer()));
      return;
    }
    let filePath = join(distDir, decodeURIComponent(url.pathname));
    if (!filePath.startsWith(distDir)) { res.writeHead(403); res.end("forbidden"); return; }
    let info = null;
    try { info = await stat(filePath); } catch { info = null; }
    if (!info || !info.isFile()) filePath = join(distDir, "index.html");
    const data = await readFile(filePath);
    res.writeHead(200, { "Content-Type": MIME[extname(filePath).toLowerCase()] || "application/octet-stream", "Cache-Control": "no-store" });
    res.end(data);
  } catch (error) {
    res.writeHead(502, { "Content-Type": "application/json" });
    res.end(JSON.stringify({ ok: false, error: String(error?.message || error).slice(0, 120) }));
  }
});
function readBody(req) {
  return new Promise((resolveBody, reject) => {
    const chunks = [];
    req.on("data", (c) => chunks.push(c));
    req.on("end", () => resolveBody(Buffer.concat(chunks)));
    req.on("error", reject);
  });
}
server.listen(listenPort, "127.0.0.1", () => console.log(`Preview server http://127.0.0.1:${listenPort} -> api ${apiPort}, dist ${distDir}`));
