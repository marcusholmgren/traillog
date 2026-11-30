import { useEffect, useState } from "react";
import type { Route } from "./+types/add_waypoint";
import { useNavigate, Form, redirect, useNavigation } from "react-router";
import { addWaypoint, normalizeImageDataUrl } from "~/services/db";
import { Button } from "~/components/button";
import { Input } from "~/components/input";
import { Textarea } from "~/components/textarea";
import { Description, Field, Label } from "~/components/fieldset";
import { ArrowLeftIcon, ArrowPathIcon } from "@heroicons/react/24/outline";
import { useImageCapture } from "~/hooks/useImageCapture";
import { ImageCapture } from "~/components/ImageCapture";
import { useGeolocationFix } from "~/hooks/useGeolocationFix";

/** Accept a fix as "good" at this horizontal accuracy (meters). */
const DESIRED_ACCURACY_M = 25;

function parseOptionalNumber(value: FormDataEntryValue | null): number | undefined {
  if (typeof value !== "string" || value.trim() === "") return undefined;
  const n = Number(value.replace(",", "."));
  return Number.isFinite(n) ? n : undefined;
}

export const clientAction = async ({ request }: Route.ClientActionArgs) => {
  const formData = await request.formData();
  const name = ((formData.get("name") as string | null) ?? "").trim();
  const latitude = parseOptionalNumber(formData.get("latitude"));
  const longitude = parseOptionalNumber(formData.get("longitude"));
  const altitude = parseOptionalNumber(formData.get("altitude"));
  const accuracy = parseOptionalNumber(formData.get("accuracy"));
  const altitudeAccuracy = parseOptionalNumber(formData.get("altitudeAccuracy"));
  const notes = (formData.get("notes") as string | null) ?? "";
  const rawImageDataUrl = formData.get("imageDataUrl") as string | null;
  const imageDataUrl = rawImageDataUrl ? normalizeImageDataUrl(rawImageDataUrl) : undefined;

  if (!name) {
    return { error: "Waypoint name is required." };
  }
  if (latitude === undefined || longitude === undefined) {
    return { error: "Coordinates are required. Wait for a GPS fix or enter them manually." };
  }
  if (Math.abs(latitude) > 90 || Math.abs(longitude) > 180) {
    return { error: "Latitude must be between -90 and 90, longitude between -180 and 180." };
  }

  try {
    await addWaypoint({
      name,
      latitude,
      longitude,
      altitude,
      accuracy,
      altitudeAccuracy,
      notes,
      imageDataUrl,
    });
    return redirect("/waypoints");
  } catch (err) {
    console.error("Error saving waypoint:", err);
    const quota = err instanceof DOMException && err.name === "QuotaExceededError";
    return {
      error: quota
        ? "Device storage is full. Remove the photo or free up space and try again."
        : "Failed to save waypoint.",
    };
  }
};

