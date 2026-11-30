import {
  deleteDB,
  openDB,
  type DBSchema,
  type IDBPDatabase,
  type IDBPTransaction,
  type StoreNames,
} from "idb";
import type * as GeoJSON from "geojson";

// --- Type Definitions ---

export interface Waypoint {
  id: number;
  name?: string;
  latitude: number;
  longitude: number;
  altitude?: number;
  /** Horizontal accuracy (meters, 95% radius) reported by the device when captured. */
  accuracy?: number;
  /** Vertical accuracy (meters) reported by the device when captured. */
  altitudeAccuracy?: number;
  createdAt: number;
  notes?: string;
  /** True when a photo is stored for this waypoint in the `images` store. */
  hasImage?: boolean;
  /**
   * The photo as a data URL. Only populated by functions that explicitly load
   * images (getWaypointById, getSavedWaypointsWithImages); list queries leave it
   * out so that photos are not pulled into memory for every list render.
   */
  imageDataUrl?: string;
}

export type NewWaypoint = Omit<Waypoint, "id" | "createdAt" | "hasImage">;

export interface WaypointUpdate {
  name?: string;
  altitude?: number | null;
  notes?: string;
  imageDataUrl?: string | null;
}

export interface Route {
  id: number;
  name: string;
  geometry: GeoJSON.LineString | GeoJSON.Polygon;
  createdAt: number;
}

/** Binary image payload. Stored as ArrayBuffer (not Blob) for broad IndexedDB compatibility. */
export interface StoredImage {
  waypointId: number;
  type: string;
  data: ArrayBuffer;
}

interface TrailLogDBSchema extends DBSchema {
  waypoints: {
    key: number;
    value: Waypoint;
    indexes: { createdAt: number };
  };
  routes: {
    key: number;
    value: Route;
    indexes: { createdAt: number };
  };
  images: {
    key: number;
    value: StoredImage;
  };
}

type TrailLogDB = IDBPDatabase<TrailLogDBSchema>;

// --- Database Setup ---

export const DB_NAME = "traillog-db";
export const DB_VERSION = 3;
const STORE_NAME_WAYPOINTS = "waypoints";
const STORE_NAME_ROUTES = "routes";
const STORE_NAME_IMAGES = "images";

let dbPromise: Promise<TrailLogDB> | null = null;
let dbFactory: IDBFactory | null = null;

function resetConnection() {
  dbPromise = null;
  dbFactory = null;
}

/**
 * Returns a shared database connection. A single connection is reused for the
 * lifetime of the page; it is closed automatically when another context needs
 * to upgrade or delete the database (the `blocking` handler) so that version
 * upgrades and "delete all data" never deadlock.
 */
export function openWaypointsDB(): Promise<TrailLogDB> {
  // Re-open if the global factory was swapped (tests replace `indexedDB`).
  if (dbPromise && dbFactory === globalThis.indexedDB) {
    return dbPromise;
  }
  dbFactory = globalThis.indexedDB;
  const promise = openDB<TrailLogDBSchema>(DB_NAME, DB_VERSION, {
    upgrade(db, oldVersion, _newVersion, transaction) {
      if (oldVersion < 1 && !db.objectStoreNames.contains(STORE_NAME_WAYPOINTS)) {
        const waypointStore = db.createObjectStore(STORE_NAME_WAYPOINTS, {
          keyPath: "id",
          autoIncrement: true,
        });
        waypointStore.createIndex("createdAt", "createdAt");
      }
      if (oldVersion < 2 && !db.objectStoreNames.contains(STORE_NAME_ROUTES)) {
        const routeStore = db.createObjectStore(STORE_NAME_ROUTES, {
          keyPath: "id",
          autoIncrement: true,
        });
        routeStore.createIndex("createdAt", "createdAt");
      }
      if (oldVersion < 3) {
        if (!db.objectStoreNames.contains(STORE_NAME_IMAGES)) {
          db.createObjectStore(STORE_NAME_IMAGES, { keyPath: "waypointId" });
        }
        void migrateInlineImages(transaction);
      }
    },
    blocking() {
      // Another tab (or deleteDatabase) needs exclusive access: step aside.
      void promise.then((db) => db.close());
      resetConnection();
    },
    terminated() {
      // The browser closed the connection abnormally (e.g. storage cleared).
      resetConnection();
    },
  });
  const shared = promise.then((db) => {
    // If any caller closes the shared connection, drop it from the cache so the
    // next call reopens instead of failing with InvalidStateError.
    const close = db.close.bind(db);
    db.close = () => {
      if (dbPromise === shared) resetConnection();
      close();
    };
    return db;
  });
  dbPromise = shared;
  shared.catch(() => {
    if (dbPromise === shared) resetConnection();
  });
  return shared;
}

