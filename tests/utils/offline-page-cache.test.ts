import { afterEach, describe, expect, it, vi } from "vitest";
import { forgetOfflinePages } from "@/app/_utils/offline/page-cache";

afterEach(() => vi.unstubAllGlobals());

describe("forgetting offline pages", () => {
  it("drops pages, embeds and images and keeps the app shell", async () => {
    const kept = new Set(["pages", "embed-pages", "images", "static-js", "static-assets"]);
    vi.stubGlobal("caches", { delete: async (name: string) => kept.delete(name) });

    await forgetOfflinePages();

    expect(Array.from(kept)).toEqual(["static-js", "static-assets"]);
  });

  it("does nothing where the browser has no cache storage", async () => {
    await expect(forgetOfflinePages()).resolves.toBeUndefined();
  });
});
