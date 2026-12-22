import { describe, expect, it, vi } from "vitest";

vi.unmock("@/app/_utils/checklist-utils");

import { parseMarkdown } from "@/app/_utils/checklist-utils";

const board = (time: string) =>
  `---\nuuid: 11111111-1111-4111-8111-111111111111\ntitle: Board\nchecklistType: kanban\n---\n- [ ] Card | status:todo | time:${time}\n`;

describe("kanban card time", () => {
  it.each(["5", '"5"', "{}", "nope"])("reads %s as no time at all", (time) => {
    const list = parseMarkdown(board(time), "board", "Work", "alice", false, undefined, undefined);

    expect(list.items[0].timeEntries ?? []).toEqual([]);
  });
});
