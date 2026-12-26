// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act } from "react";
import { createRoot, Root } from "react-dom/client";
import type { SanitisedUser } from "@/app/_types";

const mockUpdateProfile = vi.fn();
type Props = Record<string, (...args: unknown[]) => unknown>;
const { props, grab } = vi.hoisted(() => {
  const props: Record<string, Props> = {};
  const grab = (name: string) => (given: Props) => {
    props[name] = given;
    return null;
  };
  return { props, grab };
});

vi.mock("next-intl", () => ({ useTranslations: () => (key: string) => key }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn() }) }));
vi.mock("@/app/_server/actions/users", () => ({ updateProfile: () => mockUpdateProfile() }));
vi.mock("@/app/_server/actions/upload", () => ({ uploadUserAvatar: vi.fn() }));
vi.mock("@/app/_server/actions/api", () => ({ generateApiKey: vi.fn(), getApiKey: async () => ({ success: true }) }));
vi.mock("@/app/_utils/offline/sign-out", () => ({ signOut: vi.fn() }));
vi.mock("@/app/_providers/AppModeProvider", () => ({ useAppMode: () => ({ isDemoMode: false }) }));
vi.mock("@/app/_hooks/usePreferredDateTime", () => ({ usePreferredDateTime: () => ({ formatDateString: () => "" }) }));
vi.mock("@/app/_components/GlobalComponents/User/UserAvatar", () => ({ UserAvatar: () => null }));
vi.mock("@/app/_components/GlobalComponents/FormElements/ImageUpload", () => ({ ImageUpload: grab("upload") }));
vi.mock("@/app/_components/GlobalComponents/Modals/MfaModals/MfaSetupModal", () => ({ MfaSetupModal: grab("setup") }));
vi.mock("@/app/_components/GlobalComponents/Modals/MfaModals/MfaDisableModal", () => ({ MfaDisableModal: grab("disable") }));
vi.mock("@/app/_components/GlobalComponents/Modals/MfaModals/MfaRegenerateRecoveryCodeModal", () => ({
  MfaRegenerateRecoveryCodeModal: () => null,
}));

import { ProfileTab } from "@/app/_components/FeatureComponents/Profile/Parts/ProfileTab";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let host: HTMLElement;
let root: Root;

const show = async (extra: Partial<SanitisedUser> = {}) =>
  act(async () =>
    root.render(
      <ProfileTab user={{ username: "kim", ...extra } as SanitisedUser} isAdmin={false} setUser={vi.fn()} isSsoUser={false} />,
    ),
  );
const press = async (label: string) =>
  act(async () => {
    Array.from(host.querySelectorAll("button")).find((button) => button.textContent === label)!.click();
  });
const allTold = () => Array.from(host.querySelectorAll(".jotty-feedback-message")).map((message) => message.textContent);
const told = () => allTold()[0];
const upload = async () => act(async () => props.upload.onUpload(undefined, "/kim.png"));

describe("what the profile page says after a second try", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    mockUpdateProfile.mockReset().mockResolvedValueOnce({ success: false, error: "disk is full" }).mockResolvedValue({ success: true });
    host = document.createElement("div");
    document.body.appendChild(host);
    root = createRoot(host);
  });

  afterEach(async () => {
    await act(async () => root.unmount());
    host.remove();
    vi.useRealTimers();
  });

  it("the picture is saved, not the old error", async () => {
    await show();
    await upload();
    expect(told()).toBe("disk is full");
    await upload();
    expect(told()).toBe("profile.avatarUpdated");
    await act(async () => vi.advanceTimersByTime(3000));
    expect(told()).toBeUndefined();
  });

  it("the picture is saved, next to a warning that still counts", async () => {
    mockUpdateProfile.mockReset().mockResolvedValueOnce({ success: true, warning: "still signed in elsewhere" }).mockResolvedValue({ success: true });
    await show();
    const name = host.querySelector<HTMLInputElement>("input[type=text]")!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(name, "kim ");
      name.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await press("profile.saveProfile");
    expect(allTold()).toEqual(["still signed in elsewhere"]);
    await upload();
    expect(allTold()).toEqual(["still signed in elsewhere", "profile.avatarUpdated"]);
    await act(async () => vi.advanceTimersByTime(3000));
    expect(allTold()).toEqual(["still signed in elsewhere"]);
  });

  it("the picture is gone, not the old error", async () => {
    await show({ avatarUrl: "/kim.png" });
    await upload();
    expect(told()).toBe("disk is full");
    await press("profile.removeAvatar");
    expect(told()).toBe("profile.avatarRemoved");
  });

  it.each([
    [false, "mfa.enable", "setup", "mfa.mfaEnabledSuccess"],
    [true, "mfa.disable", "disable", "mfa.mfaDisabledSuccess"],
  ])("2FA changed, not the old error (on before: %s)", async (mfaEnabled, button, modal, message) => {
    await show({ mfaEnabled });
    await upload();
    expect(told()).toBe("disk is full");
    await press(button);
    await act(async () => props[modal].onSuccess());
    expect(told()).toBe(message);
  });
});
