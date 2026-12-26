import { describe, it, expect } from "vitest";
import { dispositionOf } from "@/app/_utils/filename-utils";
import { Dispositions } from "@/app/_types/enums";

describe("download headers", () => {
  it("keeps a plain fallback next to the real name", () => {
    expect(dispositionOf(Dispositions.ATTACHMENT, 'say "żółć".txt')).toBe(
      `attachment; filename="say ______.txt"; filename*=UTF-8''${encodeURIComponent('say "żółć".txt')}`,
    );
  });

  it("takes a fixed fallback and either type", () => {
    expect(dispositionOf(Dispositions.INLINE, "a b.ics", "board.ics")).toBe(
      `inline; filename="board.ics"; filename*=UTF-8''a%20b.ics`,
    );
  });
});
