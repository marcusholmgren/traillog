import { useEffect, useRef, useState } from "react";

/**
 * Registers the service worker and surfaces its lifecycle:
 * - "Ready for offline use" once all app files are precached.
 * - "Update available" when a new version is waiting. The update is applied only
 *   when the user taps Reload, so a running session (possibly offline on a
 *   trail) never loses the code chunks it still needs.
 */
export function PwaStatus() {
  const [offlineReady, setOfflineReady] = useState(false);
  const [needRefresh, setNeedRefresh] = useState(false);
  const updateRef = useRef<((reload?: boolean) => Promise<void>) | null>(null);

  useEffect(() => {
    if (typeof window === "undefined" || !("serviceWorker" in navigator)) return;
    let cancelled = false;
    import("virtual:pwa-register")
      .then(({ registerSW }) => {
        if (cancelled) return;
        updateRef.current = registerSW({
          immediate: true,
          onOfflineReady() {
            setOfflineReady(true);
          },
          onNeedRefresh() {
            setNeedRefresh(true);
          },
          onRegisterError(error) {
            console.error("Service worker registration failed:", error);
          },
        });
      })
      .catch((error) => console.error("Service worker unavailable:", error));
    return () => {
      cancelled = true;
    };
  }, []);

  if (!offlineReady && !needRefresh) return null;

  return (
    <div
      role="status"
      className="fixed bottom-4 left-1/2 z-[2000] flex w-[calc(100%-2rem)] max-w-md -translate-x-1/2 items-center justify-between gap-3 rounded-lg bg-slate-900 px-4 py-3 text-sm text-white shadow-lg"
    >
      <span>
        {needRefresh
          ? "A new version of Traillog is available."
          : "Traillog is ready to use offline."}
      </span>
      <span className="flex shrink-0 gap-2">
        {needRefresh && (
          <button
            type="button"
            className="rounded bg-emerald-500 px-3 py-1 font-semibold"
            onClick={() => void updateRef.current?.(true)}
          >
            Reload
          </button>
        )}
        <button
          type="button"
          className="rounded px-2 py-1 text-slate-300"
          onClick={() => {
            setOfflineReady(false);
            setNeedRefresh(false);
          }}
        >
          {needRefresh ? "Later" : "OK"}
        </button>
      </span>
    </div>
  );
}
