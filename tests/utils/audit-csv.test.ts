import { describe, it, expect } from "vitest";
import { auditCsv, csvCell } from "@/app/_utils/audit-csv";
import { AuditLogEntry } from "@/app/_types";

describe("audit csv", () => {
  it.each(["=HYPERLINK(\"x\")", "+1+1", "-2+3", "@SUM(A1)", "\tcmd", "\rcmd"])(
    "neutralises a cell starting with %j",
    (value) => {
      expect(csvCell(value)).toBe(`"'${value.replace(/"/g, '""')}"`);
    },
  );

  it("leaves ordinary text and numbers alone", () => {
    expect(csvCell("note title")).toBe('"note title"');
    expect(csvCell(42)).toBe('"42"');
    expect(csvCell(true)).toBe('"true"');
    expect(csvCell(undefined)).toBe('""');
  });

  it("doubles quotes so a cell cannot close early", () => {
    expect(csvCell('a","b')).toBe('"a"",""b"');
  });

  it("neutralises formulas in every column of a row", () => {
    const entry = {
      timestamp: "2026-12-17T10:00:00.000Z",
      level: "INFO",
      username: "alice",
      action: "note_updated",
      category: "note",
      resourceTitle: "=cmd|' /C calc'!A0",
      success: false,
      ipAddress: "127.0.0.1",
    } as AuditLogEntry;

    const [, row] = auditCsv([entry], (success) => (success ? "Yes" : "No")).split("\n");

    expect(row).toContain(`"'=cmd|' /C calc'!A0"`);
    expect(row).toContain('"No"');
    expect(row.split(",")).toHaveLength(11);
  });
});
