import { describe, it, expect, beforeEach, vi } from "vitest";
import { mockFs, resetAllMocks, createFormData } from "../setup";

const mockGetCurrentUser = vi.fn();
const mockServerReadFile = vi.fn();
const mockServerWriteFile = vi.fn();
const mockReadJsonFile = vi.fn();
const mockPatchUserFields = vi.fn();
const mockReadPrivateKey = vi.fn();
const mockServerDeleteFile = vi.fn();
const mockSaveUsers = vi.fn();

vi.mock("next-intl/server", () => ({
  getTranslations: async () => (key: string) => key,
}));

vi.mock("@/app/_server/actions/users", () => ({
  getCurrentUser: (...args: unknown[]) => mockGetCurrentUser(...args),
}));

vi.mock("@/app/_server/actions/users/records", () => ({
  patchUserFields: (...args: unknown[]) => mockPatchUserFields(...args),
  mutateUsers: async (mutator: (users: object[]) => unknown) => {
    const users = structuredClone(await mockReadJsonFile());
    const outcome = await mutator(users);
    if (outcome !== null) mockSaveUsers(users);
    return outcome;
  },
}));

vi.mock("@/app/_server/actions/file", () => ({
  ensureDir: vi.fn().mockResolvedValue(undefined),
  serverWriteFile: (...args: unknown[]) => mockServerWriteFile(...args),
  serverReadFile: (...args: unknown[]) => mockServerReadFile(...args),
  serverDeleteFile: (...args: unknown[]) => mockServerDeleteFile(...args),
  readJsonFile: (...args: unknown[]) => mockReadJsonFile(...args),
}));

vi.mock("@/app/_server/actions/log", () => ({
  logAudit: vi.fn().mockResolvedValue(undefined),
}));

vi.mock("openpgp", () => ({
  readKey: vi.fn().mockResolvedValue({ getFingerprint: () => "FINGERPRINT" }),
  readPrivateKey: (...args: unknown[]) => mockReadPrivateKey(...args),
}));

import {
  clearCustomKeyPath,
  deleteKeys,
  exportKeys,
  getStoredKeys,
  importKeys,
  setCustomKeyPath,
} from "@/app/_server/actions/pgp";

const ALICE_KEYS = "/home/alice/my-encryption-keys";
const alice = { username: "alice", isAdmin: false, encryptionSettings: { customKeyPath: ALICE_KEYS } };
const bob = { username: "bob", isAdmin: false };
const root = { username: "root", isAdmin: true };

const readPaths = (): string[] => mockServerReadFile.mock.calls.map(([filePath]) => String(filePath));