/**
 * v2 -> v3: move base64 data URLs out of waypoint records into the binary
 * `images` store, repairing corrupted payloads once instead of on every read.
 * Runs synchronously inside the versionchange transaction.
 */
async function migrateInlineImages(
  transaction: IDBPTransaction<TrailLogDBSchema, StoreNames<TrailLogDBSchema>[], "versionchange">
) {
  // Only IndexedDB requests are awaited here, so the versionchange transaction stays alive.
  const waypointStore = transaction.objectStore(STORE_NAME_WAYPOINTS);
  const imageStore = transaction.objectStore(STORE_NAME_IMAGES);
  let cursor = await waypointStore.openCursor();
  while (cursor) {
    const waypoint = cursor.value;
    if ("imageDataUrl" in waypoint) {
      const image = dataUrlToImage(waypoint.id, waypoint.imageDataUrl);
      const { imageDataUrl: _inline, ...rest } = waypoint;
      const updated: Waypoint = image ? { ...rest, hasImage: true } : rest;
      if (image) await imageStore.put(image);
      await cursor.update(updated);
    }
    cursor = await cursor.continue();
  }
}

// --- Image helpers ---

/**
 * Normalizes and repairs an image data URL or image source string.
 * - Returns undefined for null, undefined, or empty/whitespace-only strings.
 * - Repairs base64 payloads where '+' characters were corrupted into spaces
 *   (e.g. by application/x-www-form-urlencoded form submissions).
 * - Repairs missing or generic MIME types in base64 data URLs.
 */
export function normalizeImageDataUrl(
  imageDataUrl?: string | null
): string | undefined {
  if (!imageDataUrl || typeof imageDataUrl !== "string") {
    return undefined;
  }
  const trimmed = imageDataUrl.trim();
  if (!trimmed) {
    return undefined;
  }
  if (trimmed.startsWith("data:")) {
    const commaIndex = trimmed.indexOf(",");
    if (commaIndex !== -1) {
      let header = trimmed.slice(0, commaIndex).trim();
      let payload = trimmed.slice(commaIndex + 1).trim();
      if (!payload) {
        return undefined;
      }
      if (header.includes(";base64")) {
        payload = payload.replace(/ /g, "+").replace(/[\r\n\t]/g, "");
        if (
          header === "data:;base64" ||
          header === "data:application/octet-stream;base64"
        ) {
          let mime = "image/jpeg";
          if (payload.startsWith("iVBOR")) mime = "image/png";
          else if (payload.startsWith("R0lGOD")) mime = "image/gif";
          else if (payload.startsWith("UklGR")) mime = "image/webp";
          header = `data:${mime};base64`;
        }
      }
      return `${header},${payload}`;
    }
  }
  return trimmed;
}

/** Only image data URLs are accepted as waypoint photos (prevents javascript:/remote URLs). */
export function isSafeImageDataUrl(value: string | undefined | null): value is string {
  return typeof value === "string" && /^data:image\/[a-z0-9.+-]+(;[^,]*)?,/i.test(value);
}

function dataUrlToImage(waypointId: number, dataUrl: string | undefined | null): StoredImage | null {
  const normalized = normalizeImageDataUrl(dataUrl);
  if (!isSafeImageDataUrl(normalized)) return null;
  const commaIndex = normalized.indexOf(",");
  const header = normalized.slice(5, commaIndex); // after "data:"
  const payload = normalized.slice(commaIndex + 1);
  const [type] = header.split(";");
  try {
    let bytes: Uint8Array;
    if (header.includes(";base64")) {
      const binary = atob(payload);
      bytes = new Uint8Array(binary.length);
      for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
    } else {
      bytes = new TextEncoder().encode(decodeURIComponent(payload));
    }
    return {
      waypointId,
      type: type || "image/jpeg",
      data: bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer,
    };
  } catch {
    return null;
  }
}

