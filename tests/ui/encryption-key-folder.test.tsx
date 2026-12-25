// @vitest-environment happy-dom
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { act } from "react";
import { createRoot, Root } from "react-dom/client";
import type { SanitisedUser } from "@/app/_types";

let mockUser: SanitisedUser | null = null;

vi.mock("next-intl", () => ({ useTranslations: () => (key: string) => key }));
vi.mock("@/app/_providers/AppModeProvider", () => ({
  useAppMode: () => ({ user: mockUser, setUser: vi.fn(), isDemoMode: false }),
}));
vi.mock("@/app/_providers/ToastProvider", () => ({ useToast: () => ({ showToast: vi.fn() }) }));
vi.mock("@/app/_hooks/usePreferredDateTime", () => ({
  usePreferredDateTime: () => ({ formatDateString: (date: string) => date }),
}));
vi.mock("@/app/_server/actions/users", () => ({ updateUserSettings: vi.fn() }));
vi.mock("@/app/_server/actions/pgp", () => ({
  getStoredKeys: vi.fn(),
  exportKeys: vi.fn(),
  deleteKeys: vi.fn(),
  setCustomKeyPath: vi.fn(),
  clearCustomKeyPath: vi.fn(),
}));
vi.mock("@/app/_components/GlobalComponents/Modals/EncryptionModals/PGPKeyGenerationModal", () => ({
  PGPKeyGenerationModal: () => null,
}));
vi.mock("@/app/_components/GlobalComponents/Modals/EncryptionModals/PGPKeyImportModal", () => ({
  PGPKeyImportModal: () => null,
}));

import { EncryptionTabClient } from "@/app/_components/FeatureComponents/Profile/Parts/EncryptionTabClient";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const DESCRIPTION = "encryption.customKeyPathDescription";
const LEFT_BEHIND = "encryption.customPathKeepsKeys";
const SET_BY_ADMIN = "encryption.customPathInUse";

let host: HTMLElement;
let root: Root;

const show = async (isAdmin: boolean, customKeyPath?: string) => {
  mockUser = {
    username: "alice",
    isAdmin,
    encryptionSettings: { method: "pgp", hasKeys: false, autoDecrypt: true, customKeyPath },
  } as SanitisedUser;
  await act(async () => root.render(<EncryptionTabClient initialKeyData={{ hasKeys: false, metadata: null }} />));
  return host.textContent ?? "";
};

describe("key folder settings", () => {
  beforeEach(() => {
    host = document.createElement("div");
    document.body.appendChild(host);
    root = createRoot(host);
  });

  afterEach(async () => {
    await act(async () => root.unmount());
    host.remove();
  });

  it("tells an admin with a custom folder what stays in it", async () => {
    const text = await show(true, "/srv/keys");

    expect(text).toContain(DESCRIPTION);
    expect(text).toContain(LEFT_BEHIND);
    expect(text).not.toContain(SET_BY_ADMIN);
  });

  it("keeps quiet for an admin on the default folder", async () => {
    const text = await show(true);

    expect(text).toContain(DESCRIPTION);
    expect(text).not.toContain(LEFT_BEHIND);
  });

  it("tells everybody else the same as before", async () => {
    const text = await show(false, "/srv/keys");

    expect(text).toContain(SET_BY_ADMIN);
    expect(text).not.toContain(DESCRIPTION);
  });
});
