import { exportWaypoints } from "../services/db";

self.onmessage = async () => {
  // Includes photos as data URLs so the export is a complete backup.
  self.postMessage(await exportWaypoints());
};
