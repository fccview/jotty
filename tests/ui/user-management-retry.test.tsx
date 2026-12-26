// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, createElement, FormEvent, useEffect } from "react";
import { createRoot, Root } from "react-dom/client";
import type { SanitisedUser } from "@/app/_types";

const mockUpdateUser = vi.fn();
const mockDisableMfa = vi.fn();
const onClose = vi.fn();

vi.mock("next-intl", () => ({ useTranslations: () => (key: string) => key }));
vi.mock("@/app/_providers/ToastProvider", () => ({ useToast: () => ({ showToast: vi.fn() }) }));
vi.mock("@/app/_server/actions/users", () => ({
  createUser: vi.fn(),
  deleteUser: vi.fn(),
  updateUser: (form: FormData) => mockUpdateUser(form.get("password")),
}));
vi.mock("@/app/_server/actions/mfa", () => ({ adminDisableUserMfa: () => mockDisableMfa() }));
vi.mock("@/app/_components/GlobalComponents/Modals/ConfirmationModals/ConfirmModal", () => ({ ConfirmModal: () => null }));

import { useUserManagementModal } from "@/app/_hooks/useUserManagementModal";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

type Api = ReturnType<typeof useUserManagementModal>;
const probe: { api: Api | null } = { api: null };
const kim = { username: "kim", isAdmin: false, mfaEnabled: true } as SanitisedUser;
let host: HTMLElement;
let root: Root;

const Probe = () => {
  const api = useUserManagementModal({ isOpen: true, onClose, mode: "edit", user: kim, onSuccess: vi.fn() });
  useEffect(() => {
    probe.api = api;
  });
  return null;
};

const save = async () =>
  act(async () => probe.api!.handlers.handleSubmit({ preventDefault: () => {} } as FormEvent));

const fillIn = async () =>
  act(async () => {
    const { setters } = probe.api!;
    setters.setDisableMfa(true);
    setters.setRecoveryCode("kims-code");
    setters.setChangePassword(true);
    setters.setPassword("new-password");
    setters.setConfirmPassword("new-password");
  });

describe("saving a user again after half of it went through", () => {
  beforeEach(async () => {
    [mockUpdateUser, mockDisableMfa, onClose].forEach((mock) => mock.mockReset());
    mockDisableMfa
      .mockResolvedValueOnce({ success: true })
      .mockResolvedValue({ success: false, error: "MFA not enabled for this user" });
    host = document.createElement("div");
    root = createRoot(host);
    await act(async () => root.render(createElement(Probe)));
    await fillIn();
  });

  afterEach(async () => {
    await act(async () => root.unmount());
  });

  it.each<[string, { success: boolean; warning?: string; error?: string }]>([
    ["the other devices are still signed in", { success: true, warning: "still signed in" }],
    ["the rest couldn't be saved", { success: false, error: "disk is full" }],
  ])("doesn't turn 2FA off twice when %s", async (_why, first) => {
    mockUpdateUser.mockResolvedValueOnce(first).mockResolvedValue({ success: true });

    await save();
    expect(probe.api!.state).toMatchObject({ warning: first.warning ?? null, error: first.error ?? null });
    expect(onClose).not.toHaveBeenCalled();

    await save();
    expect(probe.api!.state.error).toBeNull();
    expect(mockDisableMfa).toHaveBeenCalledTimes(1);
    expect(mockUpdateUser.mock.calls).toEqual([["new-password"], ["new-password"]]);
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("keeps the code in the form when it was the wrong one", async () => {
    mockDisableMfa.mockReset().mockResolvedValue({ success: false, error: "Invalid recovery code" });
    await save();
    expect(probe.api!.state).toMatchObject({ error: "Invalid recovery code", disableMfa: true, recoveryCode: "kims-code" });
    expect(mockUpdateUser).not.toHaveBeenCalled();
  });
});
