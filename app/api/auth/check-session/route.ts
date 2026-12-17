import { NextResponse } from "next/server";
import { cookies } from "next/headers";
import {
  readSessionMeta,
  readSessions,
  updateSessionActivity,
} from "@/app/_server/actions/session/store";
import { getSessionCookieName } from "@/app/_utils/env-utils";
import {
  isActivityStale,
  isSessionRefused,
  keepsCookie,
} from "@/app/_utils/session-age";

export const dynamic = "force-dynamic";

const _refusal = (error: string) =>
  new NextResponse(JSON.stringify({ error }), { status: 401 });

export async function GET() {
  try {
    const cookieStore = await cookies();
    const sessionId = cookieStore.get(getSessionCookieName())?.value;

    if (!sessionId) return _refusal("No session cookie");

    const username = (await readSessions())[sessionId];
    const meta = username ? (await readSessionMeta())[sessionId] : undefined;

    if (!username || isSessionRefused(meta)) return _refusal("Invalid session");

    const touched =
      isActivityStale(meta) && (await updateSessionActivity(sessionId));

    return new NextResponse(
      JSON.stringify({
        success: true,
        username,
        ...(touched && keepsCookie(meta) && { refreshCookie: true }),
      }),
      { status: 200 },
    );
  } catch (error) {
    console.error("Session check API error:", error);
    return new NextResponse(
      JSON.stringify({ error: "Internal server error" }),
      { status: 500 },
    );
  }
}
