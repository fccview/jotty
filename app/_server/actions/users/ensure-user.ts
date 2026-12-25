import { CHECKLISTS_FOLDER } from "@/app/_consts/checklists";
import { NOTES_FOLDER } from "@/app/_consts/notes";
import { USERS_FILE } from "@/app/_consts/files";
import { isDebugFlag } from "@/app/_utils/env-utils";
import { User } from "@/app/_types";
import fs from "fs/promises";
import path from "path";
import { randomUUID } from "crypto";
import { mutateUsers } from "./records";
import { readJsonFile } from "../file";
import { isSafeUsername } from "@/app/_utils/path-utils";
import { SsoRefusals } from "@/app/_consts/sso";
import { breaksSharedWith, isPublicUser, sameName } from "@/app/_utils/sharing-utils";
import { isOnHold, retryHold } from "./name-holds";

const debugProxy = isDebugFlag("proxy");

const _ssoLog = (message: string, detail: unknown) => {
  if (debugProxy) console.log(`SSO CALLBACK - ${message}`, detail);
};

export type SsoIdentity = { issuer: string; subject: string };

export type Admission = { username: string; refusal?: SsoRefusals; lostAdmin?: boolean };

const _fresh = (username: string, isAdmin: boolean, identity?: SsoIdentity): User => ({
  uuid: randomUUID(),
  username,
  passwordHash: "",
  isAdmin,
  createdAt: new Date().toISOString(),
  preferredDateFormat: "system",
  preferredTimeFormat: "system",
  ...(identity && { ssoIssuer: identity.issuer, ssoSubject: identity.subject }),
});

const _sameSoul = (user: User, identity?: SsoIdentity): boolean => {
  if (!identity) return true;

  if (user.ssoSubject && user.ssoIssuer === identity.issuer) {
    return user.ssoSubject === identity.subject;
  }

  user.ssoIssuer = identity.issuer;
  user.ssoSubject = identity.subject;
  return true;
};

const _needsProof = (user: User, identity?: SsoIdentity, provenAs?: string): boolean => {
  if (!identity || !user.passwordHash) return false;
  if (user.ssoSubject && user.ssoIssuer === identity.issuer) return false;
  return provenAs !== user.username;
};

const _boundTo = (users: User[], identity?: SsoIdentity): User[] =>
  identity
    ? users.filter((user) => user.ssoIssuer === identity.issuer && user.ssoSubject === identity.subject)
    : [];

const _crown = (user: User, isAdmin: boolean | undefined, identity?: SsoIdentity): boolean => {
  if (isAdmin && !user.isAdmin) {
    user.isAdmin = true;
    if (identity) user.isSsoAdmin = true;
    return true;
  }

  if (isAdmin !== false || !identity || !user.isSsoAdmin || user.isSuperAdmin) return false;

  user.isAdmin = false;
  delete user.isSsoAdmin;
  return true;
};

export const accountsBehind = async (identity: SsoIdentity): Promise<string[]> => {
  const users = await readJsonFile(USERS_FILE);
  return Array.isArray(users) ? _boundTo(users, identity).map((user) => user.username) : [];
};

export const handBackCrown = async (isAdmin: boolean | undefined, identity: SsoIdentity): Promise<string[] | null> => {
  if (isAdmin !== false) return [];

  let isNobody = false;
  const uncrowned = await mutateUsers((users) => {
    const names = _boundTo(users, identity)
      .filter((user) => _crown(user, isAdmin, identity))
      .map((user) => user.username);
    isNobody = !names.length;
    return isNobody ? null : names;
  });

  return isNobody ? [] : uncrowned;
};

const _greet = (
  users: User[],
  username: string,
  isAdmin: boolean | undefined,
  identity?: SsoIdentity,
  provenAs?: string,
  held?: boolean,
): Admission => {
  const bound = _boundTo(users, identity);

  if (bound.length > 1) {
    console.warn(
      `SSO CALLBACK - one identity is bound to ${bound.map((user) => user.username).join(", ")}, refusing to pick one`,
    );
    return { username, refusal: SsoRefusals.CONFLICT };
  }

  const isNewcomer = !bound.length && !users.some((user) => user.username === username);
  if (isNewcomer && (breaksSharedWith(username) || isPublicUser(username))) {
    console.warn(`SSO CALLBACK - refusing to create an account called ${JSON.stringify(username)}`);
    return { username, refusal: SsoRefusals.UNSHAREABLE };
  }

  if (isNewcomer && held) {
    console.warn(`SSO CALLBACK - ${username} is on hold until its old shares are cleaned up`);
    return { username, refusal: SsoRefusals.ON_HOLD };
  }

  const lookalike = isNewcomer && users.find((user) => sameName(user.username, username));
  if (lookalike) {
    console.warn(`SSO CALLBACK - refusing to create ${username} next to ${lookalike.username}`);
    return { username, refusal: SsoRefusals.TAKEN };
  }

  if (users.length === 0) {
    users.push({ ..._fresh(username, true, identity), isSuperAdmin: true });
    _ssoLog("Created first user as super admin:", username);
    return { username };
  }

  const existing = bound[0] ?? users.find((user) => user.username === username);

  if (!existing) {
    const newcomer = _fresh(username, false, identity);
    _crown(newcomer, isAdmin, identity);
    users.push(newcomer);
    _ssoLog("Created new user:", { username, isAdmin });
    return { username };
  }

  if (_needsProof(existing, identity, provenAs)) {
    console.warn(`SSO CALLBACK - ${username} has a password and isn't linked to this provider yet, asking for it first`);
    return { username, refusal: SsoRefusals.UNPROVEN };
  }

  if (!_sameSoul(existing, identity)) {
    _ssoLog("Refused a different SSO identity for:", username);
    return { username, refusal: SsoRefusals.MISMATCH };
  }

  existing.uuid ||= randomUUID();

  if (_crown(existing, isAdmin, identity)) {
    _ssoLog("Changed admin for existing user:", { username: existing.username, nowAdmin: existing.isAdmin });
    return { username: existing.username, lostAdmin: !existing.isAdmin };
  }

  _ssoLog("User already exists:", { username: existing.username, currentIsAdmin: existing.isAdmin, requestedAdmin: isAdmin });
  return { username: existing.username };
};

export const ensureUser = async (
  username: string,
  isAdmin: boolean | undefined,
  identity?: SsoIdentity,
  provenAs?: string,
): Promise<Admission> => {
  if (!isSafeUsername(username)) throw new Error(`Refusing to provision unsafe username ${username}`);

  await retryHold(username);

  let refusal: SsoRefusals | undefined;
  let lostAdmin: boolean | undefined;
  const admitted = await mutateUsers(async (users) => {
    const held = await isOnHold(username);
    const admission = _greet(users, username, isAdmin, identity, provenAs, held);
    ({ refusal, lostAdmin } = admission);
    return refusal ? null : admission.username;
  });

  if (refusal) return { username, refusal };
  if (!admitted) throw new Error(`Could not save the user record for ${username}`);
  if (!isSafeUsername(admitted)) throw new Error(`Refusing to open an unsafe home for ${admitted}`);

  await fs.mkdir(path.join(process.cwd(), "data", CHECKLISTS_FOLDER, admitted), { recursive: true });
  await fs.mkdir(path.join(process.cwd(), "data", NOTES_FOLDER, admitted), { recursive: true });

  return { username: admitted, ...(lostAdmin && { lostAdmin }) };
};
