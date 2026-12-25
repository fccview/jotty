import { describe, it, expect, beforeEach, afterAll, vi } from "vitest";
import os from "os";
import path from "path";
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "fs";
import {
  mockUser,
  mockAuthenticateApiKey,
  mockGetCurrentUser,
  mockGetAppSettings,
  resetApiMocks,
  createMockRequest,
} from "../api/setup";
import { EXPORT_TEMP_DIR } from "@/app/_consts/files";
import { exportUrl } from "@/app/_server/actions/export/naming";
import { GET } from "@/app/api/exports/[filename]/route";

vi.unmock("fs/promises");

const SANDBOX = mkdtempSync(path.join(os.tmpdir(), "jotty-exports-"));
const EXPORT_DIR = path.resolve(SANDBOX, EXPORT_TEMP_DIR);
const cwdSpy = vi.spyOn(process, "cwd").mockReturnValue(SANDBOX);
const TOKEN = "0123456789abcdef0123456789abcdef";
const OWN = `${mockUser.username}_content_1700000000000_${TOKEN}.zip`;
const WHOLE = `whole_data_folder_1700000000000_${TOKEN}.zip`;
const USERS = `all_users_data_1700000000000_${TOKEN}.zip`;
const CONTENT = `all_checklists_notes_1700000000000_${TOKEN}.zip`;
const LOOKALIKE = `${mockUser.username}_content_content_1700000000000_${TOKEN}.zip`;
const GUESSABLE = `${mockUser.username}_content_1700000000000.zip`;
const ADMIN = { ...mockUser, username: "boss", isAdmin: true };

const plant = (name: string) => {
  mkdirSync(EXPORT_DIR, { recursive: true });
  writeFileSync(path.join(EXPORT_DIR, name), "zip");
};

const fetchExport = async (name: string, headers: Record<string, string> = {}) =>
  GET(createMockRequest("GET", `http://localhost:3000/api/exports/${name}`, undefined, headers), {
    params: Promise.resolve({ filename: name }),
  });

afterAll(() => {
  cwdSpy.mockRestore();
  rmSync(SANDBOX, { recursive: true, force: true });
});

