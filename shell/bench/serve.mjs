// Serves shell/ on 127.0.0.1 for looking at a machine by hand, as q-bot-phase0.mjs serves it: this checkout's
// machine/dist is never served, so every part of a machine comes from the places the page names (#kappa=…).
//   node bench/serve.mjs [port]      then open the address it prints
import { readFile } from "node:fs/promises";
import { createServer } from "node:http";
import { extname, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { blake3Hex } from "../vendor/prism-code/src/blake3.mjs";

const root = fileURLToPath(new URL("../", import.meta.url));
const port = Number(process.argv[2] ?? 4317);
const types = { ".html": "text/html", ".js": "text/javascript", ".mjs": "text/javascript", ".json": "application/json", ".css": "text/css", ".wasm": "application/wasm", ".svg": "image/svg+xml", ".webp": "image/webp", ".holo": "application/octet-stream" };
createServer(async (request, response) => {
  try {
    const pathname = new URL(request.url, "http://localhost").pathname.replace(/\/$/, "/index.html");
    const path = resolve(root, "." + pathname);
    if (!path.startsWith(root.endsWith(sep) ? root : root + sep) || pathname.startsWith("/machine/dist/")) throw new Error("not served");
    if (pathname.startsWith("/fixtures/")) response.setHeader("access-control-allow-origin", "*");
    response.setHeader("content-type", types[extname(path)] ?? "application/octet-stream");
    response.end(await readFile(path));
  } catch { response.writeHead(404).end(); }
}).listen(port, "127.0.0.1", async () => {
  const address = `blake3:${blake3Hex(new Uint8Array(await readFile(resolve(root, "fixtures/holo-linux.holo"))))}`;
  console.log(`serving ${root} at http://127.0.0.1:${port}/`);
  console.log(`debian: http://127.0.0.1:${port}/space.html#app=${address}&holo=./fixtures/holo-linux.holo&os=debian&kappa=https://link.storjshare.io/raw/jwzzna5hwljfanr7jjkokbsxelsq/holo-linux/`);
});
