import { Item, KanbanStatus } from "@/app/_types";
import { isIsoDate } from "@/app/_utils/date-utils";

export interface CalendarEvent {
  id: string;
  title: string;
  startDate: string;
  endDate: string;
  status?: string;
  priority?: string;
  completed: boolean;
  itemId: string;
}

export interface WeekBarSegment {
  event: CalendarEvent;
  colStart: number;
  colSpan: number;
  lane: number;
  continuesPrev: boolean;
  continuesNext: boolean;
}

export const toLocalDateKey = (date: Date): string => {
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${String(date.getFullYear()).padStart(4, "0")}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
};

export const toDateKey = (dateStr: string): string => {
  if (!dateStr.includes("T")) return dateStr;
  const parsed = new Date(dateStr);
  return isNaN(parsed.getTime()) ? dateStr.split("T")[0] : toLocalDateKey(parsed);
};

const calendarKey = (value?: string) => {
  if (!value || !isIsoDate(value)) return null;
  if (!value.includes("T")) return value;

  const date = new Date(value);
  const years = [date.getUTCFullYear(), date.getFullYear()];
  return years.every((year) => year >= 1 && year <= 9999) ? toLocalDateKey(date) : null;
};

const dateRange = (item: Item) => {
  const end = calendarKey(item.targetDate);
  if (!end) return null;
  const start = calendarKey(item.startDate) ?? end;
  return start <= end ? { startDate: start, endDate: end } : { startDate: end, endDate: start };
};

export const parseItemsForCalendar = (items: Item[]): CalendarEvent[] =>
  items.flatMap((item) => {
    const range = !item.isArchived && dateRange(item);
    if (!range) return [];
    return [{
      id: item.id,
      title: item.text,
      ...range,
      status: item.status,
      priority: item.priority,
      completed: item.completed,
      itemId: item.id,
    }];
  });

const _escapeICS = (text: string): string =>
  text.replace(/\\/g, "\\\\").replace(/;/g, "\\;").replace(/,/g, "\\,").replace(/\n/g, "\\n");

const _formatICSDateTime = (dateStr: string): string => {
  const d = new Date(dateStr);
  return d.toISOString().replace(/[-:]/g, "").replace(/\.\d{3}/, "");
};

const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * HOUR_MS;
const LAST_DATE = "9999-12-31";

const nextDay = (key: string) => new Date(Date.parse(key) + DAY_MS).toISOString().slice(0, 10);

const eventEnd = (start: string, end: string, target: string, allDay: boolean) => {
  if (!allDay) {
    const until = new Date(Date.parse(target) + HOUR_MS);
    return until.getUTCFullYear() > 9999 ? "DURATION:PT1H" : `DTEND:${_formatICSDateTime(until.toISOString())}`;
  }
  if (end === LAST_DATE) {
    const days = (Date.parse(end) - Date.parse(start)) / DAY_MS + 1;
    return `DURATION:P${days}D`;
  }
  return `DTEND;VALUE=DATE:${nextDay(end).replace(/-/g, "")}`;
};

export const generateVEVENT = (item: Item, boardTitle: string): string => {
  const range = dateRange(item);
  if (!range || !item.targetDate) return "";

  const { startDate: rangeStart, endDate: rangeEnd } = range;
  const isAllDay = rangeStart !== rangeEnd || !item.targetDate.includes("T");
  const now = _formatICSDateTime(new Date().toISOString());

  const lines = [
    "BEGIN:VEVENT",
    `UID:${item.id}@jotty`,
    `DTSTAMP:${now}`,
    isAllDay
      ? `DTSTART;VALUE=DATE:${rangeStart.replace(/-/g, "")}`
      : `DTSTART:${_formatICSDateTime(item.targetDate)}`,
    eventEnd(rangeStart, rangeEnd, item.targetDate, isAllDay),
    `SUMMARY:${_escapeICS(item.text)}`,
    `DESCRIPTION:${_escapeICS(`Board: ${boardTitle}${item.description ? `\\n${item.description}` : ""}`)}`,
    item.status ? `STATUS:${item.completed ? "COMPLETED" : "NEEDS-ACTION"}` : "",
    "END:VEVENT",
  ];

  return lines.filter(Boolean).join("\r\n");
};

