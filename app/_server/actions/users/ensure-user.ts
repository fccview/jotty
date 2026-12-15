import { CHECKLISTS_FOLDER } from "@/app/_consts/checklists";
import { NOTES_FOLDER } from "@/app/_consts/notes";
import { isDebugFlag } from "@/app/_utils/env-utils";
import { User } from "@/app/_types";
import fs from "fs/promises";
import path from "path";
import { randomUUID } from "crypto";
import { mutateUsers } from "./records";
import { isSafeUsername } from "@/app/_utils/path-utils";

const debugProxy = isDebugFlag("proxy");

const _ssoLog = (message: string, detail: unknown) => {
  if (debugProxy) console.log(`SSO CALLBACK - ${message}`, detail);
};

export type SsoIdentity = { issuer: string; subject: string };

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

const _greet = (
  users: User[],
  username: string,
  isAdmin: boolean,
  identity?: SsoIdentity,
): boolean => {
  if (users.length === 0) {
    users.push({ ..._fresh(username, true, identity), isSuperAdmin: true });
    _ssoLog("Created first user as super admin:", username);
    return true;
  }

  const existing = users.find((user) => user.username === username);

  if (!existing) {
    users.push(_fresh(username, isAdmin, identity));
    _ssoLog("Created new user:", { username, isAdmin });
    return true;
  }

  if (!_sameSoul(existing, identity)) {
    _ssoLog("Refused a different SSO identity for:", username);
    return false;
  }

  existing.uuid ||= randomUUID();

  if (isAdmin && !existing.isAdmin) {
    existing.isAdmin = true;
    _ssoLog("Updated existing user to admin:", { username, wasAdmin: false, nowAdmin: true });
    return true;
  }

  _ssoLog("User already exists:", { username, currentIsAdmin: existing.isAdmin, requestedAdmin: isAdmin });
  return true;
};

export const ensureUser = async (
  username: string,
  isAdmin: boolean,
  identity?: SsoIdentity,
): Promise<boolean> => {
  if (!isSafeUsername(username)) throw new Error(`Refusing to provision unsafe username ${username}`);

  let stranger = false;
  const saved = await mutateUsers((users) => {
    stranger = !_greet(users, username, isAdmin, identity);
    return stranger ? null : true;
  });

  if (stranger) return false;
  if (!saved) throw new Error(`Could not save the user record for ${username}`);

  await fs.mkdir(path.join(process.cwd(), "data", CHECKLISTS_FOLDER, username), { recursive: true });
  await fs.mkdir(path.join(process.cwd(), "data", NOTES_FOLDER, username), { recursive: true });

  return true;
};
