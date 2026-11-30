import { useEffect, useMemo, useRef, useState } from "react";
import L from "leaflet";
import { useNavigate, useSearchParams } from "react-router";
import {
  Circle,
  MapContainer,
  Marker,
  TileLayer,
  useMap,
  Popup,
  GeoJSON,
  LayersControl,
} from "react-leaflet";
import {
  getRouteById,
  getSavedWaypoints,
  getWaypointImageBlob,
  waypointsToGeoJSON,
  type Waypoint,
} from "~/services/db";
import type { Feature, FeatureCollection, LineString, Point, Polygon } from "geojson";
import { useCompassHeading } from "~/hooks/useCompassHeading";
// Bundle Leaflet's marker images so they are precached and work offline.
import markerIcon from "leaflet/dist/images/marker-icon.png";
import markerIcon2x from "leaflet/dist/images/marker-icon-2x.png";
import markerShadow from "leaflet/dist/images/marker-shadow.png";

if (typeof window !== "undefined") {
  delete (L.Icon.Default.prototype as unknown as { _getIconUrl?: unknown })._getIconUrl;
  L.Icon.Default.mergeOptions({
    iconRetinaUrl: markerIcon2x,
    iconUrl: markerIcon,
    shadowUrl: markerShadow,
  });
}

type UserPosition = {
  longitude: number;
  latitude: number;
  accuracy?: number;
};

type RouteFeature = Feature<LineString | Polygon, { name?: string }>;

/** Shown only when the user has never granted location access. */
const FALLBACK_POSITION: UserPosition = { latitude: 51.505, longitude: -0.09 };

// --- Components ---

/** Fits the map to the displayed route. Must be rendered inside <MapContainer>. */
function FitToRoute({ route }: { route: RouteFeature | null }) {
  const map = useMap();
  useEffect(() => {
    if (!route) return;
    const bounds = L.geoJSON(route).getBounds();
    if (bounds.isValid()) {
      map.fitBounds(bounds, { padding: [50, 50] });
    }
  }, [map, route]);
  return null;
}

/**
 * Builds popup content with DOM APIs (never innerHTML) so names/notes from
 * imported files cannot inject script. The photo is loaded lazily on open.
 */
export function buildWaypointPopup(
  waypoint: Waypoint,
  onEdit: (id: number) => void
): HTMLElement {
  const root = document.createElement("div");

  const title = document.createElement("b");
  title.textContent = waypoint.name || "Waypoint";
  root.appendChild(title);

  if (waypoint.notes) {
    const notes = document.createElement("div");
    notes.textContent = waypoint.notes;
    notes.style.whiteSpace = "pre-wrap";
    root.appendChild(notes);
  }

  if (waypoint.hasImage) {
    const img = document.createElement("img");
    img.alt = `${waypoint.name || "Waypoint"} image`;
    img.style.cssText =
      "max-width:150px;max-height:100px;object-fit:cover;margin-top:5px;border-radius:4px;display:none;";
    img.dataset.waypointImage = String(waypoint.id);
    root.appendChild(img);
  }

  const link = document.createElement("a");
  link.href = `${import.meta.env.BASE_URL}waypoints/edit/${waypoint.id}`;
  link.textContent = "Edit Waypoint";
  link.style.cssText = "margin-top:5px;display:block;";
  link.addEventListener("click", (event) => {
    event.preventDefault();
    onEdit(waypoint.id);
  });
  root.appendChild(link);

  return root;
}

