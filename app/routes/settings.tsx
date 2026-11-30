import { useState, useRef, useEffect } from "react";
import { Button } from "~/components/button";
import { Dialog, DialogActions, DialogBody, DialogTitle } from "~/components/dialog";
import { Heading } from "~/components/heading";
import {
  clearAllWaypoints,
  importWaypoints,
  importRoutes,
  clearAllRoutes,
  deleteDatabase,
  getStorageEstimate,
  isStoragePersisted,
  requestPersistentStorage,
} from "~/services/db";
import { Text } from "~/components/text";
import { TrashIcon } from "@heroicons/react/24/outline";
import { exportToGeoJSONFile, GEOJSON_ACCEPT, type ExportKind } from "~/utils/download";

type Message = { kind: "success" | "error"; detail?: string } | null;

function errorText(error: unknown): string | undefined {
  return error instanceof Error ? error.message : undefined;
}

export default function Settings() {
  const [deleteAllDialog, setDeleteAllDialog] = useState(false);
  const [deleteRoutesDialog, setDeleteRoutesDialog] = useState(false);
  const [deleteDatabaseDialog, setDeleteDatabaseDialog] = useState(false);
  const [storage, setStorage] = useState<{ usage: number; quota: number } | null>(null);
  const [persisted, setPersisted] = useState<boolean | null>(null);
  const [message, setMessage] = useState<Message>(null);
  const messageTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const routeFileInputRef = useRef<HTMLInputElement>(null);

  const refreshStorage = () => {
    getStorageEstimate().then(setStorage).catch(() => setStorage(null));
    isStoragePersisted().then(setPersisted);
  };

  useEffect(() => {
    refreshStorage();
    return () => clearTimeout(messageTimer.current);
  }, []);

  const show = (next: Exclude<Message, null>) => {
    setMessage(next);
    clearTimeout(messageTimer.current);
    messageTimer.current = setTimeout(() => setMessage(null), next.kind === "error" ? 8000 : 4000);
  };

  /** Runs a settings operation, reporting success or failure to the user. */
  const run = async (operation: () => Promise<string | void>) => {
    try {
      const detail = await operation();
      show({ kind: "success", detail: detail || undefined });
    } catch (error) {
      console.error("Settings operation failed:", error);
      show({ kind: "error", detail: errorText(error) });
    } finally {
      refreshStorage();
    }
  };

  const handleDeleteAllData = () =>
    run(async () => {
      await clearAllWaypoints();
      setDeleteAllDialog(false);
    });

  const handleDeleteAllRoutes = () =>
    run(async () => {
      await clearAllRoutes();
      setDeleteRoutesDialog(false);
    });

  const handleDeleteDatabase = () =>
    run(async () => {
      setDeleteDatabaseDialog(false);
      await deleteDatabase();
    });

  const handleExport = (kind: ExportKind) => run(() => exportToGeoJSONFile(kind));

  const handlePersist = () =>
    run(async () => {
      const granted = await requestPersistentStorage();
      if (!granted) {
        throw new Error(
          "The browser declined persistent storage. Installing Traillog to your home screen usually allows it."
        );
      }
      return "Storage is now persistent.";
    });

  const readImportFile = async (
    event: React.ChangeEvent<HTMLInputElement>,
    importer: (text: string) => Promise<string | void>
  ) => {
    const input = event.target;
    const file = input.files?.[0];
    // Reset so choosing the same file again still triggers onChange.
    input.value = "";
    if (!file) return;
    await run(async () => importer(await file.text()));
  };

  const handleImportWaypoints = (event: React.ChangeEvent<HTMLInputElement>) =>
    readImportFile(event, async (text) => {
      const result = await importWaypoints(text);
      if (!result) return;
      const parts = [`Imported ${result.imported} waypoint(s).`];
      if (result.duplicates) parts.push(`${result.duplicates} already existed.`);
      if (result.skipped) parts.push(`${result.skipped} invalid skipped.`);
      return parts.join(" ");
    });

  const handleImportRoutes = (event: React.ChangeEvent<HTMLInputElement>) =>
    readImportFile(event, async (text) => {
      await importRoutes(text);
    });

  return (
    <div>
      <Heading>Settings</Heading>
      <p>Manage your application settings here.</p>

      {message?.kind === "success" && (
        <Text role="status" className="text-green-700">
          Operation successful!{message.detail ? ` ${message.detail}` : ""}
        </Text>
      )}
      {message?.kind === "error" && (
        <Text role="alert" className="text-red-700">
          An error occurred.{message.detail ? ` ${message.detail}` : ""}
        </Text>
      )}

      <div className="mt-4 space-y-4">
        <div>
          <Heading level={2}>Storage</Heading>
          {storage && (
            <Text>
              Using {(storage.usage / 1024 / 1024).toFixed(2)} MB of{" "}
              {(storage.quota / 1024 / 1024).toFixed(2)} MB
            </Text>
          )}
          {persisted === true && (
            <Text>Storage is persistent: the browser will not evict your waypoints.</Text>
          )}
          {persisted === false && (
            <div className="mt-2 space-y-2">
              <Text>
                Storage is not persistent. The browser may delete your waypoints when the
                device is low on space or after a period without use. Export backups regularly.
              </Text>
              <Button onClick={handlePersist}>Make storage persistent</Button>
            </div>
          )}
        </div>
        <div>
          <Heading level={2}>Waypoints</Heading>
          <div className="flex space-x-2 mt-2">
            <Button onClick={() => fileInputRef.current?.click()}>Import Waypoints</Button>
            <input
              type="file"
              ref={fileInputRef}
              style={{ display: "none" }}
              accept={GEOJSON_ACCEPT}
              onChange={handleImportWaypoints}
              data-testid="import-waypoints-input"
            />
            <Button onClick={() => handleExport("waypoints")}>Export Waypoints</Button>
          </div>
        </div>

        <div>
          <Heading level={2}>Routes</Heading>
          <div className="flex space-x-2 mt-2">
            <Button onClick={() => routeFileInputRef.current?.click()}>Import Routes</Button>
            <input
              type="file"
              ref={routeFileInputRef}
              style={{ display: "none" }}
              accept={GEOJSON_ACCEPT}
              onChange={handleImportRoutes}
              data-testid="import-routes-input"
            />
            <Button onClick={() => handleExport("routes")}>Export Routes</Button>
          </div>
        </div>

        <div>
          <Heading level={2}>Danger Zone</Heading>
          <div className="flex space-x-2 mt-2">
            <Button color="red" onClick={() => setDeleteAllDialog(true)}>
              Delete all waypoints
            </Button>
            <Button color="red" onClick={() => setDeleteRoutesDialog(true)}>
              Delete all routes
            </Button>
            <Button color="red" onClick={() => setDeleteDatabaseDialog(true)}>
              <TrashIcon className="h-5 w-5" />
              Delete all data
            </Button>
          </div>
        </div>
      </div>

      <Dialog open={deleteAllDialog} onClose={() => setDeleteAllDialog(false)}>
        <DialogTitle>Delete all waypoints</DialogTitle>
        <DialogBody>
          <p>
            Are you sure you want to delete ALL waypoint data? This action cannot be undone.
          </p>
        </DialogBody>
        <DialogActions>
          <Button color="red" onClick={handleDeleteAllData}>
            Delete
          </Button>
          <Button onClick={() => setDeleteAllDialog(false)}>Cancel</Button>
        </DialogActions>
      </Dialog>

      <Dialog open={deleteRoutesDialog} onClose={() => setDeleteRoutesDialog(false)}>
        <DialogTitle>Delete all routes</DialogTitle>
        <DialogBody>
          <p>Are you sure you want to delete ALL route data? This action cannot be undone.</p>
        </DialogBody>
        <DialogActions>
          <Button color="red" onClick={handleDeleteAllRoutes}>
            Delete
          </Button>
          <Button onClick={() => setDeleteRoutesDialog(false)}>Cancel</Button>
        </DialogActions>
      </Dialog>

      <Dialog open={deleteDatabaseDialog} onClose={() => setDeleteDatabaseDialog(false)}>
        <DialogTitle>Delete all data</DialogTitle>
        <DialogBody>
          <p>
            Are you sure you want to delete ALL data? This action will remove the entire
            database and cannot be undone.
          </p>
        </DialogBody>
        <DialogActions>
          <Button color="red" onClick={handleDeleteDatabase}>
            Delete
          </Button>
          <Button onClick={() => setDeleteDatabaseDialog(false)}>Cancel</Button>
        </DialogActions>
      </Dialog>
    </div>
  );
}
