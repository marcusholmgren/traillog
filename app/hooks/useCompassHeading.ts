import { useCallback, useEffect, useRef, useState } from "react";

export type CompassStatus = "idle" | "active" | "denied" | "unsupported";

type OrientationEventWithCompass = DeviceOrientationEvent & {
  webkitCompassHeading?: number;
  webkitCompassAccuracy?: number;
};

type PermissionCapableOrientationEvent = typeof DeviceOrientationEvent & {
  requestPermission?: () => Promise<"granted" | "denied" | "default">;
};

/** Smoothing factor for the circular low-pass filter (0..1, higher = more responsive). */
const SMOOTHING = 0.25;

function screenAngle(): number {
  if (typeof window === "undefined") return 0;
  const angle = window.screen?.orientation?.angle;
  if (typeof angle === "number") return angle;
  const legacy = (window as unknown as { orientation?: number }).orientation;
  return typeof legacy === "number" ? legacy : 0;
}

/**
 * Converts an orientation event to a magnetic compass heading in degrees
 * (0 = north, clockwise), or null when the event carries no absolute heading.
 *
 * - iOS Safari: `webkitCompassHeading` (already clockwise from magnetic north).
 * - Android/Chrome: `deviceorientationabsolute` (or `absolute === true`) where
 *   alpha is counter-clockwise from north, so heading = 360 - alpha.
 * Relative `deviceorientation` alpha (arbitrary zero) is ignored.
 * The result is corrected for the current screen rotation.
 */
export function headingFromEvent(event: OrientationEventWithCompass, isAbsoluteEvent: boolean): number | null {
  let heading: number | null = null;
  if (typeof event.webkitCompassHeading === "number" && !Number.isNaN(event.webkitCompassHeading)) {
    heading = event.webkitCompassHeading;
  } else if ((isAbsoluteEvent || event.absolute === true) && typeof event.alpha === "number") {
    heading = 360 - event.alpha;
  }
  if (heading === null) return null;
  return (((heading + screenAngle()) % 360) + 360) % 360;
}

/**
 * Live magnetic compass heading from the device orientation sensors.
 * `start()` must be called from a user gesture (required by iOS to grant access).
 */
export function useCompassHeading() {
  const [heading, setHeading] = useState<number | null>(null);
  const [status, setStatus] = useState<CompassStatus>(() =>
    typeof window !== "undefined" && "DeviceOrientationEvent" in window ? "idle" : "unsupported"
  );
  const vector = useRef<{ x: number; y: number } | null>(null);
  const cleanup = useRef<(() => void) | null>(null);

  const stop = useCallback(() => {
    cleanup.current?.();
    cleanup.current = null;
    vector.current = null;
    setHeading(null);
    setStatus((s) => (s === "active" ? "idle" : s));
  }, []);

  const start = useCallback(async () => {
    if (typeof window === "undefined" || !("DeviceOrientationEvent" in window)) {
      setStatus("unsupported");
      return;
    }
    const OrientationEvent = window.DeviceOrientationEvent as PermissionCapableOrientationEvent;
    if (typeof OrientationEvent.requestPermission === "function") {
      try {
        const permission = await OrientationEvent.requestPermission();
        if (permission !== "granted") {
          setStatus("denied");
          return;
        }
      } catch {
        setStatus("denied");
        return;
      }
    }

    cleanup.current?.();
    const useAbsoluteEvent = "ondeviceorientationabsolute" in window;
    const eventName = useAbsoluteEvent ? "deviceorientationabsolute" : "deviceorientation";

    const handler = (event: Event) => {
      const h = headingFromEvent(event as OrientationEventWithCompass, useAbsoluteEvent);
      if (h === null) return;
      // Circular exponential smoothing avoids the 359° -> 0° jump.
      const rad = (h * Math.PI) / 180;
      const next = { x: Math.cos(rad), y: Math.sin(rad) };
      const prev = vector.current;
      const smoothed = prev
        ? { x: prev.x + SMOOTHING * (next.x - prev.x), y: prev.y + SMOOTHING * (next.y - prev.y) }
        : next;
      vector.current = smoothed;
      const deg = (Math.atan2(smoothed.y, smoothed.x) * 180) / Math.PI;
      setHeading((deg + 360) % 360);
    };

    window.addEventListener(eventName, handler);
    cleanup.current = () => window.removeEventListener(eventName, handler);
    setStatus("active");
  }, []);

  useEffect(() => () => cleanup.current?.(), []);

  return { heading, status, start, stop };
}