function imageToDataUrl(image: StoredImage): string {
  const bytes = new Uint8Array(image.data);
  let binary = "";
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return `data:${image.type};base64,${btoa(binary)}`;
}

/** Returns the stored photo for a waypoint as a Blob (for object URLs), or undefined. */
export async function getWaypointImageBlob(waypointId: number): Promise<Blob | undefined> {
  const db = await openWaypointsDB();
  const image = await db.get(STORE_NAME_IMAGES, waypointId);
  return image ? new Blob([image.data], { type: image.type }) : undefined;
}

// --- Persistence ---

/**
 * Asks the browser to mark this origin's storage as persistent so IndexedDB is
 * not evicted under storage pressure or by Safari's 7-day inactivity policy.
 * Returns whether storage is (now) persistent.
 */
export async function requestPersistentStorage(): Promise<boolean> {
  try {
    if (typeof navigator === "undefined" || !navigator.storage?.persist) return false;
    if (navigator.storage.persisted && (await navigator.storage.persisted())) return true;
    return await navigator.storage.persist();
  } catch {
    return false;
  }
}

export async function isStoragePersisted(): Promise<boolean | null> {
  try {
    if (typeof navigator === "undefined" || !navigator.storage?.persisted) return null;
    return await navigator.storage.persisted();
  } catch {
    return null;
  }
}

// --- Waypoint Functions ---

function stripUndefined<T extends object>(obj: T): T {
  for (const key of Object.keys(obj) as (keyof T)[]) {
    if (obj[key] === undefined) delete obj[key];
  }
  return obj;
}

export async function addWaypoint(waypointData: NewWaypoint): Promise<number> {
  const db = await openWaypointsDB();
  const { imageDataUrl, ...fields } = waypointData;
  const tx = db.transaction([STORE_NAME_WAYPOINTS, STORE_NAME_IMAGES], "readwrite");
  const waypoint = stripUndefined({
    ...fields,
    createdAt: Date.now(),
  }) as Waypoint;
  const id = Number(await tx.objectStore(STORE_NAME_WAYPOINTS).add(waypoint));
  const image = dataUrlToImage(id, imageDataUrl);
  if (image) {
    await tx.objectStore(STORE_NAME_IMAGES).put(image);
    await tx.objectStore(STORE_NAME_WAYPOINTS).put({ ...waypoint, id, hasImage: true });
  }
  await tx.done;
  void requestPersistentStorage();
  return id;
}

/** Returns all waypoints, newest first, WITHOUT photo data (see `hasImage`). */
export async function getSavedWaypoints(): Promise<Waypoint[]> {
  const db = await openWaypointsDB();
  const waypoints = await db.getAllFromIndex(STORE_NAME_WAYPOINTS, "createdAt");
  return waypoints.reverse();
}

/** Returns all waypoints, newest first, with photos inlined as data URLs (for export). */
export async function getSavedWaypointsWithImages(): Promise<Waypoint[]> {
  const db = await openWaypointsDB();
  const tx = db.transaction([STORE_NAME_WAYPOINTS, STORE_NAME_IMAGES], "readonly");
  const waypoints = (await tx.objectStore(STORE_NAME_WAYPOINTS).index("createdAt").getAll()).reverse();
  const images = await tx.objectStore(STORE_NAME_IMAGES).getAll();
  await tx.done;
  const byId = new Map(images.map((img) => [img.waypointId, img]));
  return waypoints.map((waypoint) => {
    const image = byId.get(waypoint.id);
    return image ? { ...waypoint, imageDataUrl: imageToDataUrl(image) } : waypoint;
  });
}

/** Returns a single waypoint with its photo inlined as a data URL (if any). */
export async function getWaypointById(id: number): Promise<Waypoint | undefined> {
  const db = await openWaypointsDB();
  const tx = db.transaction([STORE_NAME_WAYPOINTS, STORE_NAME_IMAGES], "readonly");
  const waypoint = await tx.objectStore(STORE_NAME_WAYPOINTS).get(id);
  const image = waypoint ? await tx.objectStore(STORE_NAME_IMAGES).get(id) : undefined;
  await tx.done;
  if (!waypoint) return undefined;
  return image ? { ...waypoint, imageDataUrl: imageToDataUrl(image) } : waypoint;
}

