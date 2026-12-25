// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act } from "react";
import { createRoot, Root } from "react-dom/client";
import type { AppSettings } from "@/app/_types";

const mockSave = vi.fn();
const toast = { showToast: vi.fn() };

vi.mock("next-intl", () => ({ useTranslations: () => (key: string) => key }));
vi.mock("@/app/_providers/ToastProvider", () => ({ useToast: () => toast }));
vi.mock("@/app/_providers/AppModeProvider", () => ({ useAppMode: () => ({ user: { isSuperAdmin: true } }) }));
vi.mock("@/app/_hooks/useFaviconUpdate", () => ({ useFaviconUpdate: () => ({ updateFavicons: vi.fn() }) }));
vi.mock("@/app/_components/GlobalComponents/FormElements/ImageUpload", () => ({ ImageUpload: () => null }));
vi.mock("@/app/_components/GlobalComponents/Layout/Logo/Logo", () => ({ Logo: () => null }));
vi.mock("@/app/_server/actions/config", () => ({
  getAppSettings: async () => ({ success: true, data: { appName: "before" } as AppSettings }),
  updateAppSettings: (form: FormData) => mockSave(form.get("appName")),
  getSignInSight: async () => ({ success: true }),
}));

import { AppSettingsTab } from "@/app/_components/FeatureComponents/Admin/Parts/AppSettingsTab";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let host: HTMLElement;
let root: Root;
let answer: (result: { success: boolean; error?: string }) => void;

const type = async (value: string) =>
  act(async () => {
    const input = host.querySelector<HTMLInputElement>("#appName")!;
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
const saveButton = () =>
  Array.from(host.querySelectorAll("button")).find((button) => /admin.saveChanges|common.saving/.test(button.textContent ?? ""))!;
const save = async () => act(async () => saveButton().click());
const finish = async (result: { success: boolean; error?: string }) => act(async () => answer(result));

describe("saving the app settings", () => {
  beforeEach(async () => {
    mockSave.mockReset().mockImplementation(() => new Promise((resolve) => (answer = resolve)));
    host = document.createElement("div");
    document.body.appendChild(host);
    root = createRoot(host);
    await act(async () => root.render(<AppSettingsTab />));
    await type("sent");
    await save();
    expect(saveButton().disabled).toBe(true);
  });

  afterEach(async () => {
    await act(async () => root.unmount());
    host.remove();
  });

  it("is done when nothing was typed meanwhile", async () => {
    await finish({ success: true });
    expect(saveButton().disabled).toBe(true);
    expect(host.textContent).not.toContain("admin.unsavedChanges");
  });

  it("still has something to save when somebody typed on", async () => {
    await type("typed later");
    await finish({ success: true });
    expect(host.textContent).toContain("admin.unsavedChanges");
    await save();
    expect(mockSave.mock.calls).toEqual([["sent"], ["typed later"]]);
  });

  it("can be tried again after a failure", async () => {
    await finish({ success: false, error: "disk is full" });
    expect(saveButton().disabled).toBe(false);
    expect(host.textContent).toContain("admin.unsavedChanges");
  });
});
