import { CHECKLISTS_FOLDER } from "@/app/_consts/checklists";
import { NOTES_FOLDER } from "@/app/_consts/notes";
import { isDebugFlag } from "@/app/_utils/env-utils";
import { User } from "@/app/_types";
import fs from "fs/promises";
import path from "path";
import { randomUUID } from "crypto";
import { mutateUsers } from "./records";
import { isSafeUsername } from "@/app/_utils/path-utils";
import { SsoRefusals } from "@/app/_consts/sso";
import { breaksSharedWith, isPublicUser } from "@/app/_utils/sharing-utils";

const debugProxy = isDebugFlag("proxy");

const _ssoLog = (message: string, detail: unknown) => {
  if (debugProxy) console.log(`SSO CALLBACK - ${message}`, detail);
};

export type SsoIdentity = { issuer: string; subject: string };

export type Admission = { username: string; refusal?: SsoRefusals };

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

const _greet = (
  users: User[],
  username: string,
  isAdmin: boolean,
  identity?: SsoIdentity,
  provenAs?: string,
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

  const lookalike = isNewcomer && users.find((user) => user.username.toLowerCase() === username.toLowerCase());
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
    users.push(_fresh(username, isAdmin, identity));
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

  if (isAdmin && !existing.isAdmin) {
    existing.isAdmin = true;
    _ssoLog("Updated existing user to admin:", { username: existing.username, wasAdmin: false, nowAdmin: true });
    return { username: existing.username };
  }

  _ssoLog("User already exists:", { username: existing.username, currentIsAdmin: existing.isAdmin, requestedAdmin: isAdmin });
  return { username: existing.username };
};

export const ensureUser = async (
  username: string,
  isAdmin: boolean,
  identity?: SsoIdentity,
  provenAs?: string,
): Promise<Admission> => {
  if (!isSafeUsername(username)) throw new Error(`Refusing to provision unsafe username ${username}`);

  let refusal: SsoRefusals | undefined;
  const admitted = await mutateUsers((users) => {
    const admission = _greet(users, username, isAdmin, identity, provenAs);
    refusal = admission.refusal;
    return refusal ? null : admission.username;
  });

  if (refusal) return { username, refusal };
  if (!admitted) throw new Error(`Could not save the user record for ${username}`);
  if (!isSafeUsername(admitted)) throw new Error(`Refusing to open an unsafe home for ${admitted}`);

  await fs.mkdir(path.join(process.cwd(), "data", CHECKLISTS_FOLDER, admitted), { recursive: true });
  await fs.mkdir(path.join(process.cwd(), "data", NOTES_FOLDER, admitted), { recursive: true });

  return { username: admitted };
};