export async function updateWaypoint(
  id: number,
  updates: WaypointUpdate
): Promise<Waypoint> {
  const db = await openWaypointsDB();
  const tx = db.transaction([STORE_NAME_WAYPOINTS, STORE_NAME_IMAGES], "readwrite");
  const waypointStore = tx.objectStore(STORE_NAME_WAYPOINTS);
  const imageStore = tx.objectStore(STORE_NAME_IMAGES);
  const waypoint = await waypointStore.get(id);

  if (!waypoint) {
    tx.abort();
    await tx.done.catch(() => {});
    throw new Error(`Waypoint with id ${id} not found`);
  }

  const updatedWaypoint: Waypoint = { ...waypoint };
  delete updatedWaypoint.imageDataUrl; // never persist inline images

  if (updates.name !== undefined) {
    updatedWaypoint.name = updates.name;
  }
  if (updates.notes !== undefined) {
    updatedWaypoint.notes = updates.notes;
  }
  if (updates.altitude !== undefined) {
    if (updates.altitude === null || Number.isNaN(updates.altitude)) {
      delete updatedWaypoint.altitude;
    } else {
      updatedWaypoint.altitude = updates.altitude;
    }
  }

  let resultImage: string | undefined;
  if (updates.imageDataUrl !== undefined) {
    const image = updates.imageDataUrl === null ? null : dataUrlToImage(id, updates.imageDataUrl);
    if (image) {
      await imageStore.put(image);
      updatedWaypoint.hasImage = true;
      resultImage = imageToDataUrl(image);
    } else {
      await imageStore.delete(id);
      delete updatedWaypoint.hasImage;
    }
  } else if (waypoint.hasImage) {
    const existing = await imageStore.get(id);
    resultImage = existing ? imageToDataUrl(existing) : undefined;
  }

  await waypointStore.put(updatedWaypoint);
  await tx.done;
  return resultImage ? { ...updatedWaypoint, imageDataUrl: resultImage } : updatedWaypoint;
}

export async function deleteWaypoint(id: number): Promise<void> {
  const db = await openWaypointsDB();
  const tx = db.transaction([STORE_NAME_WAYPOINTS, STORE_NAME_IMAGES], "readwrite");
  await tx.objectStore(STORE_NAME_WAYPOINTS).delete(id);
  await tx.objectStore(STORE_NAME_IMAGES).delete(id);
  await tx.done;
}

export async function clearAllWaypoints(): Promise<void> {
  const db = await openWaypointsDB();
  const tx = db.transaction([STORE_NAME_WAYPOINTS, STORE_NAME_IMAGES], "readwrite");
  await tx.objectStore(STORE_NAME_WAYPOINTS).clear();
  await tx.objectStore(STORE_NAME_IMAGES).clear();
  await tx.done;
}

export async function exportWaypoints(): Promise<string> {
  const waypoints = await getSavedWaypointsWithImages();
  return JSON.stringify(waypointsToGeoJSON(waypoints), null, 2);
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value);
}

export interface ImportResult {
  imported: number;
  skipped: number;
  duplicates: number;
}

/**
 * Imports waypoints from a GeoJSON FeatureCollection of Points.
 * - All features are validated first; the write happens in ONE transaction,
 *   so a failure leaves the database untouched.
 * - `properties.createdAt` is preserved, so backups round-trip with their dates.
 * - Waypoints already present (same createdAt + coordinates) are skipped, so
 *   re-importing the same file does not create duplicates.
 */
