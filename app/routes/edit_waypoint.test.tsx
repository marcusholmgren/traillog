import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, it, expect, vi, beforeEach, type Mock } from "vitest";
import { MemoryRouter } from "react-router";
import EditWaypoint, { clientLoader, clientAction } from "./edit_waypoint";
import * as db from "~/services/db";
import * as geolocation from "~/services/geolocation";
import * as imageCaptureHook from "~/hooks/useImageCapture";

// Mock dependencies
vi.mock("~/services/db", async () => {
  const actual = await vi.importActual("~/services/db");
  return {
    ...actual,
    getWaypointById: vi.fn(),
    updateWaypoint: vi.fn(),
  };
});
vi.mock("~/services/geolocation");
vi.mock("~/hooks/useImageCapture");
vi.mock("~/hooks/useGeolocationFix", () => ({
  useGeolocationFix: vi.fn(() => ({ status: "idle", position: null, error: null, start: vi.fn(), cancel: vi.fn() })),
}));
import * as fixHook from "~/hooks/useGeolocationFix";

const mockNavigate = vi.fn();
vi.mock("react-router", async () => {
  const actual = await vi.importActual("react-router");
  return {
    ...actual,
    useNavigate: () => mockNavigate,
    useNavigation: () => ({ state: "idle" }),
    Form: ({ children, ...props }: { children: React.ReactNode }) => (
      <form {...props}>{children}</form>
    ),
  };
});

const mockDb = db as unknown as { getWaypointById: Mock; updateWaypoint: Mock };
const mockGeolocation = geolocation as unknown as {
    getCurrentPosition: Mock; 
    calculateCompassDirection: Mock;
    translateToShorthand: Mock;
};
const mockUseImageCapture = imageCaptureHook as unknown as { useImageCapture: Mock };

const mockWaypoint = {
  id: 1,
  name: "Test Waypoint",
  latitude: 34.0522,
  longitude: -118.2437,
  notes: "Some notes",
  imageDataUrl: "data:image/png;base64,initial_image",
  createdAt: 1000000000000,
};

