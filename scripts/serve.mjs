import http from "node:http";
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import path from "node:path";
const root = fileURLToPath(new URL("../", import.meta.url));
const types = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
};
// Creates an HTTP server that serves frontend files.
export function createStaticServer() {
  return http.createServer(async (req, res) => {
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("Referrer-Policy", "no-referrer");
    res.setHeader("Cache-Control", "no-store");
    res.setHeader(
      "Content-Security-Policy",
      "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data: blob: http: https:; connect-src http: https:; object-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
    );
    if (!["GET", "HEAD"].includes(req.method)) {
      res.writeHead(405, { Allow: "GET, HEAD" });
      res.end("Method not allowed");
      return;
    }
    try {
      const pathname = decodeURIComponent(
        new URL(req.url, "http://localhost").pathname,
      );
      const name = pathname === "/" ? "index.html" : pathname.slice(1);
      if (
        !(
          name === "index.html" ||
          name.startsWith("src/") ||
          name === "docs/openapi.json"
        )
      ) {
        res.writeHead(404);
        res.end("Not found");
        return;
      }
      const target = path.resolve(root, name);
      if (
        !target.startsWith(root) ||
        !types[path.extname(target)] ||
        name.includes("..") ||
        name.includes("\\")
      ) {
        res.writeHead(404);
        res.end("Not found");
        return;
      }
      const content = await readFile(target);
      res.writeHead(200, { "Content-Type": types[path.extname(target)] });
      res.end(req.method === "HEAD" ? undefined : content);
    } catch (error) {
      res.writeHead(error instanceof URIError ? 400 : 404);
      res.end("Not found");
    }
  });
}
if (
  process.argv[1] &&
  path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)
) {
  const flagIndex = process.argv.indexOf("--port");
  const port = Number(
    flagIndex >= 0 ? process.argv[flagIndex + 1] : process.env.PORT || 5173,
  );
  if (!Number.isInteger(port) || port < 1 || port > 65535)
    throw new Error("Port must be between 1 and 65535.");
  const server = createStaticServer();
  // Reports server startup errors.
  server.on("error", (error) => {
    console.error(
      error.code === "EADDRINUSE"
        ? `Port ${port} is already in use. Try npm start -- --port ${port + 1}`
        : error.message,
    );
    process.exitCode = 1;
  });
  // Prints the address when the server starts.
  server.listen(port, "127.0.0.1", () =>
    console.log(
      `Školní závady: http://127.0.0.1:${port}\nStatic frontend only. Stop with Ctrl+C.`,
    ),
  );
}
