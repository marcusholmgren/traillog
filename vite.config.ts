import { reactRouter } from "@react-router/dev/vite";
import tailwindcss from "@tailwindcss/vite";
import { defineConfig, loadEnv } from "vite";
import { VitePWA } from "vite-plugin-pwa";

export default defineConfig(({ mode }) => {
  // Load env file based on mode (development, production, etc.)
  const env = loadEnv(mode, process.cwd(), ""); // Load all env variables

  return {
    plugins: [
      tailwindcss(),
      reactRouter(),
      VitePWA({
        outDir: "build/client",
        // Updates are applied only when the user accepts them (see app/components/pwa-status.tsx),
        // so a running offline session never has its lazily-loaded chunks deleted underneath it.
        registerType: "prompt",
        injectRegister: false,
        workbox: {
          globDirectory: "build/client",
          globPatterns: ["**/*.{js,css,html,ico,png,svg,jpg,jpeg,woff,woff2}"],
          navigateFallback: "index.html",
          cleanupOutdatedCaches: true,
          runtimeCaching: [
            {
              // Map tiles viewed while online stay available offline. Tiles are requested
              // with crossOrigin="anonymous" so responses are non-opaque (opaque responses
              // are padded to ~7 MB each against the storage quota in Chromium).
              urlPattern: ({ url }) =>
                /(^|\.)tile\.openstreetmap\.org$/.test(url.hostname) ||
                /(^|\.)tile\.opentopomap\.org$/.test(url.hostname) ||
                (url.hostname === "server.arcgisonline.com" && url.pathname.includes("/tile/")),
              handler: "CacheFirst",
              options: {
                cacheName: "map-tiles",
                expiration: {
                  maxEntries: 5000,
                  maxAgeSeconds: 60 * 60 * 24 * 60,
                  purgeOnQuotaError: true,
                },
                cacheableResponse: { statuses: [200] },
              },
            },
          ],
          // Add index.html to precaching manually because React Router v7 generates it post-build in SPA mode
          additionalManifestEntries: [
            { url: "index.html", revision: Date.now().toString() }
          ],
        },
        manifest: {
          name: "Traillog",
          short_name: "Traillog",
          description: "Privacy-First Trail Logging & Route Planning Companion",
          theme_color: "#1e3a8a",
          background_color: "#ffffff",
          display: "standalone",
          orientation: "portrait",
          icons: [
            {
              src: "traillog_icon.png",
              sizes: "512x512",
              type: "image/png",
              purpose: "any maskable",
            },
          ],
        },
      }),
    ],
    base: env.BASE_URL || "/", // Set base path from BASE_URL env var, default to '/'
    resolve: {
      tsconfigPaths: true,
    }
  };
});