describe("EditWaypoint", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockNavigate.mockClear();
    mockUseImageCapture.useImageCapture.mockReturnValue({
      capturedImage: null,
      setCapturedImage: vi.fn(),
      imageError: null,
      isCapturing: false,
      videoRef: { current: null },
      handleCaptureImageClick: vi.fn(),
      handleTakePhotoFromStream: vi.fn(),
      handleCancelCamera: vi.fn(),
      handleChooseFileClick: vi.fn(),
      handleRemoveImageClick: vi.fn(),
    });
    mockGeolocation.getCurrentPosition.mockResolvedValue({
      coords: { latitude: 35, longitude: -120 },
    } as any);
    mockGeolocation.calculateCompassDirection.mockReturnValue(123.45);
    mockGeolocation.translateToShorthand.mockReturnValue("SE");
  });

  describe("clientLoader", () => {
    it("should return waypoint and compass data on success", async () => {
      mockDb.getWaypointById.mockResolvedValue(mockWaypoint);
      const response = await clientLoader({ params: { wpId: "1" } } as any);
      expect(response.waypoint).toEqual(mockWaypoint);
      expect(response.error).toBeNull();
      // The loader must not wait on GPS.
      expect(mockGeolocation.getCurrentPosition).not.toHaveBeenCalled();
    });

    it("should return an error if waypoint not found", async () => {
      mockDb.getWaypointById.mockResolvedValue(undefined);
      const response = await clientLoader({ params: { wpId: "99" } } as any);
      expect(response.waypoint).toBeUndefined();
      expect(response.error).toBe("Waypoint not found.");
    });

    it("should return an error for an invalid ID", async () => {
      const response = await clientLoader({ params: { wpId: "abc" } } as any);
      expect(response.error).toBe("Invalid Waypoint ID.");
    });
  });

  describe("clientAction", () => {
    it("should update waypoint and redirect on valid data", async () => {
      const formData = new FormData();
      formData.append("name", "Updated Name");
      formData.append("notes", "Updated notes");
      const request = new Request("http://localhost", { method: "POST", body: formData });

      const response = await clientAction({ request, params: { wpId: "1" } } as any) as Response;

      expect(mockDb.updateWaypoint).toHaveBeenCalledWith(1, {
        name: "Updated Name",
        notes: "Updated notes",
        altitude: undefined,
        imageDataUrl: null, // formData.get returns null for missing fields
      });
      expect((response as Response).status).toBe(302);
      expect((response as Response).headers.get("Location")).toBe("/waypoints");
    });

    it("should return an error if name is missing", async () => {
      const formData = new FormData();
      formData.append("name", "");
      const request = new Request("http://localhost", { method: "POST", body: formData });
      const response = await clientAction({ request, params: { wpId: "1" } } as any) as { error: string };
      expect(response.error).toBe("Waypoint name is required.");
    });
  });

  describe("Component UI", () => {
    const mockLoaderData = {
      waypoint: mockWaypoint,
      bearing: 123,
      direction: geolocation.ShorthandDirection.SE,
      error: undefined,
    };

    it("renders form fields with default values from loaderData", () => {
      render(<EditWaypoint loaderData={mockLoaderData as any} actionData={undefined} params={{wpId: "1"}} matches={[] as any} />);
      expect(screen.getByLabelText(/name/i)).toHaveValue(mockWaypoint.name);
      expect(screen.getByLabelText(/notes/i)).toHaveValue(mockWaypoint.notes);
      expect(screen.getByLabelText(/latitude/i)).toHaveValue(String(mockWaypoint.latitude));
    });

    it("displays an error if loaderData contains an error", () => {
      render(<EditWaypoint loaderData={{ error: "Waypoint not found." } as any} actionData={undefined} params={{wpId: "1"}} matches={[] as any} />);
      expect(screen.getByText("Error")).toBeInTheDocument();
      expect(screen.getByText("Waypoint not found.")).toBeInTheDocument();
    });

    it("displays an error if actionData contains an error", () => {
        render(<EditWaypoint loaderData={mockLoaderData as any} actionData={{ error: "Update failed."}} params={{wpId: "1"}} matches={[] as any} />);
        expect(screen.getByText("Error: Update failed.")).toBeInTheDocument();
    });

    it("navigates back when cancel button is clicked", async () => {
      const user = userEvent.setup();
      render(
        <MemoryRouter>
          <EditWaypoint loaderData={mockLoaderData as any} actionData={undefined} params={{wpId: "1"}} matches={[] as any} />
        </MemoryRouter>
      );
      await user.click(screen.getByRole("button", { name: /cancel/i }));
      expect(mockNavigate).toHaveBeenCalledWith(-1);
    });

    it("initializes image capture with image from loaderData", () => {
        mockUseImageCapture.useImageCapture.mockReturnValueOnce({
          capturedImage: mockWaypoint.imageDataUrl,
          handleCancelCamera: vi.fn(),
        } as any);
        render(<EditWaypoint loaderData={mockLoaderData as any} actionData={undefined} params={{wpId: "1"}} matches={[] as any} />);
        expect(mockUseImageCapture.useImageCapture).toHaveBeenCalledWith(mockWaypoint.imageDataUrl);
        expect(screen.getByAltText("Waypoint")).toHaveAttribute("src", mockWaypoint.imageDataUrl);
    });

    it("shows the bearing once a background GPS fix arrives", () => {
        (fixHook.useGeolocationFix as Mock).mockReturnValue({
          status: "ready",
          position: { coords: { latitude: 34, longitude: -118, accuracy: 10 } },
          error: null,
          start: vi.fn(),
          cancel: vi.fn(),
        });
        mockGeolocation.calculateCompassDirection.mockReturnValue(123.45);
        mockGeolocation.translateToShorthand.mockReturnValue("S-E");
        render(<EditWaypoint loaderData={mockLoaderData as any} actionData={undefined} params={{wpId: "1"}} matches={[] as any} />);
        expect(screen.getByText("S-E (123°)")).toBeInTheDocument();
    });
  });
});