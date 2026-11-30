import { describe, it, expect, afterEach } from "vitest";
import { headingFromEvent } from "./useCompassHeading";

const event = (props: Record<string, unknown>) => props as unknown as DeviceOrientationEvent;

function setScreenAngle(angle: number) {
  Object.defineProperty(window.screen, "orientation", {
    configurable: true,
    value: { angle },
  });
}

describe("headingFromEvent", () => {
  afterEach(() => setScreenAngle(0));

  it("uses webkitCompassHeading on iOS, including exactly 0 (north)", () => {
    expect(headingFromEvent(event({ webkitCompassHeading: 0, alpha: 123 }), false)).toBe(0);
    expect(headingFromEvent(event({ webkitCompassHeading: 270 }), false)).toBe(270);
  });

  it("converts absolute alpha (counter-clockwise) to a clockwise heading", () => {
    expect(headingFromEvent(event({ alpha: 90, absolute: true }), false)).toBe(270);
    expect(headingFromEvent(event({ alpha: 0 }), true)).toBe(0);
  });

  it("ignores relative orientation events (arbitrary zero, not north)", () => {
    expect(headingFromEvent(event({ alpha: 42, absolute: false }), false)).toBeNull();
    expect(headingFromEvent(event({ alpha: null }), true)).toBeNull();
  });

  it("compensates for screen rotation", () => {
    setScreenAngle(90);
    expect(headingFromEvent(event({ webkitCompassHeading: 300 }), false)).toBe(30);
  });
});
