import { describe, it, expect } from "vitest";
import {
  toDateKey,
  toLocalDateKey,
  parseItemsForCalendar,
  getItemsGroupedByDate,
  generateICS,
  generateVEVENT,
  getCalendarGrid,
} from "@/app/_utils/kanban/calendar-utils";
import { WEEKDAY_KEYS, WEEK_START_INDEX, WeekDay, rotateWeek } from "@/app/_consts/calendar";
import { isDueToday, isOverdue } from "@/app/_utils/kanban/reminder-utils";
import { Item } from "@/app/_types";

const makeItem = (id: string, extra?: Partial<Item>): Item => ({
  id,
  text: id,
  completed: false,
  order: 0,
  ...extra,
});

describe("stored calendar dates", () => {
  it.each(["2027-01-15T09:00 CET", "2027-01-15T9:00", "2027-01-15 09:00", "2027-02-30", "next Friday"])(
    "keeps other cards when a target date is invalid (%s)",
    (targetDate) => {
      const valid = makeItem("valid", { targetDate: "2027-01-16" });
      const items = [makeItem("bad", { targetDate }), valid];
      const calendar = generateICS(items, "Board");

      expect(calendar).toContain("UID:valid@jotty");
      expect(calendar).not.toContain("UID:bad@jotty");
      expect(parseItemsForCalendar(items).map((event) => event.id)).toEqual(["valid"]);
      expect(getItemsGroupedByDate(items, ["2027-01-16"])).toEqual({ "2027-01-16": [valid] });
    },
  );

  it("skips an instant outside the four-digit UTC range before grouping", () => {
    const item = makeItem("limit", { startDate: "9999-12-30", targetDate: "9999-12-31T23:30:00-05:00" });
    expect(parseItemsForCalendar([item])).toEqual([]);
    expect(generateVEVENT(item, "Board")).toBe("");
    expect(getItemsGroupedByDate([item], ["9999-12-30"])).toEqual({});
  });

  it.each([
    ["0050-12-31", "0051-01-01", "00510102"],
    ["0999-12-30", "0999-12-31", "10000101"],
  ])("advances %s by a day without changing centuries", (startDate, targetDate, next) => {
    const item = makeItem("early", { startDate, targetDate });
    expect(Object.keys(getItemsGroupedByDate([item], [startDate, targetDate]))).toEqual([startDate, targetDate]);
    expect(generateVEVENT(item, "Board")).toContain(`DTEND;VALUE=DATE:${next}`);
    expect(toLocalDateKey(new Date(`${startDate}T12:00`))).toBe(startDate);
  });

  it.each([["9999-12-31", 1], ["9999-12-29", 3]])(
    "preserves the full duration from %s through the last day",
    (startDate, days) => {
      const item = makeItem("last", { startDate, targetDate: "9999-12-31" });
      const event = generateVEVENT(item, "Board");
      expect(event).toContain(`DURATION:P${days}D`);
      expect(event).not.toContain("DTEND");
    },
  );

  it("keeps an hour that ends outside the four-digit range", () => {
    const item = makeItem("late", { targetDate: "9999-12-31T23:30:00Z" });
    const event = generateVEVENT(item, "Board");
    if (new Date(item.targetDate!).getFullYear() > 9999) {
      expect(event).toBe("");
      return;
    }
    expect(event).toContain("DURATION:PT1H");
    expect(event).not.toContain("DTEND");
  });

  it("stops grouping on the last four-digit date", () => {
    const item = makeItem("last", { targetDate: "9999-12-31" });
    expect(getItemsGroupedByDate([item], ["9999-12-31"])).toEqual({ "9999-12-31": [item] });
  });

  it("uses the due date alone if the start is invalid", () => {
    const item = makeItem("card", { startDate: "2027-02-30", targetDate: "2027-03-01" });
    expect(generateVEVENT(item, "Board")).toContain("DTSTART;VALUE=DATE:20270301");
    expect(parseItemsForCalendar([item])[0].startDate).toBe("2027-03-01");
    expect(getItemsGroupedByDate([item], ["2027-03-01"])).toEqual({ "2027-03-01": [item] });
  });
});

