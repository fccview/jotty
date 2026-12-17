import { AuditLogEntry } from "@/app/_types";

const AUDIT_CSV_HEADERS = [
  "Timestamp",
  "Level",
  "Username",
  "Action",
  "Category",
  "Resource Type",
  "Resource ID",
  "Resource Title",
  "Success",
  "IP Address",
  "Error Message",
];

const FORMULA_LEAD = /^[=+\-@\t\r]/;

export const csvCell = (field: unknown) => {
  const text = String(field ?? "");
  const inert = FORMULA_LEAD.test(text) ? `'${text}` : text;
  return `"${inert.replace(/"/g, '""')}"`;
};

export const auditCsv = (
  logs: AuditLogEntry[],
  successText: (success: boolean) => string = String,
) =>
  [
    AUDIT_CSV_HEADERS.join(","),
    ...logs.map((log) =>
      [
        log.timestamp,
        log.level,
        log.username,
        log.action,
        log.category,
        log.resourceType,
        log.resourceId,
        log.resourceTitle,
        successText(log.success),
        log.ipAddress,
        log.errorMessage,
      ]
        .map(csvCell)
        .join(","),
    ),
  ].join("\n");
