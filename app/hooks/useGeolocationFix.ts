import { useCallback, useEffect, useRef, useState } from "react";
import { acquirePosition, type AcquirePositionOptions } from "~/services/geolocation";

export type FixStatus = "idle" | "locating" | "ready" | "error";

export interface GeolocationFixState {
  status: FixStatus;
  /** Latest fix (live while locating, final once ready). */
  position: GeolocationPosition | null;
  error: string | null;
}

/**
 * Acquires an accurate GPS fix with live progress, retry and cancellation.
 * The latest (possibly still improving) fix is exposed while `status === "locating"`.
 */
export function useGeolocationFix(
  options: Omit<AcquirePositionOptions, "onProgress" | "signal"> & { autoStart?: boolean } = {}
) {
  const { autoStart = false, desiredAccuracy, maxWait } = options;
  const [state, setState] = useState<GeolocationFixState>({
    status: "idle",
    position: null,
    error: null,
  });
  const controllerRef = useRef<AbortController | null>(null);

  const start = useCallback(async (): Promise<GeolocationPosition | null> => {
    controllerRef.current?.abort();
    const controller = new AbortController();
    controllerRef.current = controller;
    setState((s) => ({ ...s, status: "locating", error: null }));
    try {
      const position = await acquirePosition({
        desiredAccuracy,
        maxWait,
        signal: controller.signal,
        onProgress: (p) => {
          if (!controller.signal.aborted) setState((s) => ({ ...s, position: p }));
        },
      });
      if (!controller.signal.aborted) {
        setState({ status: "ready", position, error: null });
      }
      return position;
    } catch (err) {
      if (!controller.signal.aborted) {
        setState((s) => ({
          ...s,
          status: "error",
          error: err instanceof Error ? err.message : String(err),
        }));
      }
      return null;
    }
  }, [desiredAccuracy, maxWait]);

  const cancel = useCallback(() => {
    controllerRef.current?.abort();
    controllerRef.current = null;
    setState((s) => (s.status === "locating" ? { ...s, status: s.position ? "ready" : "idle" } : s));
  }, []);

  useEffect(() => {
    if (autoStart) void start();
    return () => controllerRef.current?.abort();
  }, [autoStart, start]);

  return { ...state, start, cancel };
}