describe("toDateKey", () => {
  it("keeps date-only values untouched regardless of timezone", () => {
    expect(toDateKey("2026-07-10")).toBe("2026-07-10");
  });

  it("resolves legacy utc instants to the viewer local day", () => {
    const instant = "2026-07-09T22:00:00.000Z";
    expect(toDateKey(instant)).toBe(toLocalDateKey(new Date(instant)));
  });

  it("falls back to the literal date part for unparseable values", () => {
    expect(toDateKey("not-a-dateTnonsense")).toBe("not-a-date");
  });
});

describe("parseItemsForCalendar", () => {
  it("places a date-only target on the picked day", () => {
    const events = parseItemsForCalendar([
      makeItem("a", { targetDate: "2026-07-10" }),
    ]);
    expect(events[0].startDate).toBe("2026-07-10");
    expect(events[0].endDate).toBe("2026-07-10");
  });

  it("spans start to target when both are set", () => {
    const events = parseItemsForCalendar([
      makeItem("a", { startDate: "2026-07-08", targetDate: "2026-07-10" }),
    ]);
    expect(events[0].startDate).toBe("2026-07-08");
    expect(events[0].endDate).toBe("2026-07-10");
  });
});

describe("getItemsGroupedByDate", () => {
  it("only groups the visible part of a card spanning several months", () => {
    const item = makeItem("long", { startDate: "2026-01-01", targetDate: "2026-03-31" });
    const days = ["2026-02-01", "2026-02-02"];
    expect(Object.keys(getItemsGroupedByDate([item], days))).toEqual(days);
    expect(generateVEVENT(item, "Board")).toContain("DTEND;VALUE=DATE:20260401");
  });

  it("groups a date-only target under the same day", () => {
    const grouped = getItemsGroupedByDate([
      makeItem("a", { targetDate: "2026-07-10" }),
    ], ["2026-07-10"]);
    expect(Object.keys(grouped)).toEqual(["2026-07-10"]);
  });
});

describe("generateVEVENT", () => {
  it("emits an all-day event for a date-only target", () => {
    const ics = generateVEVENT(makeItem("a", { targetDate: "2026-07-10" }), "Board");
    expect(ics).toContain("DTSTART;VALUE=DATE:20260710");
    expect(ics).toContain("DTEND;VALUE=DATE:20260711");
  });
});

describe("getCalendarGrid", () => {
  it("pads to sunday by default", () => {
    const grid = getCalendarGrid(2026, 6);
    expect(grid[0].slice(0, 4).map((day) => day && day.getDate())).toEqual([
      null,
      null,
      null,
      1,
    ]);
  });

  it("pads to the configured week start", () => {
    const monday = getCalendarGrid(2026, 6, WEEK_START_INDEX[WeekDay.MONDAY]);
    expect(monday[0].slice(0, 3).map((day) => day && day.getDate())).toEqual([null, null, 1]);

    const saturday = getCalendarGrid(2026, 6, WEEK_START_INDEX[WeekDay.SATURDAY]);
    expect(saturday[0].slice(0, 5).map((day) => day && day.getDate())).toEqual([
      null,
      null,
      null,
      null,
      1,
    ]);
  });

  it("keeps every day of the month in the grid", () => {
    [0, 1, 6].forEach((weekStart) => {
      const days = getCalendarGrid(2026, 6, weekStart)
        .flat()
        .filter(Boolean)
        .map((day) => day!.getDate());
      expect(days).toEqual(Array.from({ length: 31 }, (_, i) => i + 1));
    });
  });
});

describe("rotateWeek", () => {
  it("reorders weekday labels from the chosen start", () => {
    expect(rotateWeek(WEEKDAY_KEYS, WEEK_START_INDEX[WeekDay.MONDAY])[0]).toBe(
      "kanban.weekdaysMon",
    );
    expect(rotateWeek(WEEKDAY_KEYS, WEEK_START_INDEX[WeekDay.SATURDAY])[0]).toBe(
      "kanban.weekdaysSat",
    );
    expect(rotateWeek(WEEKDAY_KEYS, WEEK_START_INDEX[WeekDay.SUNDAY])).toEqual(WEEKDAY_KEYS);
  });
});

describe("reminder helpers", () => {
  it("treats today as due today, not overdue", () => {
    const today = toLocalDateKey(new Date());
    const item = makeItem("a", { targetDate: today });
    expect(isDueToday(item)).toBe(true);
    expect(isOverdue(item)).toBe(false);
  });

  it("flags a past date as overdue", () => {
    expect(isOverdue(makeItem("a", { targetDate: "2020-01-01" }))).toBe(true);
  });
});
