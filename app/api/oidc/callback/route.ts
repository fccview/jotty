import { NextRequest, NextResponse } from "next/server";
import crypto from "crypto";
import { getEnvOrFile } from "@/app/_server/actions/file";
import { getAuthMode } from "@/app/_utils/env-utils";
import { isSafeUsername } from "@/app/_utils/path-utils";
import { accountsBehind, ensureUser, handBackCrown, type SsoIdentity } from "@/app/_server/actions/users/ensure-user";
import { jwtVerify, createRemoteJWKSet, decodeJwt, type JWTPayload } from "jose";
import {
  createSession,
  readSessionMeta,
  readSessions,
  removeAllSessionsForUser,
  swapSession,
} from "@/app/_server/actions/session/store";
import { isSessionRefused } from "@/app/_utils/session-age";
import {
  ensureCorDirsAndFiles,
  readJsonFile,
} from "@/app/_server/actions/file";
import { USERS_FILE } from "@/app/_consts/files";
import { logAudit, logAuthEvent } from "@/app/_server/actions/log";
import { cookieBasics, isDebugFlag, getSessionCookieName } from "@/app/_utils/env-utils";
import {
  LINK_COOKIE_MAX_AGE_SECONDS,
  OIDC_CALLBACK_PATH,
  OidcCookies,
  SSO_REFUSAL_CODES,
  SsoErrorCodes,
  SsoRefusals,
} from "@/app/_consts/sso";
import { SESSION_MAX_AGE_SECONDS } from "@/app/_consts/sessions";
import {
  SsoFailure,
  describeError,
  fetchDiscovery,
  jwtErrorCode,
  loginRedirect,
  providerErrorCode,
  refuseSso,
  tokenErrorCode,
  toProviderUrl,
} from "@/app/_utils/oidc-utils";

const debugProxy = isDebugFlag("proxy");

function base64UrlEncode(buffer: Buffer) {
  return buffer
    .toString("base64")
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/g, "");
}

const namesIn = (list: string | undefined): string[] =>
  (list || "")
    .split(",")
    .map((name) => name.trim())
    .filter(Boolean);

function checkClaims(
  allowedClaimValues: string | undefined,
  availableClaimValues: string[] | string,
) {
  let available: string[] = [];
  if (Array.isArray(availableClaimValues)) {
    available = availableClaimValues;
  } else if (typeof availableClaimValues === "string") {
    available = availableClaimValues.split(/[\s,]+/).filter(Boolean);
  }

  return namesIn(allowedClaimValues).some((name) => available.includes(name));
}

const adminLists = ({ groups, roles }: JWTPayload) => [
  { names: process.env.OIDC_ADMIN_GROUPS, list: groups },
  { names: process.env.OIDC_ADMIN_ROLES, list: roles },
];

const guestLists = ({ groups, roles }: JWTPayload) => [
  { names: process.env.OIDC_USER_GROUPS, list: groups },
  { names: process.env.OIDC_USER_ROLES, list: roles },
];

const haveArrived = (lists: ReturnType<typeof adminLists>): boolean => {
  const awaited = lists.filter(({ names }) => namesIn(names).length > 0);
  return awaited.length > 0 && awaited.every(({ list }) => Array.isArray(list) || typeof list === "string");
};

const saysNo = (claims: JWTPayload): boolean =>
  haveArrived(guestLists(claims)) && haveArrived([...guestLists(claims), ...adminLists(claims)]);

const STILL_ADMIN = "SSO says they are no admin, but the list of users couldn't be saved. If SSO made them one, they still are";
const STILL_SIGNED_IN = "SSO turned them away, but the list of sessions couldn't be saved, so they are still signed in";

const askTwice = async <T>(ask: () => Promise<T>): Promise<T> => (await ask()) || ask();

const logLostAdmin = (username: string, errorMessage?: string) =>
  logAudit({
    level: "WARNING",
    action: "user_updated",
    category: "user",
    success: !errorMessage,
    username,
    errorMessage,
    metadata: { reason: "left_sso_admin_group", changes: ["isAdmin"], targetUser: username },
  });

const takeCrownAtDoor = async (isAdmin: boolean | undefined, identity: SsoIdentity): Promise<void> => {
  const uncrowned = await askTwice(() => handBackCrown(isAdmin, identity));
  const failure = uncrowned ? undefined : STILL_ADMIN;
  for (const username of uncrowned ?? (await accountsBehind(identity))) {
    if (failure) console.error(`SSO CALLBACK - ${username}: ${failure}`);
    await logLostAdmin(username, failure);
  }
};

