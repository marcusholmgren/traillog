#!/usr/bin/env node
// Verifies that the production build is usable offline. Run after `npm run build`.
import { readFileSync, readdirSync, existsSync } from "node:fs";
import { join } from "node:path";

const dir = process.argv[2] ?? "build/client";
const failures = [];
const check = (ok, message) => {
  if (!ok) failures.push(message);
};

const read = (file) => readFileSync(join(dir, file), "utf8");

check(existsSync(join(dir, "index.html")), "index.html missing (SPA mode did not generate it)");
check(existsSync(join(dir, "sw.js")), "sw.js missing (vite-plugin-pwa did not run)");
check(existsSync(join(dir, "manifest.webmanifest")), "manifest.webmanifest missing");

if (failures.length === 0) {
  const sw = read("sw.js");
  const html = read("index.html");
  const precached = new Set([...sw.matchAll(/url:"([^"]+)"/g)].map((m) => m[1]));
  const has = (re) => [...precached].some((u) => re.test(u));

  check(precached.has("index.html"), "index.html is not precached");
  check(/createHandlerBoundToURL\("index\.html"\)/.test(sw), "navigateFallback to index.html is not configured");
  // Small images are inlined by Vite as data URIs, which also work offline.
  const mapChunks = readdirSync(join(dir, "assets")).filter((f) => /^map-.*\.js$/.test(f));
  const iconsInlined = mapChunks.some((f) => read(`assets/${f}`).includes("data:image/png;base64"));
  check(has(/marker-icon.*\.png$/) || iconsInlined, "Leaflet marker icons are not bundled/precached");
  check(has(/\.woff2$/), "No self-hosted fonts are precached");
  check(sw.includes("map-tiles"), "Runtime caching for map tiles is missing");
  check(!/skipWaiting\(\)/.test(sw.split("addEventListener")[0] ?? ""), "Service worker skips waiting automatically (updates must be user-prompted)");

  for (const file of readdirSync(join(dir, "assets"))) {
    if (file.endsWith(".js") || file.endsWith(".css")) {
      check(precached.has(`assets/${file}`), `assets/${file} is not precached`);
    }
  }

  const externalRuntime = /(fonts\.googleapis\.com|fonts\.gstatic\.com|rsms\.me|unpkg\.com)/;
  check(!externalRuntime.test(html), "index.html references an external font/CDN (breaks offline / blocks render)");
  for (const file of readdirSync(join(dir, "assets"))) {
    if ((file.endsWith(".js") || file.endsWith(".css")) && externalRuntime.test(read(`assets/${file}`))) {
      failures.push(`assets/${file} references an external CDN`);
    }
  }
}

if (failures.length) {
  console.error("Build verification FAILED:\n - " + failures.join("\n - "));
  process.exit(1);
}
console.log("Build verification passed.");