export const generateICS = (items: Item[], boardTitle: string): string => {
  const events = items
    .filter((item) => item.targetDate && !item.isArchived)
    .map((item) => generateVEVENT(item, boardTitle))
    .filter(Boolean);

  return [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    "PRODID:-//Jotty//Kanban//EN",
    `X-WR-CALNAME:${_escapeICS(boardTitle)}`,
    "CALSCALE:GREGORIAN",
    "METHOD:PUBLISH",
    ...events,
    "END:VCALENDAR",
  ].join("\r\n");
};

export const getItemsGroupedByDate = (items: Item[]): Record<string, Item[]> => {
  const grouped: Record<string, Item[]> = {};

  items
    .filter((item) => item.targetDate && !item.isArchived)
    .forEach((item) => {
      const range = dateRange(item);
      if (!range) return;
      const { startDate: rangeStart, endDate: rangeEnd } = range;
      let cursor = rangeStart;

      while (cursor <= rangeEnd) {
        if (!grouped[cursor]) grouped[cursor] = [];
        grouped[cursor].push(item);
        if (cursor === rangeEnd) break;
        cursor = nextDay(cursor);
      }
    });

  return grouped;
};

export const getDaysInMonth = (year: number, month: number): Date[] => {
  const days: Date[] = [];
  const date = new Date(year, month, 1);
  while (date.getMonth() === month) {
    days.push(new Date(date));
    date.setDate(date.getDate() + 1);
  }
  return days;
};

export const getCalendarGrid = (
  year: number,
  month: number,
  weekStart: number = 0,
): (Date | null)[][] => {
  const days = getDaysInMonth(year, month);
  const leadingBlanks = (days[0].getDay() - weekStart + 7) % 7;
  const grid: (Date | null)[][] = [];
  let week: (Date | null)[] = new Array(leadingBlanks).fill(null);

  days.forEach((day) => {
    week.push(day);
    if (week.length === 7) {
      grid.push(week);
      week = [];
    }
  });

  if (week.length > 0) {
    while (week.length < 7) week.push(null);
    grid.push(week);
  }

  return grid;
};

export const getWeekBarSegments = (
  week: (Date | null)[],
  events: CalendarEvent[],
): WeekBarSegment[] => {
  const raw: Omit<WeekBarSegment, "lane">[] = [];

  events.forEach((event) => {
    let colStart = -1;
    let colEnd = -1;

    week.forEach((day, index) => {
      if (!day) return;
      const key = toLocalDateKey(day);
      if (key >= event.startDate && key <= event.endDate) {
        if (colStart === -1) colStart = index;
        colEnd = index;
      }
    });

    if (colStart === -1) return;

    const startKey = toLocalDateKey(week[colStart]!);
    const endKey = toLocalDateKey(week[colEnd]!);

    raw.push({
      event,
      colStart,
      colSpan: colEnd - colStart + 1,
      continuesPrev: startKey > event.startDate,
      continuesNext: endKey < event.endDate,
    });
  });

  raw.sort((a, b) => a.colStart - b.colStart || b.colSpan - a.colSpan);

  const lanes: { start: number; end: number }[][] = [];
  const segments: WeekBarSegment[] = [];

  raw.forEach((segment) => {
    const segmentEnd = segment.colStart + segment.colSpan - 1;
    let lane = 0;

    while (true) {
      if (!lanes[lane]) lanes[lane] = [];
      const blocked = lanes[lane].some(
        (occupied) => !(segmentEnd < occupied.start || segment.colStart > occupied.end),
      );
      if (!blocked) {
        lanes[lane].push({ start: segment.colStart, end: segmentEnd });
        segments.push({ ...segment, lane });
        break;
      }
      lane += 1;
    }
  });

  return segments;
};

export const getMaxBarLanes = (segments: WeekBarSegment[]): number =>
  segments.reduce((max, segment) => Math.max(max, segment.lane + 1), 0);
