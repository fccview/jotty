import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { findCaller, householdOf } from "@/app/_server/actions/lib/caller";

const seen = (headers: Record<string, string>, named = "") => findCaller(new Headers(headers), named)?.address ?? null;

const from = (connection: string, forwarded?: string) =>
  seen({ "x-jotty-connection": connection, ...(forwarded && { "x-forwarded-for": forwarded }) });

describe("which address Jotty believes", () => {
  beforeEach(() => {
    globalThis.__jottyStampsConnections = true;
  });
  afterEach(() => {
    globalThis.__jottyStampsConnections = undefined;
  });

  it("takes a public connection and ignores what it says about itself", () => {
    expect(from("203.0.113.7", "198.51.100.1")).toBe("203.0.113.7");
    expect(from("::ffff:203.0.113.7")).toBe("203.0.113.7");
  });

  it("takes the address the own proxy added last", () => {
    expect(from("172.18.0.2", "198.51.100.1, 203.0.113.7")).toBe("203.0.113.7");
    expect(from("127.0.0.1", "198.51.100.1, 203.0.113.7, 10.0.0.4")).toBe("203.0.113.7");
    expect(from("::1", "[2001:db8::1]:443")).toBe("2001:db8::1");
    expect(from("::ffff:10.0.0.1", "203.0.113.7:5511")).toBe("203.0.113.7");
  });

  it("knows nobody when only private addresses are left", () => {
    expect(from("192.168.1.20")).toBeNull();
    expect(from("172.18.0.2", "192.168.1.20")).toBeNull();
    expect(from("fe80::1%en0", "fd00::12")).toBeNull();
    expect(from("172.18.0.2", "198.51.100.1, unknown")).toBeNull();
    expect(from("")).toBeNull();
  });

  it("prefers the header an admin named, as long as it holds an address", () => {
    const cloudflare = { "x-jotty-connection": "198.51.100.9", "cf-connecting-ip": "203.0.113.7" };
    expect(seen(cloudflare, "cf-connecting-ip")).toBe("203.0.113.7");
    expect(seen(cloudflare)).toBe("198.51.100.9");
    expect(seen({ ...cloudflare, "cf-connecting-ip": "hello" }, "cf-connecting-ip")).toBe("198.51.100.9");
  });

  it("doesn't trust its own header when the server didn't write it", () => {
    globalThis.__jottyStampsConnections = undefined;
    expect(from("203.0.113.7", "198.51.100.1")).toBeNull();
  });

  it("counts an IPv6 home as one address", () => {
    expect(householdOf("2001:db8:1:2:aaaa::1")).toBe(householdOf("2001:0db8:0001:0002::9"));
    expect(householdOf("2001:db8:1:3::1")).not.toBe(householdOf("2001:db8:1:2::1"));
    expect(householdOf("203.0.113.7")).toBe("203.0.113.7");
  });
});
