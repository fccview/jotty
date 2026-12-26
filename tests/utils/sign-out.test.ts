import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { PERSONAL_CACHES } from "@/app/_consts/offline";
import { LOGIN_PATH } from "@/app/_consts/sso";

const { steps } = vi.hoisted(() => ({ steps: [] as string[] }));

vi.mock("@/app/_server/actions/auth", () => ({
  logout: async () => {
    steps.push("logout");
  },
}));

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: (to: string) => steps.push(to) }) }));

import { useSignOut } from "@/app/_hooks/useSignOut";
import { signOut } from "@/app/_utils/offline/sign-out";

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
    expect(steps).toEqual([...PERSONAL_CACHES, "logout"]);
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
    expect(steps).toEqual(["logout"]);
  });

  it("shows the way to the door", async () => {
    await useSignOut()();
    expect(steps).toEqual([...PERSONAL_CACHES, "logout", LOGIN_PATH]);
  });
});
