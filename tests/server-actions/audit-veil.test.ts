import { describe, it, expect, beforeEach, vi } from "vitest";
import { mockFs, resetAllMocks } from "../setup";
import { Modes } from "@/app/_types/enums";
import type { AuditLogEntry, SanitisedUser } from "@/app/_types";

const { logAudit, getUsername } = vi.hoisted(() => ({ logAudit: vi.fn(), getUsername: vi.fn() }));

vi.mock("next-intl/server", async () => {
  const { createTranslator } = await vi.importActual<typeof import("next-intl")>("next-intl");
  const { default: messages } = await import("@/app/_translations/en.json");
  return { getTranslations: async (namespace: "errors") => createTranslator({ locale: "en", messages, namespace }) };
});
vi.mock("@/app/_server/actions/log", () => ({ logAudit, logContentEvent: vi.fn() }));
vi.mock("@/app/_server/actions/lib/admin-peek", () => ({ adminPeek: vi.fn().mockResolvedValue(false) }));
vi.mock("@/app/_server/actions/users", () => ({
  getUsername,
  getCurrentUser: vi.fn().mockResolvedValue({ username: "bob" }),
}));

import { veilTitles } from "@/app/_server/actions/lib/audit-trail";
import { serverDeleteDir, serverDeleteFile } from "@/app/_server/actions/file";
import { moveNode } from "@/app/_server/actions/category/move";

const PRIVATE = "Divorce papers";
const admin = { username: "root", isAdmin: true } as SanitisedUser;
const missing = () => Object.assign(new Error("ENOENT"), { code: "ENOENT" });

const seenByAdmin = async () => {
  const written = logAudit.mock.calls.map(([entry]) => ({ ...entry, username: "bob" }) as AuditLogEntry);
  return veilTitles(written, admin);
};

describe("what an admin without content access reads in the logs", () => {
  beforeEach(() => {
    resetAllMocks();
    logAudit.mockReset();
    getUsername.mockReset();
  });

  it.each(["detachedFrom", "inheritedFrom", "activeCategoryPath", "activeParentPath", "destParentPath"])("has no folder name under %s", async (key) => {
    logAudit({ action: "share_updated", success: true, metadata: { [key]: PRIVATE } });

    expect(JSON.stringify(await seenByAdmin())).not.toContain(PRIVATE);
  });

  it("has no path after a delete that failed", async () => {
    mockFs.unlink.mockRejectedValue(missing());
    mockFs.rm.mockRejectedValue(missing());

    await serverDeleteFile(`/data/notes/bob/${PRIVATE}/list.md`);
    await serverDeleteDir(`/data/notes/bob/${PRIVATE}`);
    const logs = await seenByAdmin();

    expect(logs.map((log) => log.errorMessage)).toEqual([
      "File delete failed (may not exist)",
      "Directory delete failed (may not exist)",
    ]);
    expect(JSON.stringify(logs)).not.toContain(PRIVATE);
  });

  it("has no path after a move that failed", async () => {
    getUsername.mockRejectedValue(
      Object.assign(new Error(`EACCES: permission denied, rename '/data/notes/bob/${PRIVATE}'`), { code: "EACCES" }),
    );
    const form = new FormData();
    form.set("mode", Modes.NOTES);
    form.set("activeType", "item");

    const result = await moveNode(form);
    const logs = await seenByAdmin();

    expect(result.error).toBe(`Failed to move node: EACCES: permission denied, rename '/data/notes/bob/${PRIVATE}'`);
    expect(logs[0].errorMessage).toBe("Failed to move node: EACCES");
    expect(JSON.stringify(logs)).not.toContain(PRIVATE);
  });

  it.each([
    `File delete failed (may not exist): data/notes/bob/${PRIVATE}/list.md`,
    `Directory delete failed (may not exist): data/notes/bob/${PRIVATE}`,
    `Failed to move node: EACCES: permission denied, rename '/app/data/notes/bob/${PRIVATE}' -> '/app/data/notes/bob/x'`,
    `Failed to move node: EPERM: operation not permitted, rename 'C:\\jotty\\${PRIVATE}'`,
  ])("has no path from a line an older version wrote, %s", async (errorMessage) => {
    logAudit({ action: "category_moved", success: false, errorMessage });
    const [log] = await seenByAdmin();

    expect(JSON.stringify(log)).not.toContain(PRIVATE);
    expect(log).toMatchObject({ action: "category_moved", success: false });
  });

  it("keeps the whole line of an older version for the person it belongs to", async () => {
    const mine = { username: "root", success: false, errorMessage: `File delete failed: data/notes/root/${PRIVATE}` } as AuditLogEntry;

    expect(await veilTitles([mine], admin)).toEqual([mine]);
  });

  it("still says why a login failed", async () => {
    logAudit({ action: "login", success: false, errorMessage: "Invalid password" });

    expect((await seenByAdmin())[0].errorMessage).toBe("Invalid password");
  });
});
