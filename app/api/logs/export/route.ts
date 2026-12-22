import { NextResponse } from "next/server";
import { digUpLogs, everyUsername, sieveLogs, veilTitles } from "@/app/_server/actions/lib/audit-trail";
import { defineRoute } from "@/app/_server/api/define-route";
import { ApiTag, HttpMethod, MediaType } from "@/app/_server/api/contract";
import { ERRORS } from "@/app/_schemas/api/common";
import { LogExportFormat, logExportBody, logFileSchema } from "@/app/_schemas/api/logs";
import { auditCsv } from "@/app/_utils/audit-csv";

export const dynamic = "force-dynamic";

export const POST = defineRoute(
  {
    id: "exportLogs",
    method: HttpMethod.POST,
    path: "/logs/export",
    tag: ApiTag.LOGS,
    summary: "Download audit log entries",
    description: "Sends matching entries as a JSON or CSV attachment, newest first. You export your own entries. Admins can export everybody's, or one user's with username.",
    body: logExportBody,
    responses: {
      200: { description: "JSON array of entries, or CSV when format is csv", schema: logFileSchema, alternatives: [{ mediaType: MediaType.CSV }] },
      400: ERRORS[400],
      401: ERRORS[401],
      500: ERRORS[500],
    },
  },
  async ({ user, body }) => {
    const filters = { ...body.filters, username: user.isAdmin ? body.filters.username : user.username };
    const usernames = filters.username ? [filters.username] : await everyUsername();

    const matches = sieveLogs(await digUpLogs(usernames, filters), filters);
    const logs = await veilTitles(filters.limit ? matches.slice(0, filters.limit) : matches, user);

    const isJson = body.format === LogExportFormat.JSON;
    const filename = `audit-logs-${Date.now()}.${body.format}`;

    return new NextResponse(isJson ? JSON.stringify(logs, null, 2) : auditCsv(logs), {
      headers: {
        "Content-Type": isJson ? MediaType.JSON : MediaType.CSV,
        "Content-Disposition": `attachment; filename="${filename}"`,
      },
    });
  },
);