export async function importWaypoints(geoJsonString: string): Promise<ImportResult> {
  const geoJson = JSON.parse(geoJsonString) as GeoJSON.FeatureCollection;
  if (!geoJson || !Array.isArray(geoJson.features)) {
    throw new Error("File is not a GeoJSON FeatureCollection.");
  }

  type Candidate = { waypoint: Omit<Waypoint, "id">; imageDataUrl?: string };
  const candidates: Candidate[] = [];
  let skipped = 0;
  const now = Date.now();

  for (const feature of geoJson.features) {
    const geometry = feature?.geometry;
    const coordinates = geometry && geometry.type === "Point" ? geometry.coordinates : null;
    const [longitude, latitude, altitude] = coordinates ?? [];
    if (
      !isFiniteNumber(latitude) ||
      !isFiniteNumber(longitude) ||
      Math.abs(latitude) > 90 ||
      Math.abs(longitude) > 180
    ) {
      console.warn("Skipping waypoint with invalid coordinates:", feature);
      skipped++;
      continue;
    }
    const properties = (feature.properties ?? {}) as Record<string, unknown>;
    const str = (v: unknown) => (typeof v === "string" ? v : undefined);
    const num = (v: unknown) => (isFiniteNumber(v) ? v : undefined);
    const imageDataUrl = normalizeImageDataUrl(str(properties.imageDataUrl));
    candidates.push({
      waypoint: stripUndefined({
        name: str(properties.name),
        latitude,
        longitude,
        altitude: num(altitude) ?? num(properties.altitude),
        accuracy: num(properties.accuracy),
        altitudeAccuracy: num(properties.altitudeAccuracy),
        notes: str(properties.notes),
        createdAt: num(properties.createdAt) ?? now,
      }),
      imageDataUrl: isSafeImageDataUrl(imageDataUrl) ? imageDataUrl : undefined,
    });
  }

  const db = await openWaypointsDB();
  const tx = db.transaction([STORE_NAME_WAYPOINTS, STORE_NAME_IMAGES], "readwrite");
  const waypointStore = tx.objectStore(STORE_NAME_WAYPOINTS);
  const imageStore = tx.objectStore(STORE_NAME_IMAGES);
  const existing = await waypointStore.getAll();
  const key = (w: { createdAt: number; latitude: number; longitude: number }) =>
    `${w.createdAt}|${w.latitude.toFixed(7)}|${w.longitude.toFixed(7)}`;
  const seen = new Set(existing.map(key));

  let imported = 0;
  let duplicates = 0;
  for (const { waypoint, imageDataUrl } of candidates) {
    const k = key(waypoint);
    if (seen.has(k)) {
      duplicates++;
      continue;
    }
    seen.add(k);
    const id = Number(await waypointStore.add(waypoint as Waypoint));
    const image = dataUrlToImage(id, imageDataUrl);
    if (image) {
      await imageStore.put(image);
      await waypointStore.put({ ...(waypoint as Waypoint), id, hasImage: true });
    }
    imported++;
  }
  await tx.done;
  if (imported > 0) void requestPersistentStorage();
  return { imported, skipped, duplicates };
}

// --- Route Functions ---

export async function addRoute(
  routeName: string,
  geometry: GeoJSON.LineString | GeoJSON.Polygon
): Promise<number> {
  const db = await openWaypointsDB();
  const route: Omit<Route, "id"> = {
    name: routeName,
    geometry: geometry,
    createdAt: Date.now(),
  };
  const id = await db.add(STORE_NAME_ROUTES, route as Route);
  void requestPersistentStorage();
  return Number(id);
}

export async function getSavedRoutes(): Promise<Route[]> {
  const db = await openWaypointsDB();
  return db
    .getAllFromIndex(STORE_NAME_ROUTES, "createdAt")
    .then((routes) => routes.reverse());
}

export async function getRouteById(id: number): Promise<Route | undefined> {
  const db = await openWaypointsDB();
  return db.get(STORE_NAME_ROUTES, id);
}

export async function updateRouteName(id: number, name: string): Promise<Route> {
  const db = await openWaypointsDB();
  const tx = db.transaction(STORE_NAME_ROUTES, "readwrite");
  const route = await tx.store.get(id);

  if (!route) {
    throw new Error(`Route with id ${id} not found`);
  }

  const updatedRoute: Route = { ...route, name };

  await tx.store.put(updatedRoute);
  await tx.done;
  return updatedRoute;
}

export async function deleteRoute(id: number): Promise<void> {
  const db = await openWaypointsDB();
  await db.delete(STORE_NAME_ROUTES, id);
}

export async function clearAllRoutes(): Promise<void> {
  const db = await openWaypointsDB();
  await db.clear(STORE_NAME_ROUTES);
}

/**
 * Deletes the whole database. Closes this page's shared connection first and
 * actually waits for the delete to finish. If another tab keeps the database
 * open, the returned promise rejects instead of hanging silently.
 */
