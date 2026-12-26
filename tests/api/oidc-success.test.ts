import { afterAll, beforeAll, beforeEach, afterEach, describe, expect, it, vi } from "vitest";
import http from "http";
import { AddressInfo } from "net";
import crypto from "crypto";
import fsPromises from "fs/promises";
import path from "path";
import speakeasy from "speakeasy";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "fs";
import { NextRequest, NextResponse } from "next/server";
import { JWTPayload, SignJWT, exportJWK, generateKeyPair } from "jose";

const { home, root, jar } = vi.hoisted(() => {
  const os = process.getBuiltinModule("os");
  const fs = process.getBuiltinModule("fs");
  const nodePath = process.getBuiltinModule("path");
  const previous = process.cwd();

  process.chdir(fs.mkdtempSync(nodePath.join(os.tmpdir(), "jotty-oidc-success-")));

  return { home: previous, root: process.cwd(), jar: new Map<string, string>() };
});

vi.unmock("fs/promises");
vi.unmock("speakeasy");
vi.unmock("libsodium-wrappers-sumo");

const mockLogAudit = vi.fn();
const mockLogAuthEvent = vi.fn();

vi.mock("@/app/_server/actions/log", () => ({
  logAudit: (...args: unknown[]) => mockLogAudit(...args),
  logAuthEvent: (...args: unknown[]) => mockLogAuthEvent(...args),
}));

vi.mock("next/headers", () => ({
  cookies: () => ({
    get: (name: string) => (jar.has(name) ? { value: jar.get(name) } : undefined),
    set: (name: string, value: string) => jar.set(name, value),
    delete: (name: string) => jar.delete(name),
  }),
  headers: () => ({
    get: (name: string) => (name === "user-agent" ? "Sso Test Browser" : null),
  }),
}));

import { GET as LOGIN } from "@/app/api/oidc/login/route";
import { GET as CALLBACK } from "@/app/api/oidc/callback/route";
import { OidcCookies, SSO_REFUSAL_CODES, SsoErrorCodes, SsoRefusals } from "@/app/_consts/sso";
import { SESSION_DATA_FILE, SESSIONS_FILE, USERS_FILE } from "@/app/_consts/files";
import { User } from "@/app/_types";
import { login, verifyMfaLogin } from "@/app/_server/actions/auth";
import { isAdmin } from "@/app/_server/actions/users/auth";
import { getCurrentUser } from "@/app/_server/actions/users/queries";
import { hashPassword } from "@/app/_server/actions/auth/password";
import { encryptMfaSecret } from "@/app/_server/actions/mfa/secret";
import { LoginType, SessionData } from "@/app/_server/actions/session/store";

const APP = "http://jotty.test";
const CLIENT_ID = "jotty-client";
const KID = "test-key";
const REALM = "/realms/jotty";
const ADMIN_GROUP = "jotty-admins";
const USER_GROUP = "jotty-users";
const OIDC_COOKIE_NAMES = Object.values(OidcCookies);
const LOGIN_COOKIE_NAMES = OIDC_COOKIE_NAMES.filter((name) => name !== OidcCookies.LINK);

interface Grant {
  nonce: string;
  challenge: string;
  redirectUri: string;
}

interface Provider {
  issuer: string;
  claims: Record<string, unknown>;
  userinfo: Record<string, unknown> | null;
  secret: string | null;
  grants: Map<string, Grant>;
  tokenBodies: URLSearchParams[];
  userinfoCalls: number;
}

let server: http.Server;
let signKey: CryptoKey;
let publicJwk: Record<string, unknown>;

const provider: Provider = {
  issuer: "",
  claims: {},
  userinfo: null,
  secret: null,
  grants: new Map(),
  tokenBodies: [],
  userinfoCalls: 0,
};

const b64url = (buffer: Buffer) => buffer.toString("base64url");
const challengeOf = (verifier: string) =>
  b64url(crypto.createHash("sha256").update(verifier).digest());

const send = (res: http.ServerResponse, status: number, body: unknown) => {
  res.writeHead(status, { "content-type": "application/json" });
  res.end(JSON.stringify(body));
};

const readBody = (req: http.IncomingMessage): Promise<string> =>
  new Promise((resolve) => {
    let raw = "";
    req.on("data", (chunk) => (raw += chunk));
    req.on("end", () => resolve(raw));
  });

const signIdToken = (grant: Grant) =>
  new SignJWT({ ...provider.claims, nonce: grant.nonce } as JWTPayload)
    .setProtectedHeader({ alg: "RS256", kid: KID })
    .setIssuer(provider.issuer)
    .setAudience(CLIENT_ID)
    .setIssuedAt()
    .setExpirationTime("5m")
    .sign(signKey);

const issueTokens = async (req: http.IncomingMessage, res: http.ServerResponse) => {
  const form = new URLSearchParams(await readBody(req));
  provider.tokenBodies.push(form);
  const grant = provider.grants.get(form.get("code") || "");
  const verifier = form.get("code_verifier") || "";

  if (!grant || challengeOf(verifier) !== grant.challenge) {
    return send(res, 400, { error: "invalid_grant" });
  }
  if (form.get("redirect_uri") !== grant.redirectUri || form.get("client_id") !== CLIENT_ID) {
    return send(res, 400, { error: "invalid_request" });
  }
  if (provider.secret !== (form.get("client_secret") ?? null)) {
    return send(res, 401, { error: "invalid_client" });
  }

  provider.grants.delete(form.get("code") || "");
  send(res, 200, {
    token_type: "Bearer",
    access_token: "access-for-test",
    id_token: await signIdToken(grant),
  });
};

const serveUserinfo = (req: http.IncomingMessage, res: http.ServerResponse) => {
  provider.userinfoCalls += 1;
  if (req.headers.authorization !== "Bearer access-for-test" || !provider.userinfo) {
    return send(res, 401, { error: "invalid_token" });
  }
  send(res, 200, provider.userinfo);
};

const route = async (req: http.IncomingMessage, res: http.ServerResponse) => {
  const url = new URL(req.url || "/", provider.issuer);
  const base = url.pathname.replace(REALM, "");

  if (base === "/.well-known/openid-configuration") {
    return send(res, 200, {
      issuer: provider.issuer,
      authorization_endpoint: `${provider.issuer}/protocol/auth`,
      token_endpoint: `${provider.issuer}/protocol/token`,
      jwks_uri: `${provider.issuer}/protocol/certs`,
      userinfo_endpoint: `${provider.issuer}/protocol/userinfo`,
    });
  }
  if (base === "/protocol/certs") return send(res, 200, { keys: [publicJwk] });
  if (base === "/protocol/token" && req.method === "POST") return issueTokens(req, res);
  if (base === "/protocol/userinfo") return serveUserinfo(req, res);
  send(res, 404, { error: "not_found" });
};

const authorize = (location: URL) => {
  const code = b64url(crypto.randomBytes(12));
  provider.grants.set(code, {
    nonce: location.searchParams.get("nonce") || "",
    challenge: location.searchParams.get("code_challenge") || "",
    redirectUri: location.searchParams.get("redirect_uri") || "",
  });
  return code;
};

const cookieHeader = (response: Response) =>
  response.headers
    .getSetCookie()
    .map((line) => line.split(";")[0])
    .join("; ");

const signIn = async (held = "") => {
  const login = await LOGIN(new NextRequest(`${APP}/api/oidc/login`));
  const location = new URL(login.headers.get("location") || "");
  const code = authorize(location);
  const state = location.searchParams.get("state") || "";
  const callback = await CALLBACK(
    new NextRequest(`${APP}/api/oidc/callback?code=${code}&state=${state}`, {
      headers: { cookie: [cookieHeader(login), held].filter(Boolean).join("; ") },
    }),
  );
  return { login, location, callback };
};

