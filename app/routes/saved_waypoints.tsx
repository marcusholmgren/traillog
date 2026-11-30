import { useNavigate, NavLink, Form, useNavigation } from "react-router";
import type { Route } from "./+types/saved_waypoints";
import {
  type Waypoint,
  waypointsToGeoJSON,
  getSavedWaypoints,
  getWaypointById,
  deleteWaypoint,
} from "~/services/db";
import { Button } from "~/components/button";
import {
  ArrowDownOnSquareIcon,
  PencilIcon,
  TrashIcon,
  ShareIcon,
  MapPinIcon,
  MapIcon,
} from "@heroicons/react/24/outline";
import { EntityPageLayout } from "~/components/entity-page-layout";
import { ResourceList } from "~/components/resource-list";
import {
  coordinateFormat,
  dateFormatter,
  numberFormat,
} from "~/services/formatter";
import { useSortedWaypoints } from "~/hooks/useSortedWaypoints";
import { Switch } from "~/components/switch";
import { Field, Label } from "~/components/fieldset";
import { useWaypointImageUrl } from "~/hooks/useWaypointImageUrl";
import { exportToGeoJSONFile } from "~/utils/download";

/** Formats a distance given in kilometers: meters below 1 km, kilometers above. */
export function formatDistanceKm(km: number): string {
  return km < 1 ? numberFormat(Math.round(km * 1000), "meter", 0) : numberFormat(km, "kilometer", 2);
}

function WaypointThumbnail({ waypoint }: { waypoint: Waypoint }) {
  const url = useWaypointImageUrl(waypoint.id, waypoint.hasImage);
  if (url) {
    return (
      <img
        src={url}
        alt={waypoint.name || "Waypoint image"}
        className="h-16 w-16 shrink-0 rounded-lg object-cover"
      />
    );
  }
  return (
    <div className="flex h-16 w-16 shrink-0 items-center justify-center rounded-lg bg-slate-200">
      <MapPinIcon className="h-8 w-8 text-slate-500" />
    </div>
  );
}

export async function clientLoader({ params }: Route.ClientLoaderArgs) {
  try {
    const savedWaypoints = await getSavedWaypoints();
    return { waypoints: savedWaypoints, error: null };
  } catch (err) {
    console.error("Error fetching waypoints:", err);
    return { waypoints: [], error: "Failed to load waypoints. Please try again." };
  }
}

export async function clientAction({ request }: Route.ClientActionArgs) {
  const formData = await request.formData();
  const rawId = formData.get("waypoint_id");
  if (!rawId) {
    const savedWaypoints = await getSavedWaypoints();
    return { waypoints: savedWaypoints, error: "Invalid Waypoint ID." };
  }
  const id = Number(rawId);
  try {
    await deleteWaypoint(id);
    const savedWaypoints = await getSavedWaypoints();
    return { waypoints: savedWaypoints, error: null };
  } catch (err) {
    console.error("Error deleting waypoint:", err);
    const savedWaypoints = await getSavedWaypoints();
    return {
      waypoints: savedWaypoints,
      error: "Failed to delete waypoint. Please try again.",
    };
  }
}