describe("Security: export downloads", () => {
  beforeEach(() => {
    resetApiMocks();
    cwdSpy.mockReturnValue(SANDBOX);
    mockGetAppSettings.mockResolvedValue({ success: true, data: { adminContentAccess: "yes" } });
    [OWN, WHOLE, USERS, CONTENT, LOOKALIKE, GUESSABLE].forEach(plant);
  });

  it("refuses somebody with no session and no api key", async () => {
    const response = await fetchExport(WHOLE, { "x-api-key": "" });

    expect(response.status).toBe(401);
    expect(existsSync(path.join(EXPORT_DIR, WHOLE))).toBe(true);
  });

  it("refuses a regular user asking for an admin export", async () => {
    mockAuthenticateApiKey.mockResolvedValue(mockUser);

    const response = await fetchExport(WHOLE);

    expect(response.status).toBe(404);
    expect(existsSync(path.join(EXPORT_DIR, WHOLE))).toBe(true);
  });

  it("refuses a regular user asking for an export named like theirs", async () => {
    mockGetCurrentUser.mockResolvedValue(mockUser);

    const response = await fetchExport(LOOKALIKE);

    expect(response.status).toBe(404);
  });

  it("serves a user their own export by session or api key", async () => {
    mockGetCurrentUser.mockResolvedValue(mockUser);
    expect((await fetchExport(OWN)).status).toBe(200);

    plant(OWN);
    mockGetCurrentUser.mockResolvedValue(null);
    mockAuthenticateApiKey.mockResolvedValue(mockUser);
    expect((await fetchExport(OWN)).status).toBe(200);
  });

  it.each([
    ["encoded", USERS.replace("all", "%61ll")],
    ["dotted", `./${WHOLE}`],
    ["upper case", USERS.replace("all", "ALL")],
    ["lookalike", encodeURIComponent(USERS.replace("users", "u\u017Fers"))],
  ])("keeps credential exports in the browser when the name is %s", async (_style, name) => {
    mockAuthenticateApiKey.mockResolvedValue(ADMIN);
    plant(path.basename(decodeURIComponent(name)));

    expect((await fetchExport(name)).status).toBe(404);
    expect(existsSync(path.join(EXPORT_DIR, path.basename(decodeURIComponent(name))))).toBe(true);
    expect(existsSync(path.join(EXPORT_DIR, USERS))).toBe(true);
    expect(existsSync(path.join(EXPORT_DIR, WHOLE))).toBe(true);
  });

  it("serves an admin with content access any export", async () => {
    mockGetCurrentUser.mockResolvedValue(ADMIN);

    expect((await fetchExport(WHOLE)).status).toBe(200);
  });

  it("refuses an admin when admin content access is off", async () => {
    mockGetCurrentUser.mockResolvedValue(ADMIN);
    mockGetAppSettings.mockResolvedValue({ success: true, data: { adminContentAccess: "no" } });

    expect((await fetchExport(WHOLE)).status).toBe(404);
  });

  it("refuses an old-style export name without its token", async () => {
    mockGetCurrentUser.mockResolvedValue(mockUser);

    expect((await fetchExport(GUESSABLE)).status).toBe(404);
  });

  it.each([WHOLE, USERS])("refuses %s to an admin api key", async (name) => {
    mockGetCurrentUser.mockResolvedValue(null);
    mockAuthenticateApiKey.mockResolvedValue(ADMIN);

    expect((await fetchExport(name)).status).toBe(404);
    expect(existsSync(path.join(EXPORT_DIR, name))).toBe(true);
  });

  it("still serves an admin api key the content-only export", async () => {
    mockGetCurrentUser.mockResolvedValue(null);
    mockAuthenticateApiKey.mockResolvedValue(ADMIN);

    expect((await fetchExport(CONTENT)).status).toBe(200);
  });

  it.each([
    "\u5F20_content",
    "\u0141ukasz \"q\"_content",
    "say \"hi\"_content",
    "back\\slash_content",
    "50%_content",
    "%41da_content",
    "what?#1_content",
  ])("downloads an export named %s", async (stem) => {
    const name = `${stem}_1700000000000_${TOKEN}.zip`;
    mockGetCurrentUser.mockResolvedValue(ADMIN);
    mockAuthenticateApiKey.mockResolvedValue(ADMIN);
    plant(name);

    const link = new URL(exportUrl(path.join(EXPORT_DIR, name)), "http://localhost:3000");
    const response = await fetchExport(decodeURIComponent(path.posix.basename(link.pathname)));

    expect(response.status).toBe(200);
    expect(await response.text()).toBe("zip");
    expect(response.headers.get("content-disposition")).toMatch(/^attachment; filename="[^"\\]*"; /);
    expect(response.headers.get("content-disposition")).toContain(`filename*=UTF-8''${encodeURIComponent(name)}`);
    expect(existsSync(path.join(EXPORT_DIR, name))).toBe(false);
  });

  describe.each(["testuser", "two words", "Jos\u00E9", "50%", "say \"hi\"", "%41da", "\u5F20".repeat(25)])("an export of %s", (username) => {
    const name = `${username}_content_1700000000000_${TOKEN}.zip`;

    it.each([
      ["as the link gives it", name],
      ["encoded once more by a script", encodeURIComponent(name)],
    ])("downloads for its owner, %s", async (_way, sent) => {
      mockGetCurrentUser.mockResolvedValue(null);
      mockAuthenticateApiKey.mockResolvedValue({ ...mockUser, username });
      plant(name);

      const response = await fetchExport(sent);

      expect(response.status).toBe(200);
      expect(response.headers.get("content-disposition")).toContain(`filename*=UTF-8''${encodeURIComponent(name)}`);
      expect(existsSync(path.join(EXPORT_DIR, name))).toBe(false);
    });

    it.each([
      ["as it is", name],
      ["encoded", encodeURIComponent(name)],
      ["encoded twice", encodeURIComponent(encodeURIComponent(name))],
    ])("stays shut for somebody else, sent %s", async (_way, sent) => {
      mockGetCurrentUser.mockResolvedValue({ ...mockUser, username: "nosy" });
      plant(name);

      expect((await fetchExport(sent)).status).toBe(404);
      expect(existsSync(path.join(EXPORT_DIR, name))).toBe(true);
    });
  });

  it.each([
    "../outside.zip",
    "..%2Foutside.zip",
    "%2e%2e%2foutside.zip",
    "..%252Foutside.zip",
    "%252e%252e%252foutside.zip",
    `../${path.basename(EXPORT_DIR)}_old/outside.zip`,
    `..%2F${path.basename(EXPORT_DIR)}_old%2Foutside.zip`,
    encodeURIComponent(path.join(EXPORT_DIR, "..", "outside.zip")),
  ])("never leaves the exports folder for %s", async (sent) => {
    mockGetCurrentUser.mockResolvedValue(ADMIN);
    const outside = [path.join(EXPORT_DIR, "..", "outside.zip"), path.join(`${EXPORT_DIR}_old`, "outside.zip")];
    mkdirSync(`${EXPORT_DIR}_old`, { recursive: true });
    outside.forEach((file) => writeFileSync(file, "zip"));

    expect((await fetchExport(sent)).status).toBe(404);
    expect(outside.map((file) => existsSync(file))).toEqual([true, true]);
  });

  it.each(["a".repeat(5000), "%E0%A4%A", "100%", "nul%2500.zip", "."])("answers 404 for a name that fits no file", async (sent) => {
    mockGetCurrentUser.mockResolvedValue(ADMIN);

    expect((await fetchExport(sent)).status).toBe(404);
  });

  it("keeps an ordinary name plain in the header and the link", async () => {
    mockGetCurrentUser.mockResolvedValue(mockUser);

    const response = await fetchExport(OWN);

    expect(response.headers.get("content-disposition")).toBe(
      `attachment; filename="${OWN}"; filename*=UTF-8''${OWN}`,
    );
    expect(exportUrl(path.join(EXPORT_DIR, OWN))).toBe(`/api/exports/${OWN}`);
  });

  it("keeps the file when the answer can't be built", async () => {
    mockGetCurrentUser.mockResolvedValue(mockUser);
    vi.stubGlobal("Blob", class {
      constructor() {
        throw new Error("no room");
      }
    });

    const response = await fetchExport(OWN);
    vi.unstubAllGlobals();

    expect(response.status).toBe(404);
    expect(existsSync(path.join(EXPORT_DIR, OWN))).toBe(true);
  });
});