const dataPath = (file: string) => path.join(root, file);
const readJson = <T>(file: string, fallback: T): T =>
  existsSync(dataPath(file)) ? JSON.parse(readFileSync(dataPath(file), "utf-8")) : fallback;
const users = () => readJson<User[]>(USERS_FILE, []);
const userNamed = (name: string) => users().find((user) => user.username === name);
const sessions = () => readJson<Record<string, string>>(SESSIONS_FILE, {});
const sessionMeta = () => readJson<Record<string, SessionData>>(SESSION_DATA_FILE, {});

const seedUsers = (records: Partial<User>[]) => {
  mkdirSync(path.dirname(dataPath(USERS_FILE)), { recursive: true });
  writeFileSync(dataPath(USERS_FILE), JSON.stringify(records));
};

const fillDisk = (file: string, refusals: number) => {
  const rename = fsPromises.rename;
  let left = refusals;
  vi.spyOn(fsPromises, "rename").mockImplementation(async (from, to) => {
    if (to === dataPath(file) && left-- > 0) throw new Error("ENOSPC: no space left on device");
    return rename(from, to);
  });
};

const setCookieLine = (response: Response, name: string) =>
  response.headers.getSetCookie().find((line) => line.startsWith(`${name}=`)) || "";

const expectSignedIn = (callback: NextResponse, username: string, cookieName = "session") => {
  expect(callback.status).toBe(307);
  expect(callback.headers.get("location")).toBe(`${APP}/`);

  const sessionCookie = callback.cookies.get(cookieName);
  expect(sessionCookie?.value).toMatch(/^[A-Za-z0-9_-]{43}$/);
  expect(sessionCookie).toMatchObject({
    httpOnly: true,
    sameSite: "lax",
    path: "/",
    maxAge: 30 * 24 * 60 * 60,
  });

  const sessionId = sessionCookie?.value || "";
  expect(sessions()[sessionId]).toBe(username);
  expect(sessionMeta()[sessionId]).toMatchObject({
    id: sessionId,
    username,
    loginType: "sso",
    userAgent: "Sso Test Browser",
  });

  OIDC_COOKIE_NAMES.forEach((name) => {
    expect(callback.cookies.get(name)?.value).toBe("");
    expect(setCookieLine(callback, name)).toContain("Expires=Thu, 01 Jan 1970");
  });

  expect(existsSync(path.join(root, "data", "notes", username))).toBe(true);
  expect(existsSync(path.join(root, "data", "checklists", username))).toBe(true);
  return sessionCookie;
};

