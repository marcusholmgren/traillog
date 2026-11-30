import { useState, useEffect, useCallback } from "react";
import type { Waypoint } from "~/services/db";
import {
  acquirePosition,
  calculateDistance,
} from "~/services/geolocation";

interface SortedWaypoint extends Waypoint {
  distance?: number;
}

export function useSortedWaypoints(initialWaypoints: Waypoint[]) {
  const [waypoints, setWaypoints] = useState<SortedWaypoint[]>(initialWaypoints);
  const [isSortingEnabled, setIsSortingEnabled] = useState(false);
  const [userLocation, setUserLocation] =
    useState<GeolocationCoordinates | null>(null);
  const [locationError, setLocationError] = useState<string | null>(null);
  const [isLocating, setIsLocating] = useState(false);

  useEffect(() => {
    setWaypoints(initialWaypoints);
  }, [initialWaypoints]);

  const sortWaypoints = useCallback(async () => {
    if (!isSortingEnabled) {
      setWaypoints(initialWaypoints);
      return;
    }

    setIsLocating(true);
    setLocationError(null);
    try {
      // Distance sorting tolerates a coarse fix; never wait forever.
      const position = await acquirePosition({ desiredAccuracy: 100, maxWait: 30_000 });
      const { latitude, longitude } = position.coords;
      setUserLocation(position.coords);

      const waypointsWithDistances = initialWaypoints.map((waypoint) => ({
        ...waypoint,
        distance: calculateDistance(
          { latitude, longitude },
          { latitude: waypoint.latitude, longitude: waypoint.longitude }
        ),
      }));

      waypointsWithDistances.sort((a, b) => a.distance - b.distance);
      setWaypoints(waypointsWithDistances);
    } catch (error) {
      console.error("Error getting user location or sorting waypoints:", error);
      setLocationError(
        error instanceof Error ? error.message : "Could not get your location to sort by distance."
      );
      setIsSortingEnabled(false); // Disable sorting if location is not available
    } finally {
      setIsLocating(false);
    }
  }, [isSortingEnabled, initialWaypoints]);

  useEffect(() => {
    sortWaypoints();
  }, [sortWaypoints]);

  const toggleSorting = () => {
    setIsSortingEnabled((prev) => !prev);
  };

  return {
    sortedWaypoints: waypoints,
    toggleSorting,
    isSortingEnabled,
    userLocation,
    locationError,
    isLocating,
  };
}
