import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import os from "os";
import path from "path";

vi.unmock("fs/promises");

import fs from "fs/promises";
import { adminPeek } from "@/app/_server/actions/lib/admin-peek";

const admin = { isAdmin: true, isSuperAdmin: false };
const superAdmin = { isAdmin: true, isSuperAdmin: true };

let root: string;

const write = async (folder: string, content: string) => {
  await fs.mkdir(path.join(root, folder), { recursive: true });
  await fs.writeFile(path.join(root, folder, "settings.json"), content);
};

describe("Security: admin content access reads a policy it can trust", () => {
  beforeEach(async () => {
    root = await fs.mkdtemp(path.join(os.tmpdir(), "jotty-content-access-"));
    vi.spyOn(process, "cwd").mockReturnValue(root);
    vi.spyOn(console, "error").mockImplementation(() => {});
  });

  afterEach(async () => {
    vi.restoreAllMocks();
    await fs.rm(root, { recursive: true, force: true });
  });

  it("lets admins in on a fresh instance with no settings yet", async () => {
    expect(await adminPeek(admin)).toBe(true);
  });

  it("keeps admins out when content access is turned off", async () => {
    await write("data", JSON.stringify({ adminContentAccess: "no" }));
    expect(await adminPeek(admin)).toBe(false);
    expect(await adminPeek(superAdmin)).toBe(true);
  });

  it("follows the config settings when the data folder has none", async () => {
    await write("config", JSON.stringify({ adminContentAccess: "no" }));
    expect(await adminPeek(admin)).toBe(false);
  });

  it.each(["null", "[]", "{ not json"])("keeps admins out when the settings read as %s", async (content) => {
    await write("data", content);
    await write("config", JSON.stringify({ adminContentAccess: "yes" }));
    expect(await adminPeek(admin)).toBe(false);
  });
});
