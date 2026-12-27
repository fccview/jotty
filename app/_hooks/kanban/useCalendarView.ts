"use client";

import { useState, useMemo, useCallback } from "react";
import { Checklist } from "@/app/_types";
import {
  parseItemsForCalendar,
  generateICS,
  getCalendarGrid,
  getItemsGroupedByDate,
  toLocalDateKey,
} from "@/app/_utils/kanban/calendar-utils";
import { useWeekStart } from "@/app/_hooks/useWeekStart";

type CalendarViewMode = "month" | "week" | "day";

export const useCalendarView = (checklist: Checklist) => {
  const weekStart = useWeekStart();
  const [currentDate, setCurrentDate] = useState(new Date());
  const [viewMode, setViewMode] = useState<CalendarViewMode>("month");

  const events = useMemo(
    () => parseItemsForCalendar(checklist.items),
    [checklist.items],
  );

  const calendarGrid = useMemo(
    () => getCalendarGrid(currentDate.getFullYear(), currentDate.getMonth(), weekStart),
    [currentDate, weekStart],
  );

  const itemsByDate = useMemo(() => {
    const days = calendarGrid.flat().filter((day) => day !== null).map(toLocalDateKey);
    return getItemsGroupedByDate(checklist.items, days);
  }, [checklist.items, calendarGrid]);

  const unscheduledItems = useMemo(
    () => checklist.items.filter((item) => !item.targetDate && !item.completed && !item.isArchived),
    [checklist.items],
  );

  const _navigateMonth = useCallback((direction: number) => {
    setCurrentDate(
      (prev) => new Date(prev.getFullYear(), prev.getMonth() + direction, 1),
    );
  }, []);

  const goToPreviousMonth = useCallback(() => _navigateMonth(-1), [_navigateMonth]);
  const goToNextMonth = useCallback(() => _navigateMonth(1), [_navigateMonth]);
  const goToToday = useCallback(() => setCurrentDate(new Date()), []);

  const exportICS = useCallback(() => {
    const icsContent = generateICS(checklist.items, checklist.title);
    const blob = new Blob([icsContent], { type: "text/calendar;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = `${checklist.title.replace(/[^a-zA-Z0-9]/g, "-")}.ics`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
  }, [checklist]);

  return {
    currentDate,
    weekStart,
    viewMode,
    setViewMode,
    events,
    itemsByDate,
    calendarGrid,
    unscheduledItems,
    goToPreviousMonth,
    goToNextMonth,
    goToToday,
    exportICS,
  };
};
