// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act } from "react";
import { createRoot, Root } from "react-dom/client";

const mockSight = vi.fn();

vi.mock("next-intl", () => ({
  useTranslations: () => (key: string, values?: { address: string }) => (values ? `${key}:${values.address}` : key),
}));
vi.mock("@/app/_server/actions/config", () => ({ getSignInSight: () => mockSight() }));

import { SignInLimitFields } from "@/app/_components/FeatureComponents/Admin/Parts/SignInLimitFields";
import { SIGN_IN_LIMIT_DEFAULTS } from "@/app/_consts/sign-in-limit";
import type { SignInLimit } from "@/app/_types";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let host: HTMLElement;
let root: Root;
const onChange = vi.fn();

const show = async (enabled: "yes" | "no" = "yes", extra: Partial<SignInLimit> = {}) =>
  act(async () =>
    root.render(
      <SignInLimitFields limit={{ ...SIGN_IN_LIMIT_DEFAULTS, ...extra, enabled }} onChange={onChange} isSaved disabled={false} />,
    ),
  );

const type = async (id: string, value: string) => {
  const input = host.querySelector<HTMLInputElement>(`#${id}`)!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
};

describe("the sign in limit settings", () => {
  beforeEach(() => {
    onChange.mockReset();
    mockSight.mockResolvedValue({ success: true, data: { address: "203.0.113.7", isUnguarded: false } });
    host = document.createElement("div");
    document.body.appendChild(host);
    root = createRoot(host);
  });

  afterEach(async () => {
    await act(async () => root.unmount());
    host.remove();
  });

  it("changes one number and leaves the rest", async () => {
    await show();
    await type("signInLimitAttempts", "250");
    expect(onChange).toHaveBeenLastCalledWith({ ...SIGN_IN_LIMIT_DEFAULTS, attempts: 250 });

    await type("signInLimitHeader", " CF-Connecting-IP ");
    expect(onChange).toHaveBeenLastCalledWith({ ...SIGN_IN_LIMIT_DEFAULTS, addressHeader: "cf-connecting-ip" });
  });

  it("ties the first label to its dropdown, like the others to their fields", async () => {
    await show();
    const labels = Array.from(host.querySelectorAll("label"));
    expect(labels).toHaveLength(5);
    expect(labels.filter((label) => !label.control).map((label) => label.htmlFor)).toEqual([]);
  });

  it.each<[string, Partial<SignInLimit>, Partial<SignInLimit>]>([
    ["an emptied number", { attempts: 0, waitMinutes: 30 }, { waitMinutes: 30 }],
    ["a number that is too big", { windowMinutes: 1_000_000 }, {}],
    ["a header that can't be one", { addressHeader: "not a header", attempts: 7 }, { attempts: 7 }],
    ["nothing wrong", { attempts: 7, addressHeader: "cf-connecting-ip" }, { attempts: 7, addressHeader: "cf-connecting-ip" }],
  ])("doesn't hide %s when it's switched off", async (_what, typed, kept) => {
    await show("yes", typed);
    await act(async () => host.querySelector<HTMLButtonElement>("#signInLimit")!.click());
    const no = Array.from(document.querySelectorAll("button")).find((button) => button.textContent === "no")!;
    await act(async () => no.click());
    expect(onChange).toHaveBeenLastCalledWith({ ...SIGN_IN_LIMIT_DEFAULTS, ...kept, enabled: "no" });
  });

  it("hides the numbers while it is off", async () => {
    await show("no");
    expect(host.querySelectorAll("input")).toHaveLength(0);
  });

  it.each([
    [{ address: "203.0.113.7", isUnguarded: false }, "signInLimitSeen:203.0.113.7"],
    [{ address: null, isUnguarded: false }, "signInLimitUnknown"],
    [{ address: "203.0.113.7", isUnguarded: true }, "signInLimitOff"],
  ])("says what Jotty sees, %o", async (data, line) => {
    mockSight.mockResolvedValue({ success: true, data });
    await show();
    expect(host.textContent).toContain(line);
  });
});
