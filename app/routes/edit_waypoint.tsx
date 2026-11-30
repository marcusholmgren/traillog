import { useEffect, useMemo } from "react";
import type { Route } from "./+types/edit_waypoint";
import { Form, redirect, useNavigate, useNavigation } from "react-router";
import {
  getWaypointById,
  normalizeImageDataUrl,
  updateWaypoint,
  type WaypointUpdate,
} from "~/services/db";
import {
  calculateCompassDirection,
  translateToShorthand,
} from "~/services/geolocation";
import { useGeolocationFix } from "~/hooks/useGeolocationFix";
import { Button } from "~/components/button";
import { Input } from "~/components/input";
import { Textarea } from "~/components/textarea";
import { Description, Field, Label } from "~/components/fieldset";
import { ArrowLeftIcon } from "@heroicons/react/24/outline";
import { Compass } from "lucide-react";
import { useImageCapture } from "~/hooks/useImageCapture";
import { ImageCapture } from "~/components/ImageCapture";

export const clientLoader = async ({ params }: Route.ClientLoaderArgs) => {
  const waypointId = parseInt(params.wpId, 10);
  if (isNaN(waypointId)) {
    return { error: "Invalid Waypoint ID." };
  }

  try {
    const waypoint = await getWaypointById(waypointId);
    if (!waypoint) {
      return { error: "Waypoint not found." };
    }

    return { waypoint, error: null };
  } catch (err) {
    return { error: "Failed to fetch waypoint data." };
  }
};

export const clientAction = async ({
  request,
  params,
}: Route.ClientActionArgs) => {
  const waypointId = parseInt(params.wpId, 10);
  if (isNaN(waypointId)) {
    return { error: "Invalid Waypoint ID." };
  }

  const formData = await request.formData();
  const name = formData.get("name") as string;
  const altitudeStr = formData.get("altitude") as string | null;
  const notes = formData.get("notes") as string;
  const rawImageDataUrl = formData.get("imageDataUrl") as string | null;
  const imageDataUrl = rawImageDataUrl
    ? (normalizeImageDataUrl(rawImageDataUrl) ?? null)
    : null;

  if (!name.trim()) {
    return { error: "Waypoint name is required." };
  }

  // Field absent: leave altitude unchanged. Field emptied: remove altitude.
  let altitude: number | null | undefined;
  if (altitudeStr !== null) {
    const parsed = Number(altitudeStr.replace(",", "."));
    altitude = altitudeStr.trim() !== "" && Number.isFinite(parsed) ? parsed : null;
  }
  const updates: WaypointUpdate = {
    name,
    notes,
    altitude,
    imageDataUrl: imageDataUrl,
  };

  try {
    await updateWaypoint(waypointId, updates);
    return redirect(`/waypoints`);
  } catch (err) {
    return { error: "Failed to update waypoint." };
  }
};

export default function EditWaypointRoute(props: Route.ComponentProps) {
  // Remount per waypoint so local form/photo state never leaks between waypoints,
  // and loader revalidation never overwrites an unsaved new photo.
  return <EditWaypoint key={props.loaderData.waypoint?.id ?? "none"} {...props} />;
}

function EditWaypoint({
  loaderData,
  actionData,
}: Route.ComponentProps) {
  const navigate = useNavigate();
  const navigation = useNavigation();
  const isSubmitting = navigation.state === "submitting";

  const { waypoint, error: loaderError } = loaderData;
  const { error: actionError } = actionData || {};
  const error = loaderError || actionError;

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
  } = useImageCapture(waypoint?.imageDataUrl ?? null);

  // Bearing from the user to this waypoint, computed in the background so the
  // page never waits on GPS.
  const fix = useGeolocationFix({ autoStart: true, desiredAccuracy: 50, maxWait: 30_000 });
  const userCoords = fix.position?.coords;
  const { bearing, direction } = useMemo(() => {
    if (!userCoords || !waypoint) return { bearing: null, direction: null };
    const b = calculateCompassDirection(
      { latitude: userCoords.latitude, longitude: userCoords.longitude },
      { latitude: waypoint.latitude, longitude: waypoint.longitude }
    );
    return { bearing: b, direction: translateToShorthand(b) };
  }, [userCoords, waypoint]);

  useEffect(() => {
    return () => {
      handleCancelCamera?.();
    };
  }, [handleCancelCamera]);

  const handleCancel = () => {
    handleCancelCamera();
    navigate(-1);
  };

  if (!waypoint) {
    return (
      <div className="p-4 text-center">
        <h1 className="text-lg font-bold">Error</h1>
        <p>{error || "An unknown error occurred."}</p>
      </div>
    );
  }

  return (
    <Form method="post" encType="multipart/form-data" className="flex flex-col h-screen">
      <header className="flex items-center justify-between p-4 border-b border-slate-200">
        <Button type="button" onClick={handleCancel} className="p-2">
          <ArrowLeftIcon className="h-6 w-6" />
        </Button>
        <h1 className="text-lg font-bold">Edit Waypoint</h1>
        <div className="w-10" />
      </header>

      <main className="flex-grow overflow-y-auto p-4 space-y-4">
        {error && (
          <div className="p-3 bg-red-100 text-red-700 rounded-md">
            Error: {error}
          </div>
        )}

        <Field>
          <Label>Name</Label>
          <Input
            type="text"
            name="name"
            defaultValue={waypoint.name}
            required
          />
        </Field>

        <div className="grid grid-cols-2 gap-4">
          <Field>
            <Label>Latitude</Label>
            <Input type="text" value={waypoint.latitude} readOnly disabled />
          </Field>
          <Field>
            <Label>Longitude</Label>
            <Input type="text" value={waypoint.longitude} readOnly disabled />
          </Field>
        </div>

        <div className="grid grid-cols-2 gap-4">
          {bearing !== null && direction && (
            <Field>
              <Label>Compass Direction</Label>
              <div className="flex items-center gap-4 p-4 rounded-lg">
                <Compass
                  className="h-10 w-10 text-slate-500"
                  style={{ transform: `rotate(${bearing - 45}deg)` }}
                />
                <div className="text-lg font-semibold">
                  {direction} ({Math.round(bearing)}°)
                </div>
              </div>
            </Field>
          )}
          <Field>
            <Label>Altitude (meters)</Label>
            <Input
              type="number"
              name="altitude"
              defaultValue={waypoint.altitude ?? ""}
              placeholder="Enter altitude"
            />
            <Description>GPS altitude is approximate.</Description>
          </Field>
        </div>

        <Field>
          <Label>Notes</Label>
          <Textarea name="notes" defaultValue={waypoint.notes || ""} rows={4} />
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

      <footer className="p-4 border-t border-slate-200 flex justify-end gap-4 sticky bottom-0">
        <Button
          type="button"
          outline
          onClick={handleCancel}
          disabled={isSubmitting}
        >
          Cancel
        </Button>
        <Button type="submit" disabled={isSubmitting}>
          {isSubmitting ? "Saving..." : "Save Changes"}
        </Button>
      </footer>
    </Form>
  );
}
