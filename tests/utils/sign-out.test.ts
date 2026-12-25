import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { readFileSync } from "fs";
import path from "path";
import { PERSONAL_CACHES } from "@/app/_consts/offline";

const { steps } = vi.hoisted(() => ({ steps: [] as string[] }));

vi.mock("@/app/_server/actions/auth", () => ({
  logout: async () => {
    steps.push("logout");
  },
}));

vi.mock("@/app/_utils/offline/sidebar-cache", () => ({
  forgetOfflineSidebar: async () => {
    steps.push("sidebar");
  },
}));

import { signOut } from "@/app/_utils/offline/sign-out";

const DOORS = [
  "FeatureComponents/Header/QuickNav.tsx",
  "FeatureComponents/Navigation/Parts/NavigationLogoutIcon.tsx",
  "FeatureComponents/Navigation/Parts/UserDropdown.tsx",
  "FeatureComponents/Profile/Parts/ProfileTab.tsx",
  "GlobalComponents/Layout/MobileHeader.tsx",
];

const online = (onLine: boolean) => vi.stubGlobal("navigator", { onLine });

describe("signing out", () => {
  beforeEach(() => {
    steps.length = 0;
    online(true);
    vi.stubGlobal("caches", {
      delete: async (name: string) => {
        steps.push(name);
        return true;
      },
    });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("tidies up before leaving", async () => {
    await signOut();
    expect(steps).toHaveLength(PERSONAL_CACHES.length + 2);
    expect(steps).toEqual(expect.arrayContaining([...PERSONAL_CACHES, "sidebar"]));
    expect(steps.at(-1)).toBe("logout");
  });

  it("keeps everything while there is no connection", async () => {
    online(false);
    await signOut();
    expect(steps).toEqual(["logout"]);
  });

  it("leaves even when tidying up fails", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    vi.stubGlobal("caches", { delete: () => Promise.reject(new Error("no storage")) });
    await signOut();
    expect(steps.at(-1)).toBe("logout");
  });

  it.each(DOORS)("goes the same way in %s", (door) => {
    const source = readFileSync(path.join(process.cwd(), "app/_components", door), "utf-8");
    expect(source).toContain("await signOut()");
    expect(source).not.toContain("logout()");
  });
});
