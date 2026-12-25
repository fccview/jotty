// @vitest-environment happy-dom
import { describe, it, expect, afterEach, beforeEach, vi } from "vitest";
import { act, createElement, Fragment, ReactNode } from "react";
import { createRoot, Root } from "react-dom/client";
import type { SanitisedUser } from "@/app/_types";

const mocks = vi.hoisted(() => ({
  deleteUser: vi.fn(),
  deleteAccount: vi.fn(),
  showToast: vi.fn(),
  push: vi.fn(),
}));

vi.mock("next-intl", () => {
  const t = (key: string) => key;
  return { useTranslations: () => t };
});
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: mocks.push }) }));
vi.mock("@/app/_providers/ToastProvider", () => ({ useToast: () => ({ showToast: mocks.showToast }) }));
vi.mock("@/app/_server/actions/users", () => ({
  deleteUser: mocks.deleteUser,
  deleteAccount: mocks.deleteAccount,
  createUser: vi.fn(),
  updateUser: vi.fn(),
  getHeldNames: vi.fn(async () => []),
  getUsersForAdmin: vi.fn(async () => []),
  retryHeldName: vi.fn(),
}));
vi.mock("@/app/_server/actions/mfa", () => ({ adminDisableUserMfa: vi.fn() }));
vi.mock("@/app/_components/GlobalComponents/Modals/Modal", () => ({
  Modal: ({ children }: { children: ReactNode }) => createElement(Fragment, null, children),
}));
vi.mock("@/app/_components/GlobalComponents/Modals/ConfirmationModals/ConfirmModal", () => ({
  ConfirmModal: ({ isOpen, onConfirm }: { isOpen: boolean; onConfirm: () => void }) =>
    isOpen ? createElement("button", { id: "confirm", onClick: onConfirm }) : null,
}));
vi.mock("@/app/_components/FeatureComponents/Admin/Parts/AdminUsers", () => ({
  AdminUsers: ({ onDeleteUser }: { onDeleteUser: (user: { username: string }) => void }) =>
    createElement("button", { id: "delete", onClick: () => onDeleteUser({ username: "bob" }) }),
}));
vi.mock("@/app/_components/GlobalComponents/Modals/UserModals/UserManagementModal", () => ({
  UserManagementModal: () => null,
}));

import { AdminUsersClient } from "@/app/_components/FeatureComponents/Admin/Parts/AdminUsersClient";
import { DeleteAccountModal } from "@/app/_components/GlobalComponents/Modals/UserModals/DeleteAccountModal";
import { useUserManagementModal } from "@/app/_hooks/useUserManagementModal";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const WARNING = { type: "info", title: "common.warning", message: "the warning" };
const BOB = { username: "bob", isAdmin: false } as SanitisedUser;

let root: Root;
let host: HTMLDivElement;

const show = async (element: ReactNode) => {
  host = document.createElement("div");
  root = createRoot(host);
  await act(async () => root.render(element));
};

const press = (selector: string) =>
  act(async () => host.querySelector<HTMLElement>(selector)!.click());

const EditWindow = () => {
  const { handlers, deleteModal } = useUserManagementModal({
    isOpen: true,
    mode: "edit",
    user: BOB,
    onSuccess: vi.fn(),
    onClose: vi.fn(),
  });
  return createElement(
    Fragment,
    null,
    createElement("button", { id: "delete", onClick: handlers.handleDelete }),
    deleteModal,
  );
};

const deleteOwnAccount = async () => {
  await show(createElement(DeleteAccountModal, { isOpen: true, onClose: vi.fn() }));
  const input = host.querySelector("input")!;
  const setValue = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
  await act(async () => {
    setValue.call(input, "secret123");
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
  const buttons = Array.from(host.querySelectorAll("button"));
  await act(async () => buttons[buttons.length - 1].click());
};

describe("deleting an account that leaves files behind", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.useFakeTimers();
  });

  afterEach(async () => {
    await act(async () => root.unmount());
    vi.useRealTimers();
  });

  it("tells the admin from the list", async () => {
    mocks.deleteUser.mockResolvedValue({ success: true, warning: "the warning" });
    await show(
      createElement(AdminUsersClient, { initialUsers: [], counts: {}, username: "admin", initialHolds: [] }),
    );

    await press("#delete");
    await press("#confirm");

    expect(mocks.showToast).toHaveBeenCalledWith(WARNING);
  });

  it("tells the admin from the edit window, and never says all went well", async () => {
    mocks.deleteUser.mockResolvedValue({ success: true, warning: "the warning" });
    await show(createElement(EditWindow));

    await press("#delete");
    await press("#confirm");

    expect(mocks.showToast.mock.calls).toEqual([[WARNING]]);
  });

  it("keeps the own account window open until closed", async () => {
    mocks.deleteAccount.mockResolvedValue({ success: true, warning: "the warning" });

    await deleteOwnAccount();
    await act(async () => vi.advanceTimersByTimeAsync(60000));

    expect(host.textContent).toContain("the warning");
    expect(mocks.push).not.toHaveBeenCalled();
    await press("button");
    expect(mocks.push).toHaveBeenCalledWith("/auth/login");
  });

  it("goes to the login page by itself when nothing is left", async () => {
    mocks.deleteAccount.mockResolvedValue({ success: true });

    await deleteOwnAccount();
    expect(host.textContent).toContain("settings.accountDeletedRedirect");
    await act(async () => vi.advanceTimersByTimeAsync(2000));

    expect(mocks.push).toHaveBeenCalledWith("/auth/login");
  });
});
