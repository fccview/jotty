import { describe, it, expect, beforeEach, vi } from "vitest";
import { mockFs, resetAllMocks, createFormData } from "../setup";

const mockIsAdmin = vi.fn();
const mockGetCurrentUser = vi.fn();
const mockLogAudit = vi.fn();

vi.mock("@/app/_server/actions/users", () => ({
  isAdmin: (...args: any[]) => mockIsAdmin(...args),
  getCurrentUser: (...args: any[]) => mockGetCurrentUser(...args),
}));

vi.mock("@/app/_server/actions/log", () => ({
  logAudit: (...args: any[]) => mockLogAudit(...args),
}));

vi.mock("next-intl/server", () => ({
  getTranslations: async () => (key: string, values?: Record<string, string>) =>
    values?.field ? `${key}:${values.field}` : key,
}));

vi.mock("@/app/_server/actions/checklist/queries", () => ({
  getListById: vi.fn().mockResolvedValue(null),
}));

vi.mock("@/app/_server/actions/note/queries", () => ({
  getNoteById: vi.fn().mockResolvedValue(null),
}));

import {
  getSettings,
  getAppSettings,
  getSignInSight,
  updateAppSettings,
  saveCustomCSS,
  loadCustomCSS,
  readPackageVersion,
  uploadAppIcon,
} from "@/app/_server/actions/config";
import { SIGN_IN_LIMIT_DEFAULTS } from "@/app/_consts/sign-in-limit";

