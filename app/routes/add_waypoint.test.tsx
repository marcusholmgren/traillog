
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, it, expect, vi, beforeEach, type Mock } from "vitest";
import { MemoryRouter, Route, Routes } from "react-router";
import AddWaypoint, { clientAction } from "./add_waypoint";
import * as fixHook from "~/hooks/useGeolocationFix";
import * as db from "~/services/db";
import * as imageCaptureHook from "~/hooks/useImageCapture";

// Mock dependencies
vi.mock("~/services/db", async () => {
  const actual = await vi.importActual("~/services/db");
  return {
    ...actual,
    addWaypoint: vi.fn(),
  };
});
vi.mock("~/hooks/useGeolocationFix");
vi.mock("~/hooks/useImageCapture");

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

const mockDb = db as unknown as { addWaypoint: Mock };
const mockFix = fixHook as unknown as { useGeolocationFix: Mock };
const mockUseImageCapture = imageCaptureHook as unknown as { useImageCapture: Mock };

const mockSuccessPosition = {
  coords: {
    latitude: 34.0522,
    longitude: -118.2437,
    altitude: 70.0,
    accuracy: 8,
    altitudeAccuracy: 12,
  },
  timestamp: 0,
} as unknown as GeolocationPosition;

const mockStart = vi.fn();
function setFix(state: Partial<{ status: string; position: GeolocationPosition | null; error: string | null }>) {
  mockFix.useGeolocationFix.mockReturnValue({
    status: "idle",
    position: null,
    error: null,
    start: mockStart,
    cancel: vi.fn(),
    ...state,
  });
}

describe("AddWaypoint", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.spyOn(console, 'error').mockImplementation(() => {});
    mockNavigate.mockClear();
    mockUseImageCapture.useImageCapture.mockReturnValue({
      capturedImage: null,
      imageError: null,
      isCapturing: false,
      videoRef: { current: null },
      streamRef: { current: null },
      handleCaptureImageClick: vi.fn(),
      handleTakePhotoFromStream: vi.fn(),
      handleCancelCamera: vi.fn(),
      handleChooseFileClick: vi.fn(),
      handleRemoveImageClick: vi.fn(),
    });
  });

  describe("clientAction", () => {
    it("should save waypoint and redirect on valid data", async () => {
      const formData = new FormData();
      formData.append("name", "Test Waypoint");
      formData.append("latitude", "34.0522");
      formData.append("longitude", "-118.2437");
      formData.append(
        "imageDataUrl",
        "data:image/jpeg;base64,/9j/4AAQ SkZJRg=="
      );
      const request = new Request("http://localhost", { method: "POST", body: formData });
      mockDb.addWaypoint.mockResolvedValue({ id: 1 });
      const response = (await clientAction({ request } as any)) as Response;
      expect(mockDb.addWaypoint).toHaveBeenCalledWith(
        expect.objectContaining({
          name: "Test Waypoint",
          imageDataUrl: "data:image/jpeg;base64,/9j/4AAQ+SkZJRg==",
        })
      );
      expect(response.status).toBe(302);
      expect(response.headers.get("Location")).toBe("/waypoints");
    });

    it("should save accuracy and reject out-of-range coordinates", async () => {
      const ok = new FormData();
      ok.append("name", "Peak");
      ok.append("latitude", "59.5");
      ok.append("longitude", "18,25"); // decimal comma from some keyboards
      ok.append("accuracy", "7.5");
      mockDb.addWaypoint.mockResolvedValue(1);
      await clientAction({ request: new Request("http://localhost", { method: "POST", body: ok }) } as any);
      expect(mockDb.addWaypoint).toHaveBeenCalledWith(
        expect.objectContaining({ latitude: 59.5, longitude: 18.25, accuracy: 7.5 })
      );

      const bad = new FormData();
      bad.append("name", "Nowhere");
      bad.append("latitude", "123");
      bad.append("longitude", "18");
      const response = (await clientAction({ request: new Request("http://localhost", { method: "POST", body: bad }) } as any)) as { error: string };
      expect(response.error).toMatch(/between -90 and 90/);
    });

    it("reports a full device instead of a generic error", async () => {
      const fd = new FormData();
      fd.append("name", "Peak");
      fd.append("latitude", "59.5");
      fd.append("longitude", "18");
      mockDb.addWaypoint.mockRejectedValue(new DOMException("full", "QuotaExceededError"));
      const response = (await clientAction({ request: new Request("http://localhost", { method: "POST", body: fd }) } as any)) as { error: string };
      expect(response.error).toMatch(/storage is full/i);
    });

    it("should return an error if name is missing", async () => {
        const formData = new FormData();
        formData.append("name", "");
        const request = new Request("http://localhost", { method: "POST", body: formData });
        const response = (await clientAction({ request } as any)) as { error: string };
        expect(response.error).toBe("Waypoint name is required.");
    });
  });

  describe("Component UI", () => {
    const renderPage = () =>
      render(
        <MemoryRouter>
          <AddWaypoint loaderData={undefined} actionData={undefined} params={{}} matches={[] as any} />
        </MemoryRouter>
      );

    it("fills coordinates from the GPS fix and shows its accuracy", () => {
      setFix({ status: "ready", position: mockSuccessPosition });
      renderPage();
      expect((screen.getByLabelText(/latitude/i) as HTMLInputElement).value).toBe("34.052200");
      expect((screen.getByLabelText(/longitude/i) as HTMLInputElement).value).toBe("-118.243700");
      expect(screen.getByText("GPS fix ±8 m")).toBeInTheDocument();
    });

    it("shows a GPS error with a retry button and allows manual entry", async () => {
      const user = userEvent.setup();
      setFix({ status: "error", error: "No GPS fix yet. Move to open sky and try again, or enter coordinates manually." });
      renderPage();
      expect(screen.getByText(/no gps fix yet/i)).toBeInTheDocument();
      await user.click(screen.getByRole("button", { name: /retry gps/i }));
      expect(mockStart).toHaveBeenCalled();

      await user.type(screen.getByLabelText(/latitude/i), "59.1");
      expect((screen.getByLabelText(/latitude/i) as HTMLInputElement).value).toBe("59.1");
      expect(screen.getByText(/entered manually/i)).toBeInTheDocument();
    });

    it("shows live progress while locating", () => {
      setFix({ status: "locating", position: { ...mockSuccessPosition, coords: { ...mockSuccessPosition.coords, accuracy: 140 } } as GeolocationPosition });
      renderPage();
      expect(screen.getByText(/improving gps fix… currently ±140 m/i)).toBeInTheDocument();
    });

    it("navigates back when cancel button is clicked", async () => {
      const user = userEvent.setup();
      setFix({});
      renderPage();
      const cancelButton = screen.getByRole("button", { name: /cancel/i });
      await user.click(cancelButton);
      expect(mockNavigate).toHaveBeenCalledWith(-1);
    });
  });
});
