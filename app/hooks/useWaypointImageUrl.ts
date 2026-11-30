import { useEffect, useState } from "react";
import { getWaypointImageBlob } from "~/services/db";

/**
 * Lazily loads a waypoint's stored photo and returns an object URL for it.
 * The URL is revoked when the component unmounts or the waypoint changes.
 */
export function useWaypointImageUrl(waypointId: number, hasImage: boolean | undefined): string | null {
  const [url, setUrl] = useState<string | null>(null);

  useEffect(() => {
    if (!hasImage) {
      setUrl(null);
      return;
    }
    let cancelled = false;
    let objectUrl: string | null = null;
    getWaypointImageBlob(waypointId)
      .then((blob) => {
        if (cancelled || !blob) return;
        objectUrl = URL.createObjectURL(blob);
        setUrl(objectUrl);
      })
      .catch((err) => console.error("Failed to load waypoint image:", err));
    return () => {
      cancelled = true;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [waypointId, hasImage]);

  return url;
}