export async function deleteDatabase(options: { blockedTimeoutMs?: number } = {}): Promise<void> {
  const { blockedTimeoutMs = 5000 } = options;
  if (dbPromise) {
    const pending = dbPromise;
    resetConnection();
    try {
      (await pending).close();
    } catch {
      // Opening failed; nothing to close.
    }
  }
  await new Promise<void>((resolve, reject) => {
    let blockedTimer: ReturnType<typeof setTimeout> | undefined;
    deleteDB(DB_NAME, {
      blocked() {
        blockedTimer = setTimeout(
          () =>
            reject(
              new Error("Database is open in another tab. Close other Traillog tabs and try again.")
            ),
          blockedTimeoutMs
        );
      },
    }).then(() => {
      clearTimeout(blockedTimer);
      resolve();
    }, reject);
  });
}

export async function getStorageEstimate(): Promise<{ usage: number; quota: number }> {
  const estimate = await navigator.storage.estimate();
  return {
    usage: estimate.usage ?? 0,
    quota: estimate.quota ?? 0,
  };
}

export async function exportRoutes(): Promise<string> {
  const routes = await getSavedRoutes();
  const features: GeoJSON.Feature<GeoJSON.LineString | GeoJSON.Polygon>[] = routes.map((route) => ({
    type: "Feature",
    properties: {
      id: route.id,
      name: route.name,
      createdAt: route.createdAt,
    },
    geometry: route.geometry,
  }));

  const featureCollection: GeoJSON.FeatureCollection<GeoJSON.LineString | GeoJSON.Polygon> = {
    type: "FeatureCollection",
    features: features,
  };
  return JSON.stringify(featureCollection, null, 2);
}

export async function importRoutes(jsonString: string): Promise<void> {
  const featureCollection: GeoJSON.FeatureCollection<GeoJSON.LineString | GeoJSON.Polygon> = JSON.parse(jsonString);
  const db = await openWaypointsDB();
  const tx = db.transaction(STORE_NAME_ROUTES, "readwrite");

  if (featureCollection && featureCollection.features && Array.isArray(featureCollection.features)) {
    for (const feature of featureCollection.features) {
      if (feature && feature.geometry && (feature.geometry.type === "LineString" || feature.geometry.type === "Polygon")) {
        const routeName = feature.properties?.name || "Imported Route";
        const routeCreatedAt = typeof feature.properties?.createdAt === "number" ? feature.properties.createdAt : Date.now();
        const routeGeometry = feature.geometry as GeoJSON.LineString | GeoJSON.Polygon;

        if (!routeGeometry.coordinates || !Array.isArray(routeGeometry.coordinates)) {
          console.warn("Skipping route with invalid coordinates in geometry:", feature);
          continue;
        }

        const newRoute: Omit<Route, "id"> = {
          name: routeName,
          geometry: routeGeometry,
          createdAt: routeCreatedAt,
        };
        await tx.store.add(newRoute as Route);
      } else {
        console.warn("Skipping non-LineString/Polygon feature or feature with invalid geometry during route import:", feature);
      }
    }
  } else {
    console.warn("ImportRoutes: Input JSON is not a valid FeatureCollection or has no features.", featureCollection);
  }
  await tx.done;
}

// --- GeoJSON Conversion ---

export function waypointsToGeoJSON(
  waypoints: Waypoint[]
): GeoJSON.FeatureCollection<GeoJSON.Point> {
  const features: GeoJSON.Feature<GeoJSON.Point>[] = waypoints.map((waypoint) => {
    const hasAltitude = waypoint.altitude !== undefined && waypoint.altitude !== null;
    const coordinates: GeoJSON.Position = hasAltitude
      ? [waypoint.longitude, waypoint.latitude, waypoint.altitude as number]
      : [waypoint.longitude, waypoint.latitude];

    const properties: Record<string, unknown> = {
      id: waypoint.id,
      name: waypoint.name,
      createdAt: waypoint.createdAt,
    };

    if (waypoint.notes) properties.notes = waypoint.notes;
    if (waypoint.imageDataUrl) properties.imageDataUrl = waypoint.imageDataUrl;
    if (hasAltitude) properties.altitude = waypoint.altitude;
    if (waypoint.accuracy !== undefined) properties.accuracy = waypoint.accuracy;
    if (waypoint.altitudeAccuracy !== undefined) properties.altitudeAccuracy = waypoint.altitudeAccuracy;

    return {
      type: "Feature",
      geometry: { type: "Point", coordinates },
      properties,
    };
  });

  return { type: "FeatureCollection", features };
}
