// @vitest-environment happy-dom
import { describe, it, expect, afterEach, vi } from "vitest";
import { act, createElement } from "react";
import { createRoot, Root } from "react-dom/client";
import type { HeldName } from "@/app/_types";

vi.mock("next-intl", () => ({
  useTranslations: () => (key: string, values?: Record<string, unknown>) =>
    values ? `${key} ${Object.values(values).join(" ")}` : key,
}));

import { NamesOnHold } from "@/app/_components/FeatureComponents/Admin/Parts/NamesOnHold";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root;
const host = document.createElement("div");
const onRetry = vi.fn();

const show = async (holds: HeldName[]) => {
  root = createRoot(host);
  await act(async () => root.render(createElement(NamesOnHold, { holds, onRetry, retrying: null })));
};

const HOLD = { username: "bob", since: "now", left: [{ owner: "alice", count: 2 }] };

describe("names on hold under users", () => {
  afterEach(async () => {
    await act(async () => root.unmount());
  });

  it("shows nothing when no name is held", async () => {
    await show([]);

    expect(host.textContent).toBe("");
  });

  it("lists owner and count, and retries that name", async () => {
    await show([HOLD]);

    expect(host.textContent).toContain("admin.nameOnHoldDeleted bob");
    expect(host.textContent).toContain("admin.nameOnHoldRow bob alice 2");
    await act(async () => host.querySelector("button")!.click());
    expect(onRetry).toHaveBeenCalledWith("bob");
  });

  it("shows the files line for files left behind", async () => {
    await show([{ ...HOLD, left: [], files: true }]);

    expect(host.textContent).toContain("admin.nameOnHoldFiles bob");
    expect(host.textContent).not.toContain("admin.nameOnHoldDeleted");
  });

  it("claims no shared items when there is nothing to list", async () => {
    await show([{ ...HOLD, left: [] }]);

    expect(host.textContent).toContain("admin.nameStillOnHold bob");
    expect(host.textContent).not.toContain("admin.nameOnHoldDeleted");
  });

  it("says what could not be read when there is no row to show", async () => {
    await show([{ ...HOLD, left: [], unread: true }]);

    expect(host.textContent).toContain("admin.nameOnHoldUnread bob");
    expect(host.textContent).not.toContain("admin.nameOnHoldDeleted");
  });
});