beforeAll(async () => {
  const pair = await generateKeyPair("RS256");
  signKey = pair.privateKey;
  publicJwk = { ...(await exportJWK(pair.publicKey)), kid: KID, alg: "RS256", use: "sig" };
  server = http.createServer((req, res) => {
    route(req, res).catch((error) => {
      console.error("test provider blew up:", error);
      send(res, 500, { error: "server_error" });
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  provider.issuer = `http://127.0.0.1:${(server.address() as AddressInfo).port}${REALM}`;
});

afterAll(async () => {
  await new Promise((resolve) => server.close(resolve));
  process.chdir(home);
  rmSync(root, { recursive: true, force: true });
});

beforeEach(() => {
  rmSync(path.join(root, "data"), { recursive: true, force: true });
  seedUsers([]);
  provider.claims = {};
  provider.userinfo = null;
  provider.secret = null;
  provider.grants.clear();
  provider.tokenBodies = [];
  provider.userinfoCalls = 0;
  mockLogAudit.mockClear();
  mockLogAuthEvent.mockClear();
  jar.clear();
  vi.stubEnv("AUTH_MODE", "oidc");
  vi.stubEnv("APP_URL", APP);
  vi.stubEnv("OIDC_ISSUER", provider.issuer);
  vi.stubEnv("OIDC_CLIENT_ID", CLIENT_ID);
  vi.stubEnv("OIDC_CLIENT_SECRET", "");
  vi.stubEnv("OIDC_CLIENT_ID_FILE", "");
  vi.stubEnv("OIDC_CLIENT_SECRET_FILE", "");
  vi.stubEnv("OIDC_ADMIN_GROUPS", "");
  vi.stubEnv("OIDC_ADMIN_ROLES", "");
  vi.stubEnv("OIDC_USER_GROUPS", "");
  vi.stubEnv("OIDC_USER_ROLES", "");
  vi.stubEnv("OIDC_GROUPS_SCOPE", undefined);
  vi.stubEnv("HTTPS", "");
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});

describe("oidc login hands off to the provider", () => {
  it("builds a PKCE authorization request and parks verifier, state and nonce in cookies", async () => {
    const login = await LOGIN(new NextRequest(`${APP}/api/oidc/login`));
    const location = new URL(login.headers.get("location") || "");

    expect(login.status).toBe(307);
    expect(`${location.origin}${location.pathname}`).toBe(`${provider.issuer}/protocol/auth`);
    expect(Object.fromEntries(location.searchParams)).toMatchObject({
      response_type: "code",
      client_id: CLIENT_ID,
      redirect_uri: `${APP}/api/oidc/callback`,
      scope: "openid profile email",
      code_challenge_method: "S256",
    });

    const verifier = login.cookies.get(OidcCookies.VERIFIER)?.value || "";
    expect(challengeOf(verifier)).toBe(location.searchParams.get("code_challenge"));
    expect(login.cookies.get(OidcCookies.STATE)?.value).toBe(location.searchParams.get("state"));
    expect(login.cookies.get(OidcCookies.NONCE)?.value).toBe(location.searchParams.get("nonce"));
    LOGIN_COOKIE_NAMES.forEach((name) =>
      expect(login.cookies.get(name)).toMatchObject({
        httpOnly: true,
        secure: false,
        sameSite: "lax",
        path: "/",
        maxAge: 600,
      }),
    );
  });

  it("asks for the groups scope only when admin groups are configured", async () => {
    vi.stubEnv("OIDC_ADMIN_GROUPS", ADMIN_GROUP);
    const scopeOf = async () =>
      new URL(
        (await LOGIN(new NextRequest(`${APP}/api/oidc/login`))).headers.get("location") || "",
      ).searchParams.get("scope");

    expect(await scopeOf()).toBe("openid profile email groups");
    vi.stubEnv("OIDC_GROUPS_SCOPE", "memberships");
    expect(await scopeOf()).toBe("openid profile email memberships");
    vi.stubEnv("OIDC_GROUPS_SCOPE", "no");
    expect(await scopeOf()).toBe("openid profile email");
  });

  it("falls back to the request origin when APP_URL is not set", async () => {
    vi.stubEnv("APP_URL", "");
    const login = await LOGIN(new NextRequest("http://origin.test/api/oidc/login"));
    const location = new URL(login.headers.get("location") || "");
    expect(location.searchParams.get("redirect_uri")).toBe("http://origin.test/api/oidc/callback");
  });
});

describe("oidc callback signs people in", () => {
  it("makes the very first SSO user a superadmin using preferred_username", async () => {
    provider.claims = { sub: "sub-alice", preferred_username: "alice", email: "alice@corp.test", groups: [] };
    const { callback } = await signIn();

    expectSignedIn(callback, "alice");
    expect(users()).toHaveLength(1);
    expect(userNamed("alice")).toMatchObject({
      username: "alice",
      passwordHash: "",
      isAdmin: true,
      isSuperAdmin: true,
      ssoIssuer: provider.issuer,
      ssoSubject: "sub-alice",
    });
    expect(provider.userinfoCalls).toBe(0);
  });

  it("signs the first SSO user in on a fresh instance with no users file yet", async () => {
    rmSync(dataPath(USERS_FILE), { force: true });
    provider.claims = { sub: "sub-fresh", preferred_username: "fresh", groups: [] };
    const { callback } = await signIn();

    expectSignedIn(callback, "fresh");
    expect(userNamed("fresh")).toMatchObject({ isAdmin: true, isSuperAdmin: true });
  });

  it("recovers an instance left with an empty users file by the old seeding", async () => {
    writeFileSync(dataPath(USERS_FILE), "");
    provider.claims = { sub: "sub-empty", preferred_username: "empty", groups: [] };
    const { callback } = await signIn();

    expectSignedIn(callback, "empty");
    expect(users()).toHaveLength(1);
  });

  it("refuses to overwrite a users file that is not valid JSON", async () => {
    writeFileSync(dataPath(USERS_FILE), "[{ broken");
    provider.claims = { sub: "sub-broken", preferred_username: "broken", groups: [] };
    const { callback } = await signIn();

    expect(callback.headers.get("location")).toContain("error=");
    expect(readFileSync(dataPath(USERS_FILE), "utf-8")).toBe("[{ broken");
  });

  it("derives the username from the email local part when preferred_username is missing", async () => {
    seedUsers([{ username: "owner", isAdmin: true, isSuperAdmin: true, passwordHash: "x" }]);
    provider.claims = { sub: "sub-bob", email: "bob.smith@corp.test", groups: ["staff"] };
    const { callback } = await signIn();

    expectSignedIn(callback, "bob.smith");
    expect(userNamed("bob.smith")).toMatchObject({
      isAdmin: false,
      ssoIssuer: provider.issuer,
      ssoSubject: "sub-bob",
    });
    expect(userNamed("bob.smith")?.isSuperAdmin).toBeUndefined();
    expect(userNamed("owner")).toMatchObject({ isAdmin: true, isSuperAdmin: true, passwordHash: "x" });
  });

  it("promotes a member of OIDC_ADMIN_GROUPS to admin", async () => {
    vi.stubEnv("OIDC_ADMIN_GROUPS", `other, ${ADMIN_GROUP}`);
    seedUsers([{ username: "owner", isAdmin: true, isSuperAdmin: true, passwordHash: "x" }]);
    provider.claims = { sub: "sub-carol", preferred_username: "carol", groups: [ADMIN_GROUP, "staff"] };
    const { location, callback } = await signIn();

    expect(location.searchParams.get("scope")).toBe("openid profile email groups");
    expectSignedIn(callback, "carol");
    expect(userNamed("carol")).toMatchObject({ isAdmin: true });
    expect(userNamed("carol")?.isSuperAdmin).toBeUndefined();
  });

  it("keeps somebody outside OIDC_ADMIN_GROUPS a regular user", async () => {
    vi.stubEnv("OIDC_ADMIN_GROUPS", ADMIN_GROUP);
    seedUsers([{ username: "owner", isAdmin: true, isSuperAdmin: true, passwordHash: "x" }]);
    provider.claims = { sub: "sub-dave", preferred_username: "dave", groups: "staff readers" };
    const { callback } = await signIn();

    expectSignedIn(callback, "dave");
    expect(userNamed("dave")).toMatchObject({ isAdmin: false });
  });

  it("upgrades an existing regular user who is now in the admin group, without duplicating them", async () => {
    vi.stubEnv("OIDC_ADMIN_GROUPS", ADMIN_GROUP);
    seedUsers([
      { username: "owner", isAdmin: true, isSuperAdmin: true, passwordHash: "x" },
      { username: "erin", isAdmin: false, passwordHash: "", createdAt: "2024-01-01T00:00:00.000Z" },
    ]);
    provider.claims = { sub: "sub-erin", preferred_username: "erin", groups: [ADMIN_GROUP] };
    const { callback } = await signIn();

    expectSignedIn(callback, "erin");
    expect(users().filter((user) => user.username === "erin")).toHaveLength(1);
    expect(userNamed("erin")).toMatchObject({
      isAdmin: true,
      createdAt: "2024-01-01T00:00:00.000Z",
      ssoIssuer: provider.issuer,
      ssoSubject: "sub-erin",
    });
  });

  it("never demotes an admin from before Jotty noted who made them one", async () => {
    vi.stubEnv("OIDC_ADMIN_GROUPS", ADMIN_GROUP);
    seedUsers([
      { username: "owner", isAdmin: true, isSuperAdmin: true, passwordHash: "x" },
      { username: "fran", isAdmin: true, passwordHash: "" },
    ]);
    provider.claims = { sub: "sub-fran", preferred_username: "fran", groups: ["staff"] };
    expectSignedIn((await signIn()).callback, "fran");
    expect(userNamed("fran")).toMatchObject({ isAdmin: true });
  });

  describe("somebody SSO made an admin", () => {
    const OWNER = { username: "owner", isAdmin: true, isSuperAdmin: true, passwordHash: "x" };
    const comeBack = async (lists: Record<string, unknown>) => {
      provider.claims = { sub: "sub-kim", preferred_username: "kim", ...lists };
      expectSignedIn((await signIn()).callback, "kim");
      return userNamed("kim");
    };

    beforeEach(() => {
      vi.stubEnv("OIDC_ADMIN_GROUPS", ADMIN_GROUP);
      seedUsers([OWNER]);
    });

    it("stops being one at the next sign in after leaving the group", async () => {
      expect(await comeBack({ groups: [ADMIN_GROUP] })).toMatchObject({ isAdmin: true, isSsoAdmin: true });
      mockLogAudit.mockClear();

      const kim = await comeBack({ groups: ["staff"] });
      expect(kim?.isAdmin).toBe(false);
      expect(kim).not.toHaveProperty("isSsoAdmin");
      expect(mockLogAudit).toHaveBeenCalledWith(
        expect.objectContaining({ action: "user_updated", username: "kim", metadata: expect.objectContaining({ changes: ["isAdmin"] }) }),
      );

      expect(await comeBack({ groups: [ADMIN_GROUP] })).toMatchObject({ isAdmin: true, isSsoAdmin: true });
    });

    it("stops being one when the list comes back empty", async () => {
      await comeBack({ groups: [ADMIN_GROUP] });
      expect(await comeBack({ groups: [] })).toMatchObject({ isAdmin: false });
    });

    it.each([
      ["no lists arrive", {}],
      ["the provider keeps the list elsewhere", { roles: ["staff"], _claim_names: { groups: "src1" } }],
      ["only the other list arrives", { roles: ["staff"] }],
      ["the list can't be read", { groups: { broken: true } }],
    ])("stays one when %s", async (_why, lists) => {
      await comeBack({ groups: [ADMIN_GROUP] });
      expect(await comeBack(lists)).toMatchObject({ isAdmin: true, isSsoAdmin: true });
    });

    it("stays one when nobody asks for admin groups any more", async () => {
      await comeBack({ groups: [ADMIN_GROUP] });
      vi.stubEnv("OIDC_ADMIN_GROUPS", " , ");
      expect(await comeBack({ groups: ["staff"] })).toMatchObject({ isAdmin: true, isSsoAdmin: true });
    });

    describe("with groups and roles both set up", () => {
      beforeEach(async () => {
        vi.stubEnv("OIDC_ADMIN_ROLES", "jotty-admin");
        await comeBack({ groups: [ADMIN_GROUP], roles: [] });
      });

      it.each([
        ["the groups are missing", { roles: ["staff"] }],
        ["the roles are missing", { groups: ["staff"] }],
        ["both are missing", {}],
      ])("stays one when %s", async (_why, lists) => {
        expect(await comeBack(lists)).toMatchObject({ isAdmin: true, isSsoAdmin: true });
      });

      it.each([
        ["neither list says admin", { groups: ["staff"], roles: ["staff"] }],
        ["both arrive empty", { groups: [], roles: [] }],
        ["one arrives as empty text", { groups: "", roles: [] }],
      ])("stops being one when %s", async (_why, lists) => {
        expect((await comeBack(lists))?.isAdmin).toBe(false);
      });
    });

    it("only waits for the list that is set up", async () => {
      vi.stubEnv("OIDC_ADMIN_GROUPS", "");
      vi.stubEnv("OIDC_ADMIN_ROLES", "jotty-admin");
      await comeBack({ roles: ["jotty-admin"] });
      expect((await comeBack({ roles: ["staff"] }))?.isAdmin).toBe(false);
    });

    it("stays one with a role after leaving the group", async () => {
      vi.stubEnv("OIDC_ADMIN_ROLES", "jotty-admin");
      await comeBack({ groups: [ADMIN_GROUP] });
      expect(await comeBack({ groups: ["staff"], roles: ["jotty-admin"] })).toMatchObject({ isAdmin: true });
    });

    it("leaves an admin made by hand alone, in the group and after it", async () => {
      seedUsers([OWNER, { username: "kim", isAdmin: true, passwordHash: "" }]);
      expect(await comeBack({ groups: [ADMIN_GROUP] })).not.toHaveProperty("isSsoAdmin");
      expect(await comeBack({ groups: ["staff"] })).toMatchObject({ isAdmin: true });
    });

    it("never touches the system owner", async () => {
      seedUsers([{ username: "kim", isAdmin: true, isSuperAdmin: true, isSsoAdmin: true, passwordHash: "" }]);
      expect(await comeBack({ groups: ["staff"] })).toMatchObject({ isAdmin: true, isSuperAdmin: true });
    });
  });

  it("promotes through OIDC_ADMIN_ROLES too", async () => {
    vi.stubEnv("OIDC_ADMIN_ROLES", "jotty-admin");
    seedUsers([{ username: "owner", isAdmin: true, isSuperAdmin: true, passwordHash: "x" }]);
    provider.claims = { sub: "sub-gus", preferred_username: "gus", roles: ["jotty-admin"] };
    expectSignedIn((await signIn()).callback, "gus");
    expect(userNamed("gus")).toMatchObject({ isAdmin: true });
  });

  it("fills missing identity and groups from the userinfo endpoint", async () => {
    vi.stubEnv("OIDC_ADMIN_GROUPS", ADMIN_GROUP);
    seedUsers([{ username: "owner", isAdmin: true, isSuperAdmin: true, passwordHash: "x" }]);
    provider.claims = { sub: "sub-hana" };
    provider.userinfo = { sub: "sub-hana", preferred_username: "hana", groups: [ADMIN_GROUP] };
    const { callback } = await signIn();

    expectSignedIn(callback, "hana");
    expect(provider.userinfoCalls).toBe(1);
    expect(userNamed("hana")).toMatchObject({ isAdmin: true });
    expect(mockLogAudit).toHaveBeenCalledWith(
      expect.objectContaining({ metadata: expect.objectContaining({ oidcUserinfoFallback: true }) }),
    );
  });

  it("falls back to sub when nobody supplies a name", async () => {
    seedUsers([{ username: "owner", isAdmin: true, isSuperAdmin: true, passwordHash: "x" }]);
    provider.claims = { sub: "sub-ivy", groups: [] };
    expectSignedIn((await signIn()).callback, "sub-ivy");
  });

  it("refuses a username already bound to a different sub and does not promote it", async () => {
    vi.stubEnv("OIDC_ADMIN_GROUPS", ADMIN_GROUP);
    seedUsers([
      { username: "owner", isAdmin: true, isSuperAdmin: true, passwordHash: "x" },
      {
        username: "erin",
        isAdmin: false,
        passwordHash: "",
        ssoIssuer: provider.issuer,
        ssoSubject: "sub-real-erin",
      },
    ]);
    provider.claims = { sub: "sub-impostor", preferred_username: "erin", groups: [ADMIN_GROUP] };
    const { callback } = await signIn();

    expect(callback.status).toBe(307);
    expect(callback.headers.get("location")).toBe(
      `${APP}/auth/login?error=${SsoErrorCodes.UNAUTHORIZED}`,
    );
    expect(callback.cookies.get("session")).toBeUndefined();
    expect(Object.values(sessions())).not.toContain("erin");
    expect(userNamed("erin")).toMatchObject({
      isAdmin: false,
      ssoIssuer: provider.issuer,
      ssoSubject: "sub-real-erin",
    });
    expect(mockLogAudit).toHaveBeenCalledWith(
      expect.objectContaining({
        level: "WARNING",
        success: false,
        username: "erin",
        metadata: expect.objectContaining({ reason: "sso_identity_mismatch" }),
      }),
    );
  });

  it("binds a legacy unbound user from an email-only provider and promotes them", async () => {
    vi.stubEnv("OIDC_ADMIN_GROUPS", ADMIN_GROUP);
    seedUsers([
      { username: "owner", isAdmin: true, isSuperAdmin: true, passwordHash: "x" },
      { username: "bob.smith", isAdmin: false, passwordHash: "" },
    ]);
    provider.claims = { sub: "sub-bob", email: "bob.smith@corp.test", groups: [ADMIN_GROUP] };
    expectSignedIn((await signIn()).callback, "bob.smith");
    expect(userNamed("bob.smith")).toMatchObject({
      isAdmin: true,
      ssoIssuer: provider.issuer,
      ssoSubject: "sub-bob",
    });
  });

  it("signs a bound sub in to its own account when the provider sends a new name", async () => {
    seedUsers([
      { username: "owner", isAdmin: true, isSuperAdmin: true, passwordHash: "x" },
      {
        username: "erin",
        isAdmin: false,
        passwordHash: "",
        ssoIssuer: provider.issuer,
        ssoSubject: "sub-erin",
      },
    ]);
    provider.claims = { sub: "sub-erin", preferred_username: "erin2", groups: [] };
    expectSignedIn((await signIn()).callback, "erin");
    expect(userNamed("erin2")).toBeUndefined();
    expect(existsSync(path.join(root, "data", "notes", "erin2"))).toBe(false);
  });

  it("refuses a sub bound to two accounts with its own error and audit reason", async () => {
    seedUsers([
      { username: "owner", isAdmin: true, isSuperAdmin: true, passwordHash: "x" },
      { username: "erin", isAdmin: false, passwordHash: "", ssoIssuer: provider.issuer, ssoSubject: "sub-erin" },
      { username: "erin.old", isAdmin: false, passwordHash: "", ssoIssuer: provider.issuer, ssoSubject: "sub-erin" },
    ]);
    provider.claims = { sub: "sub-erin", preferred_username: "erin", groups: [] };
    const { callback } = await signIn();

    expect(callback.headers.get("location")).toBe(
      `${APP}/auth/login?error=${SsoErrorCodes.IDENTITY_CONFLICT}`,
    );
    expect(callback.cookies.get("session")).toBeUndefined();
    expect(Object.values(sessions())).toEqual([]);
    expect(mockLogAudit).toHaveBeenCalledWith(
      expect.objectContaining({
        level: "WARNING",
        success: false,
        username: "erin",
        metadata: expect.objectContaining({ reason: "sso_identity_conflict" }),
      }),
    );
  });

  it("signs in and promotes a user bound to the incoming sub", async () => {
    vi.stubEnv("OIDC_ADMIN_GROUPS", ADMIN_GROUP);
    seedUsers([
      { username: "owner", isAdmin: true, isSuperAdmin: true, passwordHash: "x" },
      {
        username: "erin",
        isAdmin: false,
        passwordHash: "",
        ssoIssuer: provider.issuer,
        ssoSubject: "sub-erin",
      },
    ]);
    provider.claims = { sub: "sub-erin", preferred_username: "erin", groups: [ADMIN_GROUP] };
    expectSignedIn((await signIn()).callback, "erin");
    expect(userNamed("erin")).toMatchObject({ isAdmin: true, ssoSubject: "sub-erin" });
  });

  it("uses __Host-session with the secure flag behind HTTPS in production", async () => {
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("HTTPS", "true");
    provider.claims = { sub: "sub-jo", preferred_username: "jo" };
    const { login, callback } = await signIn();

    LOGIN_COOKIE_NAMES.forEach((name) => expect(login.cookies.get(name)?.secure).toBe(true));
    const sessionCookie = expectSignedIn(callback, "jo", "__Host-session");
    expect(sessionCookie?.secure).toBe(true);
    expect(callback.cookies.get("session")).toBeUndefined();
  });
});

describe("oidc callback keeps one identity per account", () => {
  const refused = (callback: NextResponse) => {
    expect(callback.status).toBe(307);
    expect(callback.headers.get("location")).toContain("error=unauthorized");
    expect(callback.cookies.get("session")).toBeUndefined();
  };

  it("refuses a second subject whose email shares the local part", async () => {
    provider.claims = { sub: "victim-subject", email: "alex@corp.example", groups: [] };
    expectSignedIn((await signIn()).callback, "alex");

    provider.claims = { sub: "attacker-subject", email: "alex@personal.example", groups: [] };
    refused((await signIn()).callback);

    expect(users()).toHaveLength(1);
    expect(userNamed("alex")).toMatchObject({ isSuperAdmin: true, ssoSubject: "victim-subject" });
  });

  it("refuses a different subject sending the same preferred_username", async () => {
    seedUsers([{ username: "owner", isAdmin: true, isSuperAdmin: true, passwordHash: "" }]);
    provider.claims = { sub: "sub-owner", preferred_username: "owner" };
    expectSignedIn((await signIn()).callback, "owner");

    provider.claims = { sub: "sub-stranger", preferred_username: "owner" };
    refused((await signIn()).callback);
  });

  it("binds an existing account on its next sign in and keeps letting it back in", async () => {
    seedUsers([
      { username: "owner", isAdmin: true, isSuperAdmin: true, passwordHash: "x" },
      { username: "erin", isAdmin: false, passwordHash: "" },
    ]);
    provider.claims = { sub: "sub-erin", preferred_username: "erin" };
    expectSignedIn((await signIn()).callback, "erin");
    expect(userNamed("erin")).toMatchObject({ ssoIssuer: provider.issuer, ssoSubject: "sub-erin" });

    expectSignedIn((await signIn()).callback, "erin");
  });

  it("rebinds when the operator moves to a different provider", async () => {
    seedUsers([
      { username: "owner", isAdmin: true, isSuperAdmin: true, passwordHash: "x" },
      { username: "erin", isAdmin: false, passwordHash: "", ssoIssuer: "https://old.example", ssoSubject: "old-sub" },
    ]);
    provider.claims = { sub: "sub-erin", preferred_username: "erin" };
    expectSignedIn((await signIn()).callback, "erin");
    expect(userNamed("erin")).toMatchObject({ ssoIssuer: provider.issuer, ssoSubject: "sub-erin" });
  });

  it("lands an account renamed in jotty back in itself while the provider keeps the old name", async () => {
    seedUsers([
      { username: "owner", isAdmin: true, isSuperAdmin: true, passwordHash: "x" },
      { username: "erin.renamed", isAdmin: false, passwordHash: "", ssoIssuer: provider.issuer, ssoSubject: "sub-erin" },
    ]);
    provider.claims = { sub: "sub-erin", preferred_username: "erin" };
    expectSignedIn((await signIn()).callback, "erin.renamed");
    expect(userNamed("erin")).toBeUndefined();
    expect(users()).toHaveLength(2);
  });
});

describe("an account with a password that isn't linked yet", () => {
  const PASSWORD = "correct horse";
  const LINK_COOKIE = OidcCookies.LINK;
  const askedFirst = `${APP}/auth/login?error=${SsoErrorCodes.PASSWORD_NEEDED}`;
  let passwordHash = "";

  beforeAll(async () => {
    passwordHash = await hashPassword(PASSWORD);
  });

  const seedOwner = (extra: Partial<User> = {}, others: Partial<User>[] = []) =>
    seedUsers([{ username: "owner", isAdmin: true, isSuperAdmin: true, passwordHash, ...extra }, ...others]);

  const expectAsked = (callback: NextResponse, name = "owner") => {
    expect(callback.status).toBe(307);
    expect(callback.headers.get("location")).toBe(askedFirst);
    expect(callback.cookies.get("session")).toBeUndefined();
    expect(callback.cookies.get(LINK_COOKIE)).toMatchObject({ value: name, httpOnly: true, sameSite: "lax", path: "/" });
  };

  const keepLinkCookie = (callback: NextResponse) =>
    jar.set(LINK_COOKIE, callback.cookies.get(LINK_COOKIE)?.value || "");

  const formOf = (fields: Record<string, string>) => {
    const formData = new FormData();
    Object.entries(fields).forEach(([key, value]) => formData.append(key, value));
    return formData;
  };

  const typePassword = (username = "owner", password = PASSWORD) => login(formOf({ username, password }));

  const heldSession = () => `session=${jar.get("session")}`;

  const seedSession = (username: string, loginType: LoginType | undefined, extra: Partial<SessionData> = {}) => {
    const now = new Date().toISOString();
    const write = (file: string, value: object) => {
      mkdirSync(path.dirname(dataPath(file)), { recursive: true });
      writeFileSync(dataPath(file), JSON.stringify(value));
    };
    write(SESSIONS_FILE, { held: username });
    write(SESSION_DATA_FILE, {
      held: { id: "held", username, userAgent: "x", ipAddress: "x", createdAt: now, lastActivity: now, loginType, ...extra },
    });
    return "session=held";
  };

  it.each([
    ["preferred_username", { preferred_username: "owner" }],
    ["email", { email: "owner@personal.example" }],
    ["sub", { sub: "owner" }],
  ])("asks for the password when the name comes from %s", async (_claim, claims) => {
    vi.stubEnv("OIDC_ADMIN_GROUPS", ADMIN_GROUP);
    seedOwner({ isAdmin: false });
    provider.claims = { sub: "sub-owner", groups: [ADMIN_GROUP], ...claims };

    expectAsked((await signIn()).callback);
    expect(userNamed("owner")?.ssoSubject).toBeUndefined();
    expect(userNamed("owner")?.isAdmin).toBe(false);
    expect(sessions()).toEqual({});
    expect(mockLogAudit).toHaveBeenCalledWith(
      expect.objectContaining({ success: false, metadata: { reason: "sso_password_needed" } }),
    );
  });

  it("asks again when the provider changed since it was linked", async () => {
    seedOwner({ ssoIssuer: "https://old.example", ssoSubject: "old-sub" });
    provider.claims = { sub: "sub-owner", preferred_username: "owner" };

    expectAsked((await signIn()).callback);
    expect(userNamed("owner")).toMatchObject({ ssoIssuer: "https://old.example", ssoSubject: "old-sub" });
  });

  it("links once after the password, then never asks again", async () => {
    seedOwner();
    provider.claims = { sub: "sub-owner", preferred_username: "owner" };
    const first = await signIn();
    expectAsked(first.callback);
    keepLinkCookie(first.callback);

    await expect(typePassword()).rejects.toThrow("REDIRECT:/api/oidc/login");
    expect(jar.has(LINK_COOKIE)).toBe(false);
    const localId = jar.get("session")!;

    expectSignedIn((await signIn(heldSession())).callback, "owner");
    expect(userNamed("owner")).toMatchObject({ ssoIssuer: provider.issuer, ssoSubject: "sub-owner", isSuperAdmin: true });
    expect(sessions()[localId]).toBeUndefined();
    expect(sessionMeta()[localId]).toBeUndefined();

    expectSignedIn((await signIn()).callback, "owner");
    expect(users()).toHaveLength(1);
  });

  it("asks for the second factor too, and doesn't link before it", async () => {
    const secret = speakeasy.generateSecret().base32;
    seedOwner({ mfaEnabled: true, mfaSecret: await encryptMfaSecret(secret) });
    provider.claims = { sub: "sub-owner", preferred_username: "owner" };
    keepLinkCookie((await signIn()).callback);

    await expect(typePassword()).rejects.toThrow("REDIRECT:/auth/verify-mfa");
    const pending = jar.get("mfa-pending");
    expect(jar.has("session")).toBe(false);
    expectAsked((await signIn(`session=${pending}; mfa-pending=${pending}`)).callback);

    await expect(verifyMfaLogin(formOf({ code: speakeasy.totp({ secret, encoding: "base32" }) }))).rejects.toThrow("REDIRECT:/api/oidc/login");
    expectSignedIn((await signIn(heldSession())).callback, "owner");
    expect(userNamed("owner")).toMatchObject({ ssoSubject: "sub-owner" });
  });

  it("sends nobody through SSO after a wrong password", async () => {
    seedOwner();
    provider.claims = { sub: "sub-owner", preferred_username: "owner" };
    keepLinkCookie((await signIn()).callback);

    expect((await typePassword("owner", "wrong"))?.error).toBeTruthy();
    expect(jar.has("session")).toBe(false);
    expect(jar.has(LINK_COOKIE)).toBe(true);
  });

  it("lets somebody else on the same browser go home as usual", async () => {
    seedOwner({}, [{ username: "erin", isAdmin: false, passwordHash }]);
    provider.claims = { sub: "sub-owner", preferred_username: "owner" };
    keepLinkCookie((await signIn()).callback);

    await expect(typePassword("erin")).rejects.toThrow("REDIRECT:/");
    expect(jar.has(LINK_COOKIE)).toBe(false);
    expectAsked((await signIn(heldSession())).callback);
  });

  it("goes home after an ordinary password sign in", async () => {
    seedOwner();
    const error = await typePassword().catch((thrown: Error) => thrown);
    expect((error as Error).message).toBe("REDIRECT:/");
  });

  it.each<[string, string, LoginType | undefined, Partial<SessionData>]>([
    ["somebody else's session", "erin", "local", {}],
    ["an SSO session", "owner", "sso", {}],
    ["a directory session", "owner", "ldap", {}],
    ["a session still waiting for its code", "owner", "pending-mfa", {}],
    ["a session that doesn't say how it started", "owner", undefined, {}],
    ["an expired session", "owner", "local", { createdAt: "2020-01-01T00:00:00.000Z", lastActivity: "2020-01-01T00:00:00.000Z" }],
  ])("doesn't take %s for the password", async (_name, username, loginType, extra) => {
    seedOwner({}, [{ username: "erin", isAdmin: false, passwordHash }]);
    provider.claims = { sub: "sub-owner", preferred_username: "owner" };

    expectAsked((await signIn(seedSession(username, loginType, extra))).callback);
    expect(userNamed("owner")?.ssoSubject).toBeUndefined();
  });

  it("still refuses a different subject at the same provider, password or not", async () => {
    seedOwner({ ssoIssuer: provider.issuer, ssoSubject: "sub-owner" });
    provider.claims = { sub: "sub-stranger", preferred_username: "owner" };

    const { callback } = await signIn(seedSession("owner", "local"));

    expect(callback.headers.get("location")).toBe(`${APP}/auth/login?error=${SsoErrorCodes.UNAUTHORIZED}`);
    expect(userNamed("owner")).toMatchObject({ ssoSubject: "sub-owner" });
  });

  it("lets the only admin back in after emptying the password in users.json", async () => {
    seedOwner({ passwordHash: "" });
    provider.claims = { sub: "sub-owner", preferred_username: "owner" };

    expectSignedIn((await signIn()).callback, "owner");
    expect(userNamed("owner")).toMatchObject({ isSuperAdmin: true, ssoSubject: "sub-owner" });
    expect(users()).toHaveLength(1);
  });
});

describe("oidc client authentication variants", () => {
  it("works as a public PKCE client with no secret", async () => {
    provider.claims = { sub: "s", preferred_username: "pub" };
    expectSignedIn((await signIn()).callback, "pub");

    const body = provider.tokenBodies[0];
    expect(body.get("grant_type")).toBe("authorization_code");
    expect(body.get("client_id")).toBe(CLIENT_ID);
    expect(body.get("redirect_uri")).toBe(`${APP}/api/oidc/callback`);
    expect(body.get("code_verifier")).toBeTruthy();
    expect(body.has("client_secret")).toBe(false);
  });

  it("sends OIDC_CLIENT_SECRET alongside the PKCE verifier", async () => {
    vi.stubEnv("OIDC_CLIENT_SECRET", "shh-env");
    provider.secret = "shh-env";
    provider.claims = { sub: "s", preferred_username: "conf" };
    expectSignedIn((await signIn()).callback, "conf");
    expect(provider.tokenBodies[0].get("client_secret")).toBe("shh-env");
    expect(provider.tokenBodies[0].get("code_verifier")).toBeTruthy();
  });

  it("reads the client id and secret from *_FILE variables", async () => {
    const secrets = path.join(root, "secrets");
    mkdirSync(secrets, { recursive: true });
    writeFileSync(path.join(secrets, "id"), `${CLIENT_ID}\n`);
    writeFileSync(path.join(secrets, "secret"), "shh-file\n");
    vi.stubEnv("OIDC_CLIENT_ID", "");
    vi.stubEnv("OIDC_CLIENT_ID_FILE", path.join(secrets, "id"));
    vi.stubEnv("OIDC_CLIENT_SECRET", "ignored-when-file-set");
    vi.stubEnv("OIDC_CLIENT_SECRET_FILE", path.join(secrets, "secret"));
    provider.secret = "shh-file";
    provider.claims = { sub: "s", preferred_username: "filed" };

    expectSignedIn((await signIn()).callback, "filed");
    expect(provider.tokenBodies[0].get("client_secret")).toBe("shh-file");
  });

  it("accepts an issuer given with a trailing slash", async () => {
    vi.stubEnv("OIDC_ISSUER", `${provider.issuer}/`);
    provider.claims = { sub: "s", preferred_username: "slash" };
    expectSignedIn((await signIn()).callback, "slash");
  });
});

describe("oidc allowed groups bouncer", () => {
  beforeEach(() => {
    vi.stubEnv("OIDC_USER_GROUPS", USER_GROUP);
    seedUsers([{ username: "owner", isAdmin: true, isSuperAdmin: true, passwordHash: "x" }]);
  });

  it("lets in a member of OIDC_USER_GROUPS", async () => {
    provider.claims = { sub: "s", preferred_username: "kai", groups: [USER_GROUP] };
    expectSignedIn((await signIn()).callback, "kai");
    expect(userNamed("kai")).toMatchObject({ isAdmin: false });
  });

  it("lets an admin group member in even without the user group", async () => {
    vi.stubEnv("OIDC_ADMIN_GROUPS", ADMIN_GROUP);
    provider.claims = { sub: "s", preferred_username: "lee", groups: [ADMIN_GROUP] };
    expectSignedIn((await signIn()).callback, "lee");
    expect(userNamed("lee")).toMatchObject({ isAdmin: true });
  });

  it("sends an outsider back with ?error=unauthorized and creates nothing", async () => {
    provider.claims = { sub: "s", preferred_username: "mallory", groups: ["contractors"] };
    const before = readFileSync(dataPath(USERS_FILE), "utf-8");
    const { callback } = await signIn();

    expect(callback.status).toBe(307);
    expect(callback.headers.get("location")).toBe(
      `${APP}/auth/login?error=${SsoErrorCodes.UNAUTHORIZED}`,
    );
    expect(callback.cookies.get("session")).toBeUndefined();
    expect(readFileSync(dataPath(USERS_FILE), "utf-8")).toBe(before);
    expect(Object.values(sessions())).not.toContain("mallory");
    expect(mockLogAudit).toHaveBeenCalledWith(
      expect.objectContaining({
        level: "WARNING",
        success: false,
        username: "mallory",
        metadata: expect.objectContaining({ reason: "user_not_in_allowed_groups" }),
      }),
    );
  });

  describe("open sessions of somebody turned away at the door", () => {
    const LISTS = ["OIDC_USER_GROUPS", "OIDC_USER_ROLES", "OIDC_ADMIN_GROUPS", "OIDC_ADMIN_ROLES"];
    const kim = (extra: Partial<User> = {}) => ({
      username: "kim",
      passwordHash: "",
      apiKey: "ck_kims_lamps",
      ssoIssuer: provider.issuer,
      ssoSubject: "sub-kim",
      ...extra,
    });
    const openAt = (owner: string, device: string, loginType: LoginType = "sso") => ({ id: `${owner}-${device}`, username: owner, loginType });
    const seedSessions = (open: { id: string; username: string; loginType: LoginType }[]) => {
      const now = new Date().toISOString();
      const stamp = { userAgent: "", ipAddress: "", createdAt: now, lastActivity: now };
      writeFileSync(dataPath(SESSIONS_FILE), JSON.stringify(Object.fromEntries(open.map(({ id, username }) => [id, username]))));
      writeFileSync(dataPath(SESSION_DATA_FILE), JSON.stringify(Object.fromEntries(open.map((one) => [one.id, { ...one, ...stamp }]))));
    };
    const stillOpen = () => {
      const ids = Object.keys(JSON.parse(readFileSync(dataPath(SESSIONS_FILE), "utf-8")));
      expect(Object.keys(JSON.parse(readFileSync(dataPath(SESSION_DATA_FILE), "utf-8"))).sort()).toEqual([...ids].sort());
      return ids.sort();
    };
    const knock = async (claims: Record<string, unknown>) => {
      provider.claims = { sub: "sub-kim", preferred_username: "kim", ...claims };
      return (await signIn()).callback.headers.get("location")?.split("error=")[1];
    };
    const EVERYBODY = ["ben-laptop", "kim-laptop", "kim-phone"];

    beforeEach(() => {
      seedUsers([kim(), { username: "ben", passwordHash: "" }]);
      seedSessions([openAt("kim", "laptop"), openAt("kim", "phone", "local"), openAt("ben", "laptop")]);
      jar.set("session", "kim-laptop");
    });

    it.each([
      ["other groups", { groups: ["contractors"] }],
      ["no groups at all", { groups: [] }],
    ])("end on every device when the provider answers with %s", async (_why, claims) => {
      expect(await getCurrentUser()).toMatchObject({ username: "kim" });
      expect(await knock(claims)).toBe(SsoErrorCodes.UNAUTHORIZED);
      expect(stillOpen()).toEqual(["ben-laptop"]);
      expect(await getCurrentUser()).toBeNull();
    });

    it.each([SESSIONS_FILE, SESSION_DATA_FILE])("end at the second try when %s can't be written the first time", async (file) => {
      fillDisk(file, 1);
      expect(await knock({ groups: ["contractors"] })).toBe(SsoErrorCodes.UNAUTHORIZED);
      expect(stillOpen()).toEqual(["ben-laptop"]);
      expect(mockLogAuthEvent.mock.calls).toEqual([["session_terminated", "kim", true]]);
    });

    it("say so in the log when they can't be ended, and the page still says no", async () => {
      fillDisk(SESSIONS_FILE, Infinity);
      seedUsers([kim(), kim({ username: "ben" })]);
      expect(await knock({ groups: ["contractors"] })).toBe(SsoErrorCodes.UNAUTHORIZED);
      expect(stillOpen()).toEqual(EVERYBODY);
      expect(mockLogAuthEvent.mock.calls).toEqual(
        ["kim", "ben"].map((name) => ["session_terminated", name, false, expect.stringContaining("still signed in")]),
      );
    });

    it("leave the account and its API key as they were", async () => {
      const before = readFileSync(dataPath(USERS_FILE), "utf-8");
      await knock({ groups: ["contractors"] });
      expect(readFileSync(dataPath(USERS_FILE), "utf-8")).toBe(before);
    });

    it("stay when the list doesn't arrive", async () => {
      expect(await knock({})).toBe(SsoErrorCodes.UNAUTHORIZED);
      expect(stillOpen()).toEqual(EVERYBODY);
    });

    it.each(LISTS.slice(1))("stay when %s is set up too and its list doesn't arrive", async (name) => {
      LISTS.forEach((list) => vi.stubEnv(list, ""));
      vi.stubEnv(name, "somewhere");
      vi.stubEnv(name.endsWith("ROLES") ? "OIDC_USER_GROUPS" : "OIDC_USER_ROLES", USER_GROUP);
      expect(await knock(name.endsWith("ROLES") ? { groups: ["contractors"] } : { roles: ["contractor"] })).toBe(SsoErrorCodes.UNAUTHORIZED);
      expect(stillOpen()).toEqual(EVERYBODY);
    });

    it("end when all four lists are set up and arrive", async () => {
      LISTS.forEach((list) => vi.stubEnv(list, "somewhere"));
      expect(await knock({ groups: ["contractors"], roles: ["contractor"] })).toBe(SsoErrorCodes.UNAUTHORIZED);
      expect(stillOpen()).toEqual(["ben-laptop"]);
    });

    it("stay when the allowed groups are set to nothing but a comma", async () => {
      vi.stubEnv("OIDC_USER_GROUPS", " , ");
      vi.stubEnv("OIDC_ADMIN_GROUPS", ADMIN_GROUP);
      expect(await knock({ groups: ["contractors"] })).toBe(SsoErrorCodes.UNAUTHORIZED);
      expect(stillOpen()).toEqual(EVERYBODY);
    });

    it("end for both accounts with one link when the provider itself says no", async () => {
      seedUsers([kim(), kim({ username: "ben" })]);
      expect(await knock({ groups: ["contractors"] })).toBe(SsoErrorCodes.UNAUTHORIZED);
      expect(stillOpen()).toEqual([]);
    });

    it("follow the link and not the name", async () => {
      seedUsers([kim({ username: "ben" }), kim({ ssoSubject: "sub-other-kim" })]);
      await knock({ groups: ["contractors"] });
      expect(stillOpen()).toEqual(["kim-laptop", "kim-phone"]);
    });

    it.each<[SsoRefusals, Partial<User>[], Record<string, unknown>]>([
      [SsoRefusals.CONFLICT, [{}, { username: "ben" }], {}],
      [SsoRefusals.MISMATCH, [{ ssoSubject: "sub-other-kim" }], {}],
      [SsoRefusals.UNPROVEN, [{ passwordHash: "x", ssoIssuer: undefined, ssoSubject: undefined }], {}],
      [SsoRefusals.TAKEN, [{ ssoSubject: "sub-other-kim" }], { preferred_username: "KIM" }],
      [SsoRefusals.UNSHAREABLE, [{ ssoSubject: "sub-other-kim" }], { preferred_username: "kim,ben" }],
    ])("stay when it's Jotty that says no: %s", async (refusal, people, claims) => {
      LISTS.slice(2).forEach((list) => vi.stubEnv(list, ADMIN_GROUP));
      jar.clear();
      seedUsers(people.map(kim));
      expect(await knock({ groups: [USER_GROUP], roles: [], ...claims })).toBe(SSO_REFUSAL_CODES[refusal]);
      expect(stillOpen()).toEqual(EVERYBODY);
    });
  });

  describe("somebody SSO made an admin, turned away at the door", () => {
    const TWIN = { ssoSubject: "sub-kim", isAdmin: true, isSsoAdmin: true, passwordHash: "" };
    const kimWith = (lists: Record<string, unknown>) => {
      provider.claims = { sub: "sub-kim", preferred_username: "kim", ...lists };
    };
    const knock = async (lists: Record<string, unknown>) => {
      kimWith(lists);
      const { callback } = await signIn();
      expect(callback.status).toBe(307);
      expect(callback.headers.get("location")).toBe(`${APP}/auth/login?error=${SsoErrorCodes.UNAUTHORIZED}`);
      expect(callback.cookies.get("session")).toBeUndefined();
      return userNamed("kim");
    };

    beforeEach(async () => {
      vi.stubEnv("OIDC_ADMIN_GROUPS", ADMIN_GROUP);
      kimWith({ groups: [ADMIN_GROUP] });
      jar.set("session", expectSignedIn((await signIn()).callback, "kim")?.value || "");
      mockLogAudit.mockClear();
    });

    it.each([
      ["other groups", { groups: ["contractors"] }],
      ["no groups at all", { groups: [] }],
    ])("stops being one with %s", async (_why, lists) => {
      const kim = await knock(lists);
      expect(kim?.isAdmin).toBe(false);
      expect(kim).not.toHaveProperty("isSsoAdmin");
      expect(mockLogAudit).toHaveBeenCalledWith(
        expect.objectContaining({ action: "user_updated", username: "kim", metadata: expect.objectContaining({ changes: ["isAdmin"] }) }),
      );
      expect(mockLogAudit).toHaveBeenCalledWith(
        expect.objectContaining({ action: "login", success: false, metadata: expect.objectContaining({ reason: "user_not_in_allowed_groups" }) }),
      );
    });

    it("loses the rights in a session that was already open, and the session with them", async () => {
      expect(await isAdmin()).toBe(true);
      await knock({ groups: ["contractors"] });
      expect(await isAdmin()).toBe(false);
      expect(await getCurrentUser()).toBeNull();
    });

    it("stays one when the list doesn't arrive", async () => {
      expect(await knock({})).toMatchObject({ isAdmin: true, isSsoAdmin: true });
    });

    it("stays one when only one of two lists arrives", async () => {
      vi.stubEnv("OIDC_ADMIN_ROLES", "jotty-admin");
      expect(await knock({ groups: ["contractors"] })).toMatchObject({ isAdmin: true, isSsoAdmin: true });
    });

    it.each([
      ["the system owner", { isSuperAdmin: true, isSsoAdmin: true }],
      ["an admin made by hand or before the update", {}],
    ])("leaves %s alone", async (_who, extra) => {
      seedUsers([{ username: "kim", isAdmin: true, passwordHash: "", ssoIssuer: provider.issuer, ssoSubject: "sub-kim", ...extra }]);
      const before = readFileSync(dataPath(USERS_FILE), "utf-8");
      await knock({ groups: ["contractors"] });
      expect(readFileSync(dataPath(USERS_FILE), "utf-8")).toBe(before);
    });

    it("stops being one at the second try when the first can't be saved", async () => {
      fillDisk(USERS_FILE, 1);
      expect(await knock({ groups: ["contractors"] })).toMatchObject({ isAdmin: false });
    });

    it.each([
      [Infinity, true],
      [0, false],
    ])("tells the log when it can't be saved, and only then: %s refusals", async (refusals, isAdmin) => {
      fillDisk(USERS_FILE, refusals);
      expect(await knock({ groups: ["contractors"] })).toMatchObject({ isAdmin });
      const cries = mockLogAudit.mock.calls.filter(([entry]) => entry.action === "user_updated" && !entry.success);
      expect(cries).toHaveLength(isAdmin ? 1 : 0);
      expect(await getCurrentUser()).toBeNull();
    });

    it("names the linked account in the log, not a stranger's namesake", async () => {
      fillDisk(USERS_FILE, Infinity);
      const cried = () => mockLogAudit.mock.calls.flatMap(([entry]) => (entry.action === "user_updated" ? [entry.username] : []));
      seedUsers([
        { ...TWIN, username: "kimberly", ssoIssuer: provider.issuer },
        { ...TWIN, username: "kim", ssoIssuer: provider.issuer, ssoSubject: "sub-other-kim" },
      ]);
      await knock({ groups: ["contractors"] });
      expect(cried()).toEqual(["kimberly"]);
    });

    it("doesn't cry when there was nothing to take away", async () => {
      seedUsers([{ username: "kim", passwordHash: "", ssoIssuer: provider.issuer, ssoSubject: "sub-kim" }]);
      await knock({ groups: ["contractors"] });
      expect(mockLogAudit.mock.calls.filter(([entry]) => entry.action === "user_updated")).toEqual([]);
    });

    it("doesn't touch an admin when a stranger comes with their name", async () => {
      provider.claims = { sub: "sub-stranger", preferred_username: "kim", groups: ["contractors"] };
      await signIn();
      expect(userNamed("kim")).toMatchObject({ isAdmin: true, isSsoAdmin: true });
    });

    it("finds them under the name they have here", async () => {
      seedUsers([{ ...TWIN, username: "kimberly", ssoIssuer: provider.issuer }]);
      await knock({ groups: ["contractors"] });
      expect(userNamed("kimberly")).toMatchObject({ isAdmin: false });
    });

    it("covers two accounts with the same link too", async () => {
      seedUsers(["kim", "kim2"].map((username) => ({ ...TWIN, username, ssoIssuer: provider.issuer })));
      kimWith({ groups: [USER_GROUP] });
      const { callback } = await signIn();
      expect(callback.headers.get("location")).toBe(`${APP}/auth/login?error=${SSO_REFUSAL_CODES[SsoRefusals.CONFLICT]}`);
      expect(users().map((user) => user.isAdmin)).toEqual([false, false]);
    });
  });
});