export default function AddWaypoint({ actionData }: Route.ComponentProps) {
  const navigate = useNavigate();
  const navigation = useNavigation();
  const isSubmitting = navigation.state === "submitting";

  const fix = useGeolocationFix({ autoStart: true, desiredAccuracy: DESIRED_ACCURACY_M });
  const [latitude, setLatitude] = useState("");
  const [longitude, setLongitude] = useState("");
  const [altitude, setAltitude] = useState("");
  const [manual, setManual] = useState(false);

  // Fill the fields from the (improving) GPS fix until the user edits them by hand.
  const coords = fix.position?.coords;
  useEffect(() => {
    if (!coords || manual) return;
    setLatitude(coords.latitude.toFixed(6));
    setLongitude(coords.longitude.toFixed(6));
    setAltitude(coords.altitude != null ? String(Math.round(coords.altitude)) : "");
  }, [coords, manual]);

  const {
    capturedImage,
    imageError,
    isCapturing,
    videoRef,
    handleCaptureImageClick,
    handleTakePhotoFromStream,
    handleCancelCamera,
    handleChooseFileClick,
    handleRemoveImageClick,
  } = useImageCapture();

  useEffect(() => {
    return () => {
      handleCancelCamera(); // Ensure camera stream is stopped on unmount
    };
  }, [handleCancelCamera]);

  const handleCancel = () => {
    handleCancelCamera();
    fix.cancel();
    navigate(-1);
  };

  const handleUseGps = () => {
    setManual(false);
    void fix.start();
  };

  const editCoordinate = (setter: (v: string) => void) => (e: React.ChangeEvent<HTMLInputElement>) => {
    setManual(true);
    fix.cancel();
    setter(e.target.value);
  };

  const accuracy = coords ? Math.round(coords.accuracy) : null;
  let fixMessage: string;
  if (manual) {
    fixMessage = "Coordinates entered manually.";
  } else if (fix.status === "locating") {
    fixMessage =
      accuracy !== null
        ? `Improving GPS fix… currently ±${accuracy} m`
        : "Acquiring GPS fix… this can take a minute without mobile coverage.";
  } else if (fix.status === "ready" && accuracy !== null) {
    fixMessage =
      accuracy <= DESIRED_ACCURACY_M
        ? `GPS fix ±${accuracy} m`
        : `Best GPS fix ±${accuracy} m (low accuracy — try again under open sky)`;
  } else if (fix.status === "error") {
    fixMessage = fix.error ?? "Could not get a GPS fix.";
  } else {
    fixMessage = "";
  }

  return (
    <Form method="post" encType="multipart/form-data" className="flex flex-col h-screen">
      <header className="flex items-center justify-between p-4 border-b border-slate-200">
        <Button type="button" onClick={handleCancel} className="p-2" aria-label="Back">
          <ArrowLeftIcon className="h-6 w-6" />
        </Button>
        <h1 className="text-lg font-bold">New Waypoint</h1>
        <div className="w-10"></div>
      </header>

      <main className="flex-grow overflow-y-auto p-4 space-y-4">
        {actionData?.error && (
          <div role="alert" className="p-3 bg-red-100 text-red-700 rounded-md">
            Error: {actionData.error}
          </div>
        )}
        <Field>
          <Label>Name</Label>
          <Input type="text" name="name" required />
        </Field>

        <div className="space-y-2">
          <div className="grid grid-cols-2 gap-4">
            <Field>
              <Label>Latitude</Label>
              <Input
                type="text"
                inputMode="decimal"
                name="latitude"
                value={latitude}
                onChange={editCoordinate(setLatitude)}
                placeholder={fix.status === "locating" ? "Locating…" : "e.g. 59.329323"}
              />
            </Field>
            <Field>
              <Label>Longitude</Label>
              <Input
                type="text"
                inputMode="decimal"
                name="longitude"
                value={longitude}
                onChange={editCoordinate(setLongitude)}
                placeholder={fix.status === "locating" ? "Locating…" : "e.g. 18.068581"}
              />
            </Field>
          </div>
          <div className="flex items-center justify-between gap-2">
            <p
              role="status"
              className={`text-sm ${fix.status === "error" && !manual ? "text-red-700" : "text-slate-500"}`}
            >
              {fixMessage}
            </p>
            {(manual || fix.status === "error" || fix.status === "ready") && (
              <Button type="button" outline onClick={handleUseGps} className="shrink-0">
                <ArrowPathIcon className="h-4 w-4" />
                {fix.status === "error" ? "Retry GPS" : "Use GPS"}
              </Button>
            )}
          </div>
          {!manual && coords && (
            <>
              <input type="hidden" name="accuracy" value={coords.accuracy} />
              {coords.altitudeAccuracy != null && (
                <input type="hidden" name="altitudeAccuracy" value={coords.altitudeAccuracy} />
              )}
            </>
          )}
        </div>

        <Field>
          <Label>Altitude (meters)</Label>
          <Input
            type="number"
            name="altitude"
            value={altitude}
            onChange={(e) => setAltitude(e.target.value)}
          />
          <Description>
            GPS altitude is approximate (often ±10–30 m, and may be height above the
            ellipsoid rather than sea level).
          </Description>
        </Field>
        <Field>
          <Label>Notes</Label>
          <Textarea name="notes" rows={4} />
        </Field>
        <ImageCapture
          capturedImage={capturedImage}
          imageError={imageError}
          isCapturing={isCapturing}
          videoRef={videoRef as React.RefObject<HTMLVideoElement>}
          handleCaptureImageClick={handleCaptureImageClick}
          handleChooseFileClick={handleChooseFileClick}
          handleRemoveImageClick={handleRemoveImageClick}
          handleTakePhotoFromStream={handleTakePhotoFromStream}
          handleCancelCamera={handleCancelCamera}
        />
        <input type="hidden" name="imageDataUrl" value={capturedImage ?? ""} />
      </main>

      <footer className="p-4 border-t border-slate-200 flex justify-end gap-4">
        <Button type="button" outline onClick={handleCancel}>
          Cancel
        </Button>
        <Button type="submit" disabled={isSubmitting}>
          {isSubmitting ? "Saving..." : "Save Waypoint"}
        </Button>
      </footer>
    </Form>
  );
}
