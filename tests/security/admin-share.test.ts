import { describe, it, expect, vi, beforeEach } from "vitest";

const settings = vi.hoisted(() => ({ adminContentAccess: "yes" }));

vi.mock("@/app/_server/actions/config/content-access", () => ({
  contentAccessPolicy: async () => settings.adminContentAccess,
}));

vi.mock("@/app/_server/actions/log", () => ({
  logAudit: vi.fn().mockResolvedValue(undefined),
}));

import { gandalf, NOT_OWNER } from "@/app/_server/actions/share/grants";

const admin = { username: "admin", isAdmin: true, isSuperAdmin: false };
const boss = { username: "boss", isAdmin: true, isSuperAdmin: true };

describe("Security: admins share other people's items only when they may see them", () => {
  beforeEach(() => {
    settings.adminContentAccess = "yes";
  });

  it("lets the owner share", async () => {
    expect(await gandalf("alice", { username: "alice", isAdmin: false })).toBeNull();
  });

  it("refuses a stranger", async () => {
    expect(await gandalf("alice", { username: "mallory", isAdmin: false })).toBe(NOT_OWNER);
  });

  it("lets an admin share when admins may see content", async () => {
    expect(await gandalf("alice", admin)).toBeNull();
  });

  it("refuses an admin when admin content access is off", async () => {
    settings.adminContentAccess = "no";

    expect(await gandalf("boss", admin)).toBe(NOT_OWNER);
    expect(await gandalf("alice", admin)).toBe(NOT_OWNER);
  });

  it("still lets the super admin share when admin content access is off", async () => {
    settings.adminContentAccess = "no";

    expect(await gandalf("alice", boss)).toBeNull();
  });
});