export default function SavedWaypoints({
  actionData,
  loaderData,
}: Route.ComponentProps) {
  const navigate = useNavigate();
  const navigation = useNavigation();
  const isLoading = navigation.state === "loading";

  const data = actionData || loaderData;
  const error = data.error;

  const {
    sortedWaypoints,
    toggleSorting,
    isSortingEnabled,
    locationError,
    isLocating,
  } = useSortedWaypoints(data.waypoints);

  const handleAddWaypoint = () => {
    navigate("/waypoints/add");
  };

  const handleShareWaypoint = async (waypoint: Waypoint) => {
    const shareText = `Waypoint: ${
      waypoint.name || "Unnamed"
    } - Lat: ${coordinateFormat(waypoint.latitude)}, Lon: ${coordinateFormat(
      waypoint.longitude
    )}`;
    const shareTitle = `Share Waypoint: ${waypoint.name || "Unnamed"}`;

    if (navigator.share) {
      try {
        // Load the full record (with photo) only when sharing.
        const full = (await getWaypointById(waypoint.id)) ?? waypoint;
        const geojsonData = waypointsToGeoJSON([full]);
        const geojsonString = JSON.stringify(geojsonData);
        const fileName = `${waypoint.name || "waypoint"}.geojson`;
        const file = new File([geojsonString], fileName, {
          type: "application/geo+json",
        });

        await navigator.share({
          title: shareTitle,
          text: shareText,
          files: [file],
        });
        console.log("Waypoint shared successfully");
      } catch (shareError) {
        console.error("Error sharing waypoint:", shareError);
        alert("Error sharing: " + (shareError as Error).message);
      }
    } else {
      console.warn("Web Share API not supported in this browser.");
      alert(
        "Web Share API is not supported in your browser. Try copying the details manually."
      );
    }
  };

  const handleExportToGeoJSON = async () => {
    try {
      await exportToGeoJSONFile("waypoints");
    } catch (error) {
      console.error("Error exporting to GeoJSON:", error);
      alert("Failed to export waypoints. See console for details.");
    }
  };

  const renderWaypointItem = (waypoint: Waypoint & { distance?: number }) => (
    <div className="flex items-start gap-4 p-4">
      <WaypointThumbnail waypoint={waypoint} />
      <div className="flex-grow">
        <h2 className="font-bold text-green-700">
          {waypoint.name || "Unnamed Waypoint"}
        </h2>
        <p className="text-sm text-slate-500">
          Lat: {coordinateFormat(waypoint.latitude)}, Lon:{" "}
          {coordinateFormat(waypoint.longitude)}
        </p>
        {waypoint.altitude !== undefined && waypoint.altitude !== null && (
          <p className="text-sm text-slate-500">
            Altitude: {numberFormat(waypoint.altitude)}
          </p>
        )}
        {isSortingEnabled && waypoint.distance !== undefined && (
          <p className="text-sm text-slate-500">
            Distance: {formatDistanceKm(waypoint.distance)}
          </p>
        )}
        <p className="text-xs text-slate-400 pt-1">
          {dateFormatter(waypoint.createdAt)}
        </p>
      </div>
      <div className="flex flex-col sm:flex-row gap-2">
        <NavLink to={`/waypoints/edit/${waypoint.id}`}>
          <Button outline className="p-2" aria-label="Edit waypoint">
            <PencilIcon className="h-5 w-5" />
          </Button>
        </NavLink>
        <Form
          method="post"
          onSubmit={(event) => {
            if (
              !confirm(
                `Delete waypoint "${waypoint.name || "Unnamed"}"${
                  waypoint.hasImage ? " and its photo" : ""
                }? This cannot be undone.`
              )
            ) {
              event.preventDefault();
            }
          }}
        >
          <input type="hidden" name="waypoint_id" value={waypoint.id} />
          <Button
            outline
            type="submit"
            // onClick={() => handleDeleteWaypoint(waypoint.id)}
            className="p-2"
            aria-label="Delete waypoint"
          >
            <TrashIcon className="h-5 w-5" />
          </Button>
        </Form>
        <Button
          outline
          onClick={() => handleShareWaypoint(waypoint)}
          className="p-2"
          aria-label="Share waypoint"
        >
          <ShareIcon className="h-5 w-5" />
        </Button>
      </div>
    </div>
  );

  const pageFooter = (
    <>
      <Button
        onClick={() => navigate("/routes/create")}
        className="w-full flex items-center justify-center gap-2"
        color="green"
      >
        <MapIcon className="h-5 w-5" />
        Create Route from Waypoints
      </Button>
      <Button
        onClick={handleExportToGeoJSON}
        className="w-full flex items-center justify-center gap-2"
      >
        <ArrowDownOnSquareIcon className="h-5 w-5" />
        Export all to GeoJSON
      </Button>
    </>
  );

  const pageHeader = (
    <div className="flex flex-col items-end gap-1 p-4">
      <Field>
        <Label>Sort by distance</Label>
        <Switch
          name="sort_by_distance"
          checked={isSortingEnabled}
          onChange={toggleSorting}
        />
      </Field>
      {isLocating && <p className="text-sm text-slate-500">Getting your location…</p>}
      {locationError && <p role="alert" className="text-sm text-red-700">{locationError}</p>}
    </div>
  );

  return (
    <EntityPageLayout
      pageTitle="Saved Waypoints"
      onAdd={handleAddWaypoint}
      addLabel="Add New Waypoint"
      footerContent={pageFooter}
      headerContent={pageHeader}
    >
      <ResourceList
        items={sortedWaypoints || []}
        renderItem={renderWaypointItem}
        isLoading={isLoading}
        error={error}
        emptyStateMessage="No waypoints saved yet."
        itemKey="id"
      />
    </EntityPageLayout>
  );
}