const showOut = async (identity: SsoIdentity): Promise<void> => {
  for (const username of await accountsBehind(identity)) {
    if (await askTwice(() => removeAllSessionsForUser(username))) {
      await logAuthEvent("session_terminated", username, true);
    } else {
      console.error(`SSO CALLBACK - ${username}: ${STILL_SIGNED_IN}`);
      await logAuthEvent("session_terminated", username, false, STILL_SIGNED_IN);
    }
  }
};

const readOauthError = async (response: Response): Promise<string | undefined> => {
  try {
    const body: { error?: unknown } = await response.json();
    return typeof body.error === "string" ? body.error : undefined;
  } catch (error) {
    console.error("SSO CALLBACK - token error response is not JSON:", describeError(error));
    return undefined;
  }
};

const localSessionOf = async (request: NextRequest): Promise<{ id: string; username: string } | null> => {
  const id = request.cookies.get(getSessionCookieName())?.value;
  if (!id) return null;

  const [sessions, meta] = await Promise.all([readSessions(), readSessionMeta()]);
  const username = sessions[id];
  const details = meta[id];
  const isLive = details?.loginType === "local" && details.username === username && !isSessionRefused(details);

  return username && isLive ? { id, username } : null;
};

const completeLogin = async (request: NextRequest, appUrl: string) => {
  let issuer = process.env.OIDC_ISSUER || "";
  if (issuer && !issuer.endsWith("/")) {
    issuer = `${issuer}/`;
  }
  const clientId = await getEnvOrFile("OIDC_CLIENT_ID", "OIDC_CLIENT_ID_FILE");
  if (!issuer || !clientId) {
    throw new SsoFailure(
      SsoErrorCodes.MISCONFIGURED,
      `${issuer ? "OIDC_CLIENT_ID" : "OIDC_ISSUER"} is not set`,
    );
  }

  const params = request.nextUrl.searchParams;
  const providerError = params.get("error");
  if (providerError) {
    throw new SsoFailure(
      providerErrorCode(providerError),
      `provider returned "${providerError}": ${params.get("error_description") || "no description"}`,
    );
  }

  const code = params.get("code");
  const state = params.get("state");
  const savedState = request.cookies.get(OidcCookies.STATE)?.value;
  const verifier = request.cookies.get(OidcCookies.VERIFIER)?.value;
  const nonce = request.cookies.get(OidcCookies.NONCE)?.value;
  if (!code || !state || !savedState || state !== savedState || !verifier) {
    throw new SsoFailure(
      SsoErrorCodes.CALLBACK_FAILED,
      "missing code, state or verifier, or state mismatch (expired login, blocked cookies or another tab)",
    );
  }

  const discovery = await fetchDiscovery(issuer, ["token_endpoint", "jwks_uri"]);
  const tokenEndpoint = toProviderUrl(discovery.token_endpoint, "token_endpoint");
  const oidcIssuer = discovery.issuer;

  const JWKS = createRemoteJWKSet(toProviderUrl(discovery.jwks_uri, "jwks_uri"));

  const redirectUri = `${appUrl}${OIDC_CALLBACK_PATH}`;
  const clientSecret = await getEnvOrFile(
    "OIDC_CLIENT_SECRET",
    "OIDC_CLIENT_SECRET_FILE",
  );
  const body = new URLSearchParams();

  body.set("grant_type", "authorization_code");
  body.set("code", code);
  body.set("redirect_uri", redirectUri);
  body.set("client_id", clientId);
  body.set("code_verifier", verifier);

  if (clientSecret) {
    body.set("client_secret", clientSecret);
  }

  let tokenRes: Response;
  try {
    tokenRes = await fetch(tokenEndpoint, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body,
    });
  } catch (error) {
    throw new SsoFailure(
      SsoErrorCodes.UNREACHABLE,
      `token request to ${tokenEndpoint.origin} failed: ${describeError(error)}`,
    );
  }

  if (!tokenRes.ok) {
    const oauthError = await readOauthError(tokenRes);
    throw new SsoFailure(
      tokenErrorCode(tokenRes.status, oauthError),
      `token endpoint answered ${tokenRes.status} ${oauthError || tokenRes.statusText} (check client id, client secret and redirect URI)`,
    );
  }

  let token: { id_token?: string; access_token?: string };
  try {
    token = await tokenRes.json();
  } catch (error) {
    throw new SsoFailure(
      SsoErrorCodes.MISCONFIGURED,
      `token response is not JSON: ${describeError(error)}`,
    );
  }
  const idToken = token.id_token;
  const accessToken = token.access_token;
  if (!idToken) {
    throw new SsoFailure(
      SsoErrorCodes.MISCONFIGURED,
      "token response has no id_token (is the openid scope allowed for this client?)",
    );
  }

  if (debugProxy) {
    console.log("ID_TOKEN_DEBUG:", {
      tokenLength: idToken.length,
      tokenStart: idToken.substring(0, 50),
      tokenParts: idToken.split(".").length,
      isValidJWT: /^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/.test(
        idToken,
      ),
    });
  }

  let claims: { [key: string]: any };
  try {
    const { payload } = await jwtVerify(idToken, JWKS, {
      issuer: oidcIssuer,
      audience: clientId,
      clockTolerance: 5,
    });
    claims = payload;
  } catch (error) {
    if (debugProxy) {
      console.error("ID_TOKEN_ERROR_DEBUG:", {
        tokenLength: idToken?.length,
        tokenStructure: idToken?.split(".").length,
        error: describeError(error),
      });
    }
    throw new SsoFailure(
      jwtErrorCode(error),
      `ID token validation failed: ${describeError(error)}`,
    );
  }

  if (nonce && claims.nonce && claims.nonce !== nonce) {
    throw new SsoFailure(SsoErrorCodes.CALLBACK_FAILED, "ID token nonce does not match");
  }

  const missingIdentityClaims = !claims.preferred_username && !claims.email;
  const missingAuthzClaims = !claims.groups && !claims.roles;
  const needsUserinfo =
    (missingIdentityClaims || missingAuthzClaims) &&
    discovery.userinfo_endpoint &&
    accessToken;

  if (needsUserinfo) {
    try {
      if (debugProxy) {
        console.log(
          "OIDC USERINFO FALLBACK - Critical claims missing from ID token, fetching from userinfo endpoint:",
          {
            hasPreferredUsername: !!claims.preferred_username,
            hasEmail: !!claims.email,
            hasGroups: !!claims.groups,
            hasRoles: !!claims.roles,
            missingIdentityClaims,
            missingAuthzClaims,
            userinfoEndpoint: discovery.userinfo_endpoint,
            hasAccessToken: !!accessToken,
          },
        );
      }

      const userinfoResponse = await fetch(discovery.userinfo_endpoint!, {
        headers: {
          Authorization: `Bearer ${accessToken}`,
        },
      });

      if (userinfoResponse.ok) {
        const contentType = userinfoResponse.headers.get("content-type") || "";
        let userinfoClaims: any;

        if (contentType.includes("jwt")) {
          const jwtString = await userinfoResponse.text();
          userinfoClaims = decodeJwt(jwtString);

          if (debugProxy) {
            console.log(
              "OIDC USERINFO FALLBACK - Received JWT response from userinfo endpoint, decoded claims:",
              userinfoClaims,
            );
          }
        } else {
          userinfoClaims = await userinfoResponse.json();

          if (debugProxy) {
            console.log(
              "OIDC USERINFO FALLBACK - Successfully fetched claims from userinfo endpoint:",
              userinfoClaims,
            );
          }
        }

        claims = { ...userinfoClaims, ...claims };

        await logAudit({
          level: "DEBUG",
          action: "login",
          category: "auth",
          success: true,
          username: "system",
          metadata: {
            oidcUserinfoFallback: true,
            userinfoEndpoint: discovery.userinfo_endpoint,
            claimsFetched: Object.keys(userinfoClaims),
          },
        });
      } else {
        if (debugProxy) {
          console.warn(
            "OIDC USERINFO FALLBACK - Userinfo endpoint request failed, continuing with ID token claims:",
            {
              status: userinfoResponse.status,
              statusText: userinfoResponse.statusText,
            },
          );
        }
      }
    } catch (error) {
      if (debugProxy) {
        console.warn(
          "OIDC USERINFO FALLBACK - Error fetching from userinfo endpoint, continuing with ID token claims:",
          error,
        );
      }
    }
  }

  const preferred = claims.preferred_username as string | undefined;
  const email = claims.email as string | undefined;
  const sub = claims.sub as string | undefined;
  const username =
    preferred || (email ? email.split("@")[0] : undefined) || sub || "";

  if (debugProxy) {
    console.log("SSO CALLBACK - claims", claims);
  }

  if (!username || !sub) {
    throw new SsoFailure(
      SsoErrorCodes.MISCONFIGURED,
      "ID token has no sub claim or nothing to name the user after",
    );
  }

  if (!isSafeUsername(username)) {
    throw new SsoFailure(
      SsoErrorCodes.MISCONFIGURED,
      "ID token username can't contain slashes or start with a dot",
    );
  }

  const isInAdminGroup = checkClaims(
    process.env.OIDC_ADMIN_GROUPS,
    claims.groups,
  );
  const isInAdminRole = checkClaims(process.env.OIDC_ADMIN_ROLES, claims.roles);

  const isAdmin = isInAdminGroup || isInAdminRole || (haveArrived(adminLists(claims)) ? false : undefined);
  const identity: SsoIdentity = { issuer: (claims.iss as string | undefined) || issuer, subject: sub };

  if (debugProxy) {
    console.log("SSO CALLBACK - groups processing:", {
      envOidcAdminGroups: process.env.OIDC_ADMIN_GROUPS,
      envOidcAdminRoles: process.env.OIDC_ADMIN_ROLES,
      claimsGroups: claims.groups,
      claimsRoles: claims.roles,
      isInAdminGroup,
      isInAdminRole,
    });
  }

  if (process.env.OIDC_USER_GROUPS || process.env.OIDC_USER_ROLES) {
    const isInAllowedGroup = checkClaims(
      process.env.OIDC_USER_GROUPS,
      claims.groups,
    );
    const isInAllowedRole = checkClaims(
      process.env.OIDC_USER_ROLES,
      claims.roles,
    );

    if (debugProxy) {
      console.log("SSO CALLBACK - user authorization check:", {
        envOidcUserGroups: process.env.OIDC_USER_GROUPS,
        envOidcUserRoles: process.env.OIDC_USER_ROLES,
        claimsGroups: claims.groups,
        claimsRoles: claims.roles,
        isInAllowedGroup,
        isInAllowedRole,
        isAdmin,
      });
    }

    if (!isInAllowedGroup && !isInAllowedRole && !isAdmin) {
      if (debugProxy) {
        console.log("SSO CALLBACK - user not authorized:", {
          username,
          requiredGroups: process.env.OIDC_USER_GROUPS,
          requiredRoles: process.env.OIDC_USER_ROLES,
          userGroups: claims.groups,
          userRoles: claims.roles,
        });
      }

      await logAudit({
        level: "WARNING",
        action: "login",
        category: "auth",
        success: false,
        username,
        metadata: {
          reason: "user_not_in_allowed_groups",
          requiredGroups: process.env.OIDC_USER_GROUPS,
          requiredRoles: process.env.OIDC_USER_ROLES,
          userGroups: claims.groups,
          userRoles: claims.roles,
        },
      });
      await Promise.all([takeCrownAtDoor(isAdmin, identity), saysNo(claims) && showOut(identity)]);

      return loginRedirect(appUrl, SsoErrorCodes.UNAUTHORIZED);
    }
  }

  const users = (await readJsonFile(USERS_FILE)) || [];
  if (users.length === 0) {
    await ensureCorDirsAndFiles();
  }

  const proof = await localSessionOf(request);
  const admission = await ensureUser(
    username,
    isAdmin,
    identity,
    proof?.username,
  );

  if (admission.refusal) {
    await logAudit({
      level: "WARNING",
      action: "login",
      category: "auth",
      success: false,
      username,
      metadata: { reason: admission.refusal },
    });
    await takeCrownAtDoor(isAdmin, identity);

    const turnedAway = loginRedirect(appUrl, SSO_REFUSAL_CODES[admission.refusal]);
    if (admission.refusal === SsoRefusals.UNPROVEN) {
      turnedAway.cookies.set(OidcCookies.LINK, admission.username, {
        ...cookieBasics(),
        maxAge: LINK_COOKIE_MAX_AGE_SECONDS,
      });
    }
    return turnedAway;
  }

  if (admission.lostAdmin) await logLostAdmin(admission.username);

  const sessionId = base64UrlEncode(crypto.randomBytes(32));
  const response = NextResponse.redirect(`${appUrl}/`);
  response.cookies.set(getSessionCookieName(), sessionId, {
    ...cookieBasics(),
    maxAge: SESSION_MAX_AGE_SECONDS,
  });

  if (proof?.username === admission.username) {
    await swapSession(proof.id, sessionId, admission.username, "sso");
  } else {
    await createSession(sessionId, admission.username, "sso");
  }

  response.cookies.delete(OidcCookies.VERIFIER);
  response.cookies.delete(OidcCookies.STATE);
  response.cookies.delete(OidcCookies.NONCE);
  response.cookies.delete(OidcCookies.LINK);
  return response;
};

export async function GET(request: NextRequest) {
  const appUrl = process.env.APP_URL || request.nextUrl.origin;

  if (getAuthMode() !== "oidc") {
    return loginRedirect(appUrl);
  }

  try {
    return await completeLogin(request, appUrl);
  } catch (error) {
    return refuseSso(appUrl, "CALLBACK", error, SsoErrorCodes.CALLBACK_FAILED);
  }
}
