import { describe, it, expect, beforeEach, vi } from "vitest";
import { mockGetCurrentUser, mockUser, createMockRequest, getResponseJson, resetApiMocks } from "./setup";

const mockFind = vi.hoisted(() => vi.fn());
const mockHealth = vi.hoisted(() => vi.fn());
const mockByType = vi.hoisted(() => vi.fn());

vi.mock("@/app/_server/actions/second-brain/service", () => ({
  find: (...args: unknown[]) => mockFind(...args),
  health: (...args: unknown[]) => mockHealth(...args),
  byType: (...args: unknown[]) => mockByType(...args),
}));

import { POST } from "@/app/api/ui/second-brain/route";

const post = (body: unknown) =>
  POST(createMockRequest("POST", "http://localhost:3000/api/ui/second-brain", body));

describe("POST /api/ui/second-brain", () => {
  beforeEach(() => {
    resetApiMocks();
    mockGetCurrentUser.mockResolvedValue(mockUser);
    mockFind.mockReset();
    mockHealth.mockReset();
    mockByType.mockReset();
  });

  it("returns search results for a find request", async () => {
    mockFind.mockResolvedValue([{ uuid: "u1", title: "Tide Gateway" }]);
    const response = await post({ op: "find", query: "tide" });

    expect(response.status).toBe(200);
    expect(mockFind).toHaveBeenCalledWith(mockUser, "tide");
    expect(await getResponseJson(response)).toEqual({
      success: true,
      data: [{ uuid: "u1", title: "Tide Gateway" }],
    });
  });

  it("returns a health report for a health request", async () => {
    mockHealth.mockResolvedValue({ summary: { total: 0 }, findings: [] });
    const response = await post({ op: "health", scope: "all" });

    expect(response.status).toBe(200);
    expect(mockHealth).toHaveBeenCalledWith(mockUser, "all");
  });

  it("returns notes for a by-type category request", async () => {
    mockByType.mockResolvedValue([{ uuid: "idea-1", title: "Voice memo", type: "idea" }]);
    const response = await post({ op: "by-type", type: "idea" });

    expect(response.status).toBe(200);
    expect(mockByType).toHaveBeenCalledWith(mockUser, "idea");
    expect(await getResponseJson(response)).toEqual({
      success: true,
      data: [{ uuid: "idea-1", title: "Voice memo", type: "idea" }],
    });
  });

  it("rejects non-category note types", async () => {
    expect((await post({ op: "by-type", type: "daily" })).status).toBe(400);
    expect((await post({ op: "by-type", type: "" })).status).toBe(400);
    expect((await post({ op: "by-type", type: 3 })).status).toBe(400);
    expect(mockByType).not.toHaveBeenCalled();
  });

  it("requires a signed-in user", async () => {
    mockGetCurrentUser.mockResolvedValue(null);
    const response = await post({ op: "find", query: "tide" });

    expect(response.status).toBe(401);
    expect(await getResponseJson(response)).toEqual({ success: false, error: "Not authenticated" });
    expect(mockFind).not.toHaveBeenCalled();
  });

  it("rejects unknown operations and bad scopes", async () => {
    expect((await post({ op: "nope" })).status).toBe(400);
    expect((await post({ op: "health", scope: "bad" })).status).toBe(400);
  });
});
