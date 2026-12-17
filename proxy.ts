import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";
import {
  isDebugFlag,
  isSecureEnv,
  getSessionCookieName,
} from "./app/_utils/env-utils";
import { SESSION_MAX_AGE_SECONDS } from "./app/_consts/sessions";

const debugProxy = isDebugFlag("proxy");

const SESSION_CACHE_TTL = 10_000;
const sessionCache = new Map<string, { valid: boolean; ts: number }>();

interface SessionVerdict {
  valid: boolean;
  refreshCookie?: boolean;
}

const _refreshOf = async (res: Response): Promise<boolean> => {
  if (!res.ok) return false;

  try {
    return (await res.json())?.refreshCookie === true;
  } catch (error) {
    console.error("Session check returned unreadable JSON:", error);
    return false;
  }
};

const _checkSession = async (
  sessionId: string,
  internalApiUrl: string,
  cookie: string,
): Promise<SessionVerdict> => {
  const cached = sessionCache.get(sessionId);
  if (cached && Date.now() - cached.ts < SESSION_CACHE_TTL) return { valid: cached.valid };

  const sessionCheckUrl = new URL(`${internalApiUrl}/api/auth/check-session`);

  if (debugProxy) {
    console.log("MIDDLEWARE - Session Check URL:", sessionCheckUrl.href);
  }

  const res = await fetch(sessionCheckUrl, {
    headers: { Cookie: cookie },
    cache: "no-store",
  });

  if (debugProxy) {
    console.log("MIDDLEWARE - Session Check Response:");
    console.log("  status:", res.status);
    console.log("  statusText:", res.statusText);
    console.log("  ok:", res.ok);
  }

  sessionCache.set(sessionId, { valid: res.ok, ts: Date.now() });

  if (sessionCache.size > 1000) {
    const now = Date.now();
    sessionCache.forEach((val, key) => {
      if (now - val.ts > SESSION_CACHE_TTL) sessionCache.delete(key);
    });
  }

  return { valid: res.ok, refreshCookie: await _refreshOf(res) };
};

export const proxy = async (request: NextRequest) => {
  const { pathname } = request.nextUrl;

  if (
    pathname.startsWith("/api/auth/check-session") ||
    pathname.startsWith("/api/auth/login") ||
    pathname.startsWith("/auth") ||
    pathname.startsWith("/public/")
  ) {
    const response = NextResponse.next();
    response.headers.set("x-pathname", pathname);
    return response;
  }

  if (pathname.startsWith("/api/")) {
    return NextResponse.next();
  }

  const sessionId = request.cookies.get(getSessionCookieName())?.value;

  if (debugProxy) {
    console.log(
      "MIDDLEWARE - session cookie:",
      sessionId ? "present" : "absent",
    );
  }

  const appUrlBase = process.env.APP_URL
    ? process.env.APP_URL.replace(/\/$/, "")
    : request.nextUrl.origin;
  const loginUrl = new URL(`${appUrlBase}/auth/login`);

  if (!sessionId) {
    return NextResponse.redirect(loginUrl);
  }

  let stretchCookie = false;

  try {
    const internalApiUrl =
      process.env.INTERNAL_API_URL ||
      (process.env.APP_URL ? new URL(process.env.APP_URL).origin : null) ||
      request.nextUrl.origin;

    if (debugProxy) {
      console.log("MIDDLEWARE - URL Resolution:");
      console.log(
        "  INTERNAL_API_URL:",
        process.env.INTERNAL_API_URL || "(not set)",
      );
      console.log("  APP_URL:", process.env.APP_URL || "(not set)");
      console.log("  request.nextUrl.origin:", request.nextUrl.origin);
      console.log("  → Using:", internalApiUrl);
    }

    const { valid, refreshCookie } = await _checkSession(
      sessionId,
      internalApiUrl,
      request.headers.get("Cookie") || "",
    );

    if (!valid) {
      const redirectResponse = NextResponse.redirect(loginUrl);
      redirectResponse.cookies.delete(getSessionCookieName());

      if (debugProxy) {
        console.log("MIDDLEWARE - session is not ok");
      }

      return redirectResponse;
    }

    stretchCookie = !!refreshCookie;
  } catch (error) {
    console.error("Session check error:", error);
  }

  const response = NextResponse.next();
  response.headers.set("x-pathname", pathname);

  if (stretchCookie) {
    response.cookies.set(getSessionCookieName(), sessionId, {
      httpOnly: true,
      secure: isSecureEnv(),
      sameSite: "lax",
      path: "/",
      maxAge: SESSION_MAX_AGE_SECONDS,
    });
  }

  return response;
};

export const config = {
  matcher: [
    "/((?!_next/static|_next/image|favicon.ico|site.webmanifest|sw.js|app-icons|app-screenshots|flags|fonts|images|repo-images|themes).*)",
  ],
};