describe("Security: PGP keys stay with the user they belong to", () => {
  beforeEach(() => {
    resetAllMocks();
    mockServerReadFile.mockResolvedValue("-----BEGIN PGP PRIVATE KEY BLOCK-----");
    mockServerWriteFile.mockResolvedValue(undefined);
    mockReadJsonFile.mockResolvedValue([alice, bob, root]);
    mockPatchUserFields.mockImplementation(async (username: string, fields: object | ((current: object) => object)) => {
      const current = { username, encryptionSettings: { method: "xchacha", autoDecrypt: false, customKeyPath: ALICE_KEYS } };
      return { ...current, ...(typeof fields === "function" ? fields(current) : fields) };
    });
    mockReadPrivateKey.mockResolvedValue({});
    mockFs.access.mockResolvedValue(undefined);
  });

  it.each(["../alice/private", "../../users/users.json\0", "private/../../alice/private", ""])(
    "refuses the unknown key type %j",
    async (keyType) => {
      mockGetCurrentUser.mockResolvedValue(bob);

      const result = await exportKeys(keyType as "private");

      expect(result.success).toBe(false);
      expect(mockServerReadFile).not.toHaveBeenCalled();
    },
  );

  it("exports only from your own key folder", async () => {
    mockGetCurrentUser.mockResolvedValue(bob);

    expect((await exportKeys("private")).success).toBe(true);
    expect(readPaths()).toEqual([expect.stringMatching(/data\/encryption\/bob\/private\.asc$/)]);
  });

  it("keeps the custom key path to admins", async () => {
    mockGetCurrentUser.mockResolvedValue(bob);

    const result = await setCustomKeyPath(ALICE_KEYS);

    expect(result.error).toBe("customKeyPathAdminOnly");
    expect(mockFs.access).not.toHaveBeenCalled();
    expect(mockSaveUsers).not.toHaveBeenCalled();
  });

  it("keeps each custom key folder to one user", async () => {
    mockGetCurrentUser.mockResolvedValue(root);

    const result = await setCustomKeyPath(`${ALICE_KEYS}/`);

    expect(result.error).toBe("customKeyPathClaimed");
    expect(mockSaveUsers).not.toHaveBeenCalled();
  });

  it("lets an admin use a folder nobody else has", async () => {
    mockGetCurrentUser.mockResolvedValue(root);

    expect((await setCustomKeyPath("/srv/root-keys")).success).toBe(true);
    const [saved] = mockSaveUsers.mock.calls[0];
    expect(saved.find((record: { username: string }) => record.username === "root").encryptionSettings.customKeyPath).toBe(
      "/srv/root-keys",
    );
  });

  describe("when two users share one folder", () => {
    const mallory = { username: "mallory", isAdmin: false, encryptionSettings: { customKeyPath: ALICE_KEYS } };

    beforeEach(() => {
      mockReadJsonFile.mockResolvedValue([alice, mallory]);
      mockGetCurrentUser.mockResolvedValue(mallory);
    });

    it("reads no keys", async () => {
      expect((await exportKeys("private")).error).toBe("customKeyPathShared");
      expect((await getStoredKeys()).error).toBe("customKeyPathShared");
      expect(mockServerReadFile).not.toHaveBeenCalled();
    });

    it("writes no keys", async () => {
      const result = await importKeys(
        createFormData({ publicKey: "-----BEGIN PGP PUBLIC KEY BLOCK-----", privateKey: "-----BEGIN PGP PRIVATE KEY BLOCK-----" }),
      );

      expect(result.error).toBe("customKeyPathShared");
      expect(mockServerWriteFile).not.toHaveBeenCalled();
    });

    it("deletes no keys", async () => {
      expect((await deleteKeys()).error).toBe("customKeyPathShared");
      expect(mockServerDeleteFile).not.toHaveBeenCalled();
    });

    it("lets either user go back to their default folder", async () => {
      mockServerReadFile.mockResolvedValue("");

      const result = await clearCustomKeyPath();

      expect(result.success).toBe(true);
      expect(result.data?.user.encryptionSettings?.customKeyPath).toBeUndefined();
      expect(result.data?.user.encryptionSettings?.hasKeys).toBe(false);
      expect(result.data?.user.encryptionSettings?.method).toBe("xchacha");
      expect(result.data?.user.encryptionSettings?.autoDecrypt).toBe(false);
      expect(readPaths()).toEqual([expect.stringMatching(/data\/encryption\/mallory\/public\.asc$/)]);
    });
  });

  it("still uses a custom folder that belongs to one user", async () => {
    mockGetCurrentUser.mockResolvedValue(alice);

    await exportKeys("private");

    expect(readPaths()).toEqual([`${ALICE_KEYS}/private.asc`]);
  });

  it("follows the folder you have by the time the keys are saved", async () => {
    mockGetCurrentUser.mockResolvedValue(alice);
    mockReadJsonFile.mockResolvedValue([{ username: "alice", isAdmin: false }, { ...root, encryptionSettings: { customKeyPath: ALICE_KEYS } }]);
    const keys = createFormData({ publicKey: "-----BEGIN PGP PUBLIC KEY BLOCK-----", privateKey: "-----BEGIN PGP PRIVATE KEY BLOCK-----" });

    expect((await importKeys(keys)).success).toBe(true);
    expect((await deleteKeys()).success).toBe(true);

    const touched = [...mockServerWriteFile.mock.calls, ...mockServerDeleteFile.mock.calls].map(([filePath]) => String(filePath));
    expect(touched).toHaveLength(4);
    touched.forEach((filePath) => expect(filePath).toMatch(/data\/encryption\/alice\/(public|private)\.asc$/));
    const [imported] = mockSaveUsers.mock.calls[0];
    expect(imported[0].encryptionSettings.hasKeys).toBe(true);
    expect(imported[0].encryptionSettings.customKeyPath).toBeUndefined();
  });

  it("does not report success when the user record can't be saved", async () => {
    mockGetCurrentUser.mockResolvedValue(alice);
    mockReadJsonFile.mockResolvedValue([bob]);

    expect((await deleteKeys()).success).toBe(false);
    expect(mockServerDeleteFile).not.toHaveBeenCalled();
  });

  it("validates the private key on import", async () => {
    mockGetCurrentUser.mockResolvedValue(bob);
    mockReadPrivateKey.mockRejectedValue(new Error("Misformed armored text"));

    const result = await importKeys(
      createFormData({ publicKey: "-----BEGIN PGP PUBLIC KEY BLOCK-----", privateKey: "#!/bin/sh" }),
    );

    expect(result.success).toBe(false);
    expect(mockServerWriteFile).not.toHaveBeenCalled();
  });
});