function WaypointsLayer({ waypoints }: { waypoints: Waypoint[] }) {
  const navigate = useNavigate();
  const geojson = useMemo(
    () => waypointsToGeoJSON(waypoints) as FeatureCollection<Point, Waypoint>,
    [waypoints]
  );

  const byId = useMemo(() => new Map(waypoints.map((w) => [w.id, w])), [waypoints]);

  const onEachFeature = (feature: Feature<Point, Waypoint>, layer: L.Layer) => {
    const waypoint = feature.properties && byId.get(feature.properties.id);
    if (!waypoint) return;
    const content = buildWaypointPopup(waypoint, (id) => navigate(`/waypoints/edit/${id}`));
    layer.bindPopup(content);
    let objectUrl: string | null = null;
    layer.on("popupopen", async () => {
      const img = content.querySelector<HTMLImageElement>("img[data-waypoint-image]");
      if (!img || objectUrl) return;
      const blob = await getWaypointImageBlob(waypoint.id);
      if (blob) {
        objectUrl = URL.createObjectURL(blob);
        img.src = objectUrl;
        img.style.display = "block";
      }
    });
    layer.on("remove", () => {
      if (objectUrl) URL.revokeObjectURL(objectUrl);
      objectUrl = null;
    });
  };

  return <GeoJSON key={waypoints.map((w) => w.id).join(",")} data={geojson} onEachFeature={onEachFeature} />;
}

function CompassControl() {
  const { heading, status, start, stop } = useCompassHeading();
  if (status === "unsupported") return null;

  const active = status === "active";
  let label = "Compass";
  if (status === "denied") label = "Compass blocked";
  else if (active) label = heading !== null ? `${Math.round(heading)}° magnetic` : "No compass data";

  return (
    <button
      type="button"
      onClick={active ? stop : start}
      aria-pressed={active}
      data-testid="compass-control"
      className="absolute bottom-6 left-3 z-[1000] flex items-center gap-2 rounded-lg bg-white/90 px-3 py-2 text-sm font-medium text-slate-800 shadow ring-1 ring-slate-300 dark:bg-zinc-800/90 dark:text-white"
    >
      <svg
        viewBox="0 0 24 24"
        className="h-6 w-6"
        aria-hidden="true"
        style={{ transform: `rotate(${active && heading !== null ? -heading : 0}deg)` }}
      >
        <polygon points="12,2 16,12 12,10 8,12" fill="#dc2626" />
        <polygon points="12,22 8,12 12,14 16,12" fill="#64748b" />
      </svg>
      {label}
    </button>
  );
}

/** Renders the map with the user's location, saved waypoints and an optional route. */
function ActualMap({
  userPosition,
  hasFix,
}: {
  userPosition: UserPosition;
  hasFix: boolean;
}) {
  const [searchParams] = useSearchParams();
  const [waypoints, setWaypoints] = useState<Waypoint[] | null>(null);
  const [route, setRoute] = useState<RouteFeature | null>(null);
  const routeIdParam = searchParams.get("routeId");

  useEffect(() => {
    let cancelled = false;
    getSavedWaypoints()
      .then((w) => {
        if (!cancelled) setWaypoints(w);
      })
      .catch((error) => console.error("Failed to load waypoints for map:", error));
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    let cancelled = false;
    const routeId = routeIdParam ? Number(routeIdParam) : NaN;
    if (!Number.isInteger(routeId)) {
      setRoute(null);
      return;
    }
    getRouteById(routeId)
      .then((r) => {
        if (cancelled) return;
        setRoute(
          r ? { type: "Feature", properties: { name: r.name }, geometry: r.geometry } : null
        );
      })
      .catch((error) => console.error("Failed to load route for map:", error));
    return () => {
      cancelled = true;
    };
  }, [routeIdParam]);

  // MapContainer's center is only used on first render; capture it once.
  const initialCenter = useRef<[number, number]>([userPosition.latitude, userPosition.longitude]);
  const position: [number, number] = [userPosition.latitude, userPosition.longitude];

  return (
    <MapContainer center={initialCenter.current} zoom={13} className="h-full w-full">
      <LayersControl position="topright">
        <LayersControl.BaseLayer checked name="OpenStreetMap">
          <TileLayer
            url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png"
            crossOrigin="anonymous"
            attribution='&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors'
          />
        </LayersControl.BaseLayer>
        <LayersControl.BaseLayer name="Satellite">
          <TileLayer
            url="https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}"
            crossOrigin="anonymous"
            attribution="Tiles &copy; Esri"
          />
        </LayersControl.BaseLayer>
        <LayersControl.BaseLayer name="Topographic">
          <TileLayer
            url="https://{s}.tile.opentopomap.org/{z}/{x}/{y}.png"
            crossOrigin="anonymous"
            attribution='Map data: &copy; <a href="https://opentopomap.org">OpenTopoMap</a> (CC-BY-SA)'
          />
        </LayersControl.BaseLayer>
      </LayersControl>

      {hasFix && (
        <>
          <Marker position={position}>
            <Popup>
              You are here
              {userPosition.accuracy !== undefined && ` (±${Math.round(userPosition.accuracy)} m)`}.
            </Popup>
          </Marker>
          {userPosition.accuracy !== undefined && (
            <Circle
              center={position}
              radius={userPosition.accuracy}
              pathOptions={{ color: "#2563eb", weight: 1, fillOpacity: 0.1 }}
            />
          )}
        </>
      )}

      {waypoints && <WaypointsLayer waypoints={waypoints} />}

      {route && (
        <GeoJSON
          key={JSON.stringify(route.geometry)}
          data={route}
          style={(feature) =>
            feature?.geometry.type === "Polygon"
              ? { color: "blue", weight: 2, opacity: 0.5, fillColor: "lightblue", fillOpacity: 0.3 }
              : { color: "red", weight: 4, opacity: 0.8 }
          }
        >
          {route.properties.name && <Popup>{route.properties.name}</Popup>}
        </GeoJSON>
      )}

      <FitToRoute route={route} />
    </MapContainer>
  );
}

