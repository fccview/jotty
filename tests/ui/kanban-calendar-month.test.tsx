// @vitest-environment happy-dom
import { describe, it, expect, afterEach, vi } from "vitest";
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import type { Checklist } from "@/app/_types";

vi.mock("@/app/_hooks/useWeekStart", () => ({ useWeekStart: () => 1 }));

import { useCalendarView } from "@/app/_hooks/kanban/useCalendarView";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const checklist = { id: "list", title: "List", items: [] } as unknown as Checklist;

const openCalendar = (today: Date) => {
  vi.useFakeTimers({ now: today, toFake: ["Date"] });
  let view: ReturnType<typeof useCalendarView>;
  const Probe = () => {
    view = useCalendarView(checklist);
    return null;
  };
  const root = createRoot(document.createElement("div"));
  act(() => root.render(createElement(Probe)));
  return {
    next: () => act(() => view.goToNextMonth()),
    previous: () => act(() => view.goToPreviousMonth()),
    month: () => `${view.currentDate.getFullYear()}-${view.currentDate.getMonth() + 1}`,
  };
};

describe("kanban calendar month buttons", () => {
  afterEach(() => vi.useRealTimers());

  it("goes from January 31 to February, March and back", () => {
    const calendar = openCalendar(new Date(2026, 0, 31, 12));
    calendar.next();
    expect(calendar.month()).toBe("2026-2");
    calendar.next();
    expect(calendar.month()).toBe("2026-3");
    calendar.previous();
    expect(calendar.month()).toBe("2026-2");
  });

  it("goes back from March 31 to February", () => {
    const calendar = openCalendar(new Date(2026, 2, 31, 12));
    calendar.previous();
    expect(calendar.month()).toBe("2026-2");
  });

  it("goes from December 31 to January", () => {
    const calendar = openCalendar(new Date(2026, 11, 31, 12));
    calendar.next();
    expect(calendar.month()).toBe("2027-1");
  });
});
