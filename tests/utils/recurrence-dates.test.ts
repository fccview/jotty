import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createRecurrenceFromPreset, getRecurrenceDescription } from "@/app/_utils/recurrence-utils";

const WEEKLY = "FREQ=WEEKLY;INTERVAL=1";

describe("recurrence description", () => {
  const systemZone = process.env.TZ;

  beforeEach(() => {
    vi.useFakeTimers({ now: new Date("2026-12-31T02:30:00.000Z"), toFake: ["Date"] });
  });

  afterEach(() => {
    vi.useRealTimers();
    if (systemZone === undefined) delete process.env.TZ;
    else process.env.TZ = systemZone;
  });

  it.each(["America/Los_Angeles", "America/New_York", "UTC", "Europe/Berlin", "Asia/Tokyo"])(
    "shows the days that were picked, in %s",
    (zone) => {
      process.env.TZ = zone;
      const start = new Date(2027, 0, 5);
      const end = new Date(2027, 1, 23);

      expect(getRecurrenceDescription(createRecurrenceFromPreset(WEEKLY, start)!)).toBe(
        "every week • Starts Jan 5, 2027",
      );
      expect(getRecurrenceDescription(createRecurrenceFromPreset(WEEKLY, start, end)!)).toBe(
        "every week • Jan 5, 2027 - Feb 23, 2027",
      );
    },
  );

  it("shows a rule without a picked day in local time", () => {
    process.env.TZ = "America/New_York";

    expect(getRecurrenceDescription(createRecurrenceFromPreset(WEEKLY)!)).toBe(
      "every week • Starts Dec 30, 2026",
    );
  });
});