/** The main page component that handles geolocation and renders the map. */
export default function MapPage() {
  const [position, setPosition] = useState<UserPosition | null>(null);
  const [hasFix, setHasFix] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [stale, setStale] = useState(false);

  useEffect(() => {
    if (!navigator.geolocation) {
      setError("Geolocation is not supported by your browser.");
      setPosition(FALLBACK_POSITION);
      setLoading(false);
      return;
    }

    let gotFix = false;

    const successHandler = (location: GeolocationPosition) => {
      gotFix = true;
      setPosition({
        latitude: location.coords.latitude,
        longitude: location.coords.longitude,
        accuracy: location.coords.accuracy,
      });
      setHasFix(true);
      setError(null);
      setStale(false);
      setLoading(false);
    };

    const errorHandler = (err: GeolocationPositionError) => {
      if (err.code === err.PERMISSION_DENIED) {
        setError("Location access denied. Please enable location services to see the map.");
        if (!gotFix) setPosition(FALLBACK_POSITION);
        setLoading(false);
        return;
      }
      // TIMEOUT / POSITION_UNAVAILABLE are transient outdoors: keep the last
      // known fix and flag it as stale instead of moving the user elsewhere.
      if (gotFix) {
        setStale(true);
      } else {
        setError("Waiting for GPS fix… move to open sky if this takes long.");
      }
    };

    const geolocation = navigator.geolocation;
    const watchId = geolocation.watchPosition(successHandler, errorHandler, {
      enableHighAccuracy: true,
      maximumAge: 0,
      timeout: 30_000,
    });

    // If no fix arrives for a while, show the map anyway (saved waypoints are still useful).
    const showMapTimer = setTimeout(() => {
      if (!gotFix) {
        setPosition((p) => p ?? FALLBACK_POSITION);
        setLoading(false);
      }
    }, 15_000);

    return () => {
      geolocation.clearWatch(watchId);
      clearTimeout(showMapTimer);
    };
  }, []);

  if (loading || !position) {
    return <p>{error ?? "Loading location..."}</p>;
  }

  return (
    <div className="relative w-[90vw] md:w-[96vw] lg:w-[70vw] xl:w-[76vw] 2xl:w-[74vw] h-[80vh] lg:h-[90vh]">
      <h1>Map</h1>
      {error && <p style={{ color: "orange" }}>{error}</p>}
      {stale && !error && (
        <p style={{ color: "orange" }}>GPS signal lost — showing last known position.</p>
      )}
      <ActualMap userPosition={position} hasFix={hasFix} />
      <CompassControl />
    </div>
  );
}
