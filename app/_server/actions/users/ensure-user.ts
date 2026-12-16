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

export type SsoIdentity = {
  issuer: string;
  subject: string;
  // Only an exact preferred_username match may claim a legacy account
  // that has no SSO binding yet. Email-derived usernames may create a
  // fresh account above, but must not silently take over an existing
  // unbound one.
  allowFirstBind?: boolean;
};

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

  if (!identity.issuer || !identity.subject) return false;

  const hasBinding = Boolean(user.ssoIssuer || user.ssoSubject);

  if (hasBinding) {
    if (!user.ssoIssuer || !user.ssoSubject) {
      // Partial binding (one field only): fail closed unless this is an
      // exact preferred_username match completing it.
      if (!identity.allowFirstBind) return false;
      user.ssoIssuer = identity.issuer;
      user.ssoSubject = identity.subject;
      return true;
    }

    if (user.ssoIssuer === identity.issuer) {
      // Same provider: the subject must match exactly. A different
      // account at the same IdP must never take over this user by
      // claiming the username.
      return user.ssoSubject === identity.subject;
    }

    // Issuer changed: the operator reconfigured the sole trusted
    // provider, so every binding is stale by construction. Rebind
    // only on an exact preferred_username match - the new provider's
    // user must actually be this person, not just a colliding sub.
    if (!identity.allowFirstBind) return false;

    user.ssoIssuer = identity.issuer;
    user.ssoSubject = identity.subject;
    return true;
  }

  if (!identity.allowFirstBind) return false;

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
  if (
    identity?.issuer &&
    identity.subject &&
    users.some(
      (other) =>
        other.username !== username &&
        other.ssoIssuer === identity.issuer &&
        other.ssoSubject === identity.subject,
    )
  ) {
    _ssoLog("Refused an SSO identity already bound to another user:", username);
    return false;
  }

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
