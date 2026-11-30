/** Triggers a browser download of a text payload. */
export function downloadText(content: string, filename: string, type = "application/geo+json") {
  const blob = new Blob([content], { type });
  const href = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = href;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  // Revoke on the next tick: some browsers (iOS Safari) start the download asynchronously.
  setTimeout(() => URL.revokeObjectURL?.(href), 1000);
}

export type ExportKind = "waypoints" | "routes";

function createExportWorker(kind: ExportKind): Worker {
  // Each `new URL(..., import.meta.url)` must be a static literal for Vite to bundle the worker.
  return kind === "waypoints"
    ? new Worker(new URL("../workers/export-waypoints.worker.ts", import.meta.url), { type: "module" })
    : new Worker(new URL("../workers/export-routes.worker.ts", import.meta.url), { type: "module" });
}

/**
 * Serializes all waypoints or routes to GeoJSON in a Web Worker (keeps the UI
 * responsive with many photos) and downloads the file as `<kind>.geojson`.
 */
export function exportToGeoJSONFile(kind: ExportKind): Promise<void> {
  return new Promise((resolve, reject) => {
    const worker = createExportWorker(kind);
    worker.onmessage = (event: MessageEvent<string>) => {
      worker.terminate();
      try {
        downloadText(event.data, `${kind}.geojson`);
        resolve();
      } catch (err) {
        reject(err);
      }
    };
    worker.onerror = (error) => {
      worker.terminate();
      reject(error);
    };
    worker.postMessage("export");
  });
}

/** `accept` value for GeoJSON imports; includes MIME types so mobile pickers don't grey files out. */
export const GEOJSON_ACCEPT = ".geojson,.json,application/geo+json,application/json";