describe("Config Actions", () => {
  beforeEach(() => {
    resetAllMocks();
    mockIsAdmin.mockResolvedValue(false);
    mockGetCurrentUser.mockResolvedValue(null);
    mockLogAudit.mockResolvedValue(undefined);
    mockFs.readFile.mockReset();
    mockFs.writeFile.mockReset();
    mockFs.access.mockReset();
    mockFs.mkdir.mockReset();
  });

  describe("getSettings", () => {
    it("should return default settings when no config files exist", async () => {
      mockFs.readFile.mockRejectedValue(new Error("ENOENT"));

      const result = await getSettings();

      expect(result).toMatchObject({
        appName: "jotty·page",
        editor: expect.objectContaining({
          enableSlashCommands: true,
          enableBubbleMenu: true,
        }),
      });
    });

    it("should merge editor settings with defaults", async () => {
      mockFs.readFile.mockResolvedValue(
        JSON.stringify({
          appName: "Custom App",
          editor: {
            enableSlashCommands: false,
          },
        }),
      );

      const result = await getSettings();

      expect(result.appName).toBe("Custom App");
      expect(result.editor.enableSlashCommands).toBe(false);
      expect(result.editor.enableBubbleMenu).toBe(true);
    });
  });

  describe("getAppSettings", () => {
    it("should return error when not admin", async () => {
      mockIsAdmin.mockResolvedValue(false);

      const result = await getAppSettings();

      expect(result.success).toBe(false);
      expect(result.error).toBe("Unauthorized");
    });

    it("should return settings when admin", async () => {
      mockIsAdmin.mockResolvedValue(true);
      mockFs.readFile.mockResolvedValue(
        JSON.stringify({
          appName: "Test App",
          appDescription: "Test Description",
        }),
      );

      const result = await getAppSettings();

      expect(result.success).toBe(true);
      expect(result.data).toBeDefined();
    });

    it("should return default settings when files not found", async () => {
      mockIsAdmin.mockResolvedValue(true);
      mockFs.readFile.mockRejectedValue(new Error("ENOENT"));

      const result = await getAppSettings();

      expect(result.success).toBe(true);
      expect(result.data).toMatchObject({
        appName: "",
        adminContentAccess: "yes",
      });
    });
  });

  describe("updateAppSettings", () => {
    it("should return error when not admin", async () => {
      mockGetCurrentUser.mockResolvedValue({
        username: "user",
        isAdmin: false,
      });

      const formData = createFormData({
        appName: "New App Name",
      });

      const result = await updateAppSettings(formData);

      expect(result.success).toBe(false);
      expect(result.error).toBe("Unauthorized: Admin access required");
      expect(mockLogAudit).toHaveBeenCalledWith(
        expect.objectContaining({
          level: "WARNING",
          success: false,
        }),
      );
    });

    it("should return error when not super admin", async () => {
      mockGetCurrentUser.mockResolvedValue({
        username: "admin",
        isAdmin: true,
        isSuperAdmin: false,
      });

      const formData = createFormData({
        appName: "New App Name",
      });

      const result = await updateAppSettings(formData);

      expect(result.success).toBe(false);
      expect(result.error).toContain("Only the system owner");
    });

    it("should update settings when super admin", async () => {
      mockGetCurrentUser.mockResolvedValue({
        username: "superadmin",
        isAdmin: true,
        isSuperAdmin: true,
      });
      mockFs.access.mockResolvedValue(undefined);
      mockFs.writeFile.mockResolvedValue(undefined);

      const formData = createFormData({
        appName: "Updated App",
        appDescription: "Updated Description",
        notifyNewUpdates: "no",
        parseContent: "yes",
        maximumFileSize: "10485760",
        adminContentAccess: "yes",
      });

      const result = await updateAppSettings(formData);

      expect(result.success).toBe(true);
      expect(mockFs.writeFile).toHaveBeenCalled();
      expect(mockLogAudit).toHaveBeenCalledWith(
        expect.objectContaining({
          level: "INFO",
          action: "app_settings_updated",
          success: true,
        }),
      );
    });

    describe("the sign in limit", () => {
      const stored = { enabled: "no", attempts: 7, windowMinutes: 3, waitMinutes: 2, addressHeader: "cf-connecting-ip" };
      const save = (signInLimit?: unknown) =>
        updateAppSettings(
          createFormData({ appName: "Jotty", ...(signInLimit !== undefined && { signInLimit: JSON.stringify(signInLimit) }) }),
        );
      const written = () => JSON.parse(mockFs.writeFile.mock.calls.at(-1)?.[1] as string).signInLimit;

      beforeEach(() => {
        mockIsAdmin.mockResolvedValue(true);
        mockGetCurrentUser.mockResolvedValue({ username: "superadmin", isAdmin: true, isSuperAdmin: true });
        mockFs.readFile.mockResolvedValue(JSON.stringify({ appName: "Jotty", signInLimit: stored }));
        mockFs.access.mockResolvedValue(undefined);
        mockFs.writeFile.mockResolvedValue(undefined);
      });

      it("is saved, and stays when something else is saved", async () => {
        const next = { ...stored, enabled: "yes", attempts: 250 };
        expect((await save(next)).success).toBe(true);
        expect(written()).toEqual(next);

        expect((await save()).success).toBe(true);
        expect(written()).toEqual(stored);
      });

      it.each([
        { attempts: 0 },
        { attempts: 1.5 },
        { attempts: 100_001 },
        { windowMinutes: 1441 },
        { waitMinutes: "15" },
        { enabled: "maybe" },
        { addressHeader: "not a header" },
      ])("refuses %o and writes nothing", async (wrong) => {
        expect(await save({ ...stored, ...wrong })).toEqual({ success: false, error: "invalidSignInLimit" });
        expect(mockFs.writeFile).not.toHaveBeenCalled();
      });

      it("shows itself to admins only", async () => {
        expect(await getSettings()).not.toHaveProperty("signInLimit");
        expect((await getAppSettings()).data?.signInLimit).toEqual(stored);

        mockIsAdmin.mockResolvedValue(false);
        expect(await getSignInSight()).toEqual({ success: false, error: "Unauthorized" });
      });

      it("gives an instance that never saw it the defaults", async () => {
        mockFs.readFile.mockResolvedValue(JSON.stringify({ appName: "Jotty" }));
        expect((await getAppSettings()).data?.signInLimit).toEqual(SIGN_IN_LIMIT_DEFAULTS);
      });
    });

    it("should keep stored editor settings when the editor field is unparseable", async () => {
      mockGetCurrentUser.mockResolvedValue({
        username: "superadmin",
        isAdmin: true,
        isSuperAdmin: true,
      });
      mockFs.readFile.mockResolvedValue(
        JSON.stringify({
          appName: "Jotty",
          editor: { historyEnabled: true, enableSlashCommands: false },
        }),
      );
      mockFs.access.mockResolvedValue(undefined);
      mockFs.writeFile.mockResolvedValue(undefined);

      const formData = createFormData({
        appName: "Jotty",
        editor: "[object Object]",
      });

      const result = await updateAppSettings(formData);

      expect(result.success).toBe(true);
      const written = JSON.parse(mockFs.writeFile.mock.calls[0][1] as string);
      expect(written.editor.historyEnabled).toBe(true);
      expect(written.editor.enableSlashCommands).toBe(false);
    });

    describe("editor payload shape", () => {
      beforeEach(() => {
        mockGetCurrentUser.mockResolvedValue({
          username: "superadmin",
          isAdmin: true,
          isSuperAdmin: true,
        });
        mockFs.readFile.mockResolvedValue(
          JSON.stringify({
            appName: "Jotty",
            editor: { historyEnabled: true, enableSlashCommands: false },
          }),
        );
        mockFs.access.mockResolvedValue(undefined);
        mockFs.writeFile.mockResolvedValue(undefined);
      });

      const save = (editor?: string) =>
        updateAppSettings(
          createFormData(
            editor === undefined ? { appName: "Jotty" } : { appName: "Jotty", editor },
          ),
        );

      const written = () =>
        JSON.parse(mockFs.writeFile.mock.calls[0][1] as string);

      it("should refuse a null editor flag and name the field", async () => {
        const result = await save(JSON.stringify({ enableSlashCommands: null }));

        expect(result.success).toBe(false);
        expect(result.error).toBe("invalidEditorSetting:enableSlashCommands");
        expect(mockFs.writeFile).not.toHaveBeenCalled();
      });

      it("should refuse a drawio url that is not a string", async () => {
        const result = await save(JSON.stringify({ drawioUrl: 42 }));

        expect(result.error).toBe("invalidEditorSetting:drawioUrl");
        expect(mockFs.writeFile).not.toHaveBeenCalled();
      });

      it("should refuse an editor payload that is not an object", async () => {
        const result = await save(JSON.stringify([true]));

        expect(result.error).toBe("invalidEditorSettings");
        expect(mockFs.writeFile).not.toHaveBeenCalled();
      });

      it("should merge valid fields and drop unknown ones", async () => {
        const result = await save(
          JSON.stringify({ enableBubbleMenu: false, sneaky: "yes" }),
        );

        expect(result.success).toBe(true);
        expect(written().editor).toMatchObject({
          enableBubbleMenu: false,
          historyEnabled: true,
          enableSlashCommands: false,
        });
        expect(written().editor.sneaky).toBeUndefined();
      });

      it("should keep the stored parent cascade when a save leaves it out", async () => {
        mockFs.readFile.mockResolvedValue(
          JSON.stringify({ appName: "Jotty", cascadeParents: "no" }),
        );

        const result = await save();

        expect(result.success).toBe(true);
        expect(written().cascadeParents).toBe("no");
      });

      it("should take the parent cascade the save sends", async () => {
        mockFs.readFile.mockResolvedValue(
          JSON.stringify({ appName: "Jotty", cascadeParents: "no" }),
        );

        await updateAppSettings(createFormData({ appName: "Jotty", cascadeParents: "yes" }));

        expect(written().cascadeParents).toBe("yes");
      });

      it("should keep stored editor settings when no editor payload is sent", async () => {
        const result = await save();

        expect(result.success).toBe(true);
        expect(written().editor.historyEnabled).toBe(true);
        expect(written().editor.enableSlashCommands).toBe(false);
      });
    });
  });

  describe("saveCustomCSS", () => {
    it("should return error when not admin", async () => {
      mockIsAdmin.mockResolvedValue(false);

      const result = await saveCustomCSS(".custom { color: red; }");

      expect(result.success).toBe(false);
      expect(result.error).toBe("Unauthorized");
      expect(mockLogAudit).toHaveBeenCalledWith(
        expect.objectContaining({
          level: "WARNING",
          success: false,
        }),
      );
    });

    it("should save CSS when admin", async () => {
      mockIsAdmin.mockResolvedValue(true);
      mockFs.access.mockResolvedValue(undefined);
      mockFs.writeFile.mockResolvedValue(undefined);

      const result = await saveCustomCSS(".custom { color: blue; }");

      expect(result.success).toBe(true);
      expect(mockFs.writeFile).toHaveBeenCalled();
      expect(mockLogAudit).toHaveBeenCalledWith(
        expect.objectContaining({
          level: "INFO",
          action: "custom_css_saved",
          success: true,
        }),
      );
    });
  });

  describe("loadCustomCSS", () => {
    it("should return empty string when file not found", async () => {
      mockFs.readFile.mockRejectedValue(new Error("ENOENT"));

      const result = await loadCustomCSS();

      expect(result.success).toBe(true);
      expect(result.data).toBe("");
    });

    it("should return CSS content when file exists", async () => {
      mockFs.readFile.mockResolvedValue(".custom { color: green; }");

      const result = await loadCustomCSS();

      expect(result.success).toBe(true);
      expect(result.data).toBe(".custom { color: green; }");
    });
  });

  describe("uploadAppIcon", () => {
    it("refuses an icon type it doesn't know, in words that can be translated", async () => {
      mockGetCurrentUser.mockResolvedValue({ username: "admin", isAdmin: true, isSuperAdmin: true });
      const form = createFormData({ iconType: "../16x16Icon" });
      form.set("file", new File(["x"], "icon.png", { type: "image/png" }));

      expect(await uploadAppIcon(form)).toEqual({ success: false, error: "unknownIconType" });
      expect(mockFs.writeFile).not.toHaveBeenCalled();
    });
  });

  describe("readPackageVersion", () => {
    it("should return version from package.json", async () => {
      mockFs.readFile.mockResolvedValue(JSON.stringify({ version: "1.2.3" }));

      const result = await readPackageVersion();

      expect(result.success).toBe(true);
      expect(result.data).toBe("1.2.3");
    });

    it("should return error when package.json not found", async () => {
      mockFs.readFile.mockRejectedValue(new Error("ENOENT"));

      const result = await readPackageVersion();

      expect(result.success).toBe(false);
      expect(result.error).toBe("Failed to read package version");
    });
  });
});
