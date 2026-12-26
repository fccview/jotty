import { beforeEach, describe, expect, it, vi } from "vitest";
import type { AppNotification } from "@/app/_types";
import { NotificationTargets } from "@/app/_types/enums";

const { inbox } = vi.hoisted(() => ({ inbox: { items: [] as unknown[] } }));

vi.mock("@/app/_server/actions/file", () => ({
  readJsonFile: async () => inbox.items,
  writeJsonFile: async (items: unknown[]) => {
    inbox.items = items;
  },
  ensureDir: vi.fn(),
}));
vi.mock("@/app/_server/actions/ws/broadcast", () => ({ broadcast: vi.fn() }));

import { notifyUser } from "@/app/_server/actions/notifications/internal";

const ring = (remindAt: string, taskId = "card-1") =>
  notifyUser("alice", {
    type: "reminder",
    title: "",
    message: "",
    data: { itemId: "board", itemType: NotificationTargets.CHECKLIST, taskId, remindAt },
  });

const rung = () => (inbox.items as AppNotification[]).map(({ data }) => `${data?.taskId} ${data?.remindAt}`);

const NINE = "2024-05-01T09:00:00.000Z";
const TEN = "2024-05-01T09:10:00.000Z";

describe("a reminder and its time", () => {
  beforeEach(() => {
    inbox.items = [];
  });

  it("rings again after it moved", async () => {
    await ring(NINE);
    await ring(TEN);
    expect(rung()).toEqual([`card-1 ${TEN}`, `card-1 ${NINE}`]);
  });

  it("rings once for the same time", async () => {
    await ring(NINE);
    await ring(NINE);
    expect(rung()).toEqual([`card-1 ${NINE}`]);
  });

  it("rings once for the same time written another way", async () => {
    await ring(NINE);
    await ring("2024-05-01T09:00:00Z");
    await ring("2024-05-01T11:00:00+02:00");
    expect(rung()).toEqual([`card-1 ${NINE}`]);
  });

  it("rings once for the same time it can't read", async () => {
    await ring("soon");
    await ring("soon");
    await ring("later");
    expect(rung()).toEqual(["card-1 later", "card-1 soon"]);
  });

  it("rings for two cards at the same time", async () => {
    await ring(NINE);
    await ring(NINE, "card-2");
    expect(rung()).toHaveLength(2);
  });

  describe("next to a bell from before the update, which didn't note its time", () => {
    const ranAt = (createdAt: string) => {
      inbox.items = [{ id: "old", type: "reminder", createdAt, data: { itemId: "board", taskId: "card-1" } }];
    };
    const minutesAgo = (minutes: number) => new Date(Date.now() - minutes * 60_000).toISOString();

    it("stays quiet when that bell was for this time", async () => {
      ranAt(minutesAgo(5));
      await ring(minutesAgo(6));
      expect(inbox.items).toHaveLength(1);
    });

    it("rings when the card moved to a later time since", async () => {
      ranAt(minutesAgo(5));
      await ring(minutesAgo(1));
      expect(inbox.items).toHaveLength(2);
    });

    it("rings for another card", async () => {
      ranAt(minutesAgo(5));
      await ring(minutesAgo(6), "card-2");
      expect(inbox.items).toHaveLength(2);
    });

    it("rings again after an hour, like before", async () => {
      ranAt(minutesAgo(61));
      await ring(minutesAgo(62));
      expect(inbox.items).toHaveLength(2);
    });
  });

  it("still tells about the same comment once", async () => {
    const mention = () =>
      notifyUser("alice", {
        type: "mention",
        title: "",
        message: "",
        data: { itemId: "board", itemType: NotificationTargets.CHECKLIST, commentId: "c1" },
      });
    await mention();
    await mention();
    expect(inbox.items).toHaveLength(1);
  });
});
