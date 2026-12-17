import { describe, it, expect } from "vitest";
import { extractReadableText, hashText, isPrivateAddress, SourceFetchError, fetchReadableSource } from "@/app/_utils/second-brain/url";

describe("second brain source extraction", () => {
  it("recognizes private and public addresses", () => {
    expect(isPrivateAddress("127.0.0.1")).toBe(true);
    expect(isPrivateAddress("10.0.0.5")).toBe(true);
    expect(isPrivateAddress("192.168.1.20")).toBe(true);
    expect(isPrivateAddress("172.16.0.1")).toBe(true);
    expect(isPrivateAddress("169.254.1.1")).toBe(true);
    expect(isPrivateAddress("::1")).toBe(true);
    expect(isPrivateAddress("fe80::1")).toBe(true);
    expect(isPrivateAddress("8.8.8.8")).toBe(false);
    expect(isPrivateAddress("2001:4860:4860::8888")).toBe(false);
  });

  it("extracts title, description, and readable text", () => {
    const page = extractReadableText(`
      <html><head>
        <title>Fallback title</title>
        <meta property="og:title" content="Memory systems" />
        <meta name="description" content="A useful summary" />
        <script>alert("noise")</script>
        <style>.x { color: red }</style>
      </head><body>
        <nav>Navigation noise</nav>
        <article><h1>Memory systems</h1><p>One &amp; two.</p><ul><li>Point</li></ul></article>
      </body></html>
    `);
    expect(page.title).toBe("Memory systems");
    expect(page.description).toBe("A useful summary");
    expect(page.text).toContain("One & two.");
    expect(page.text).toContain("- Point");
    expect(page.text).not.toContain("Navigation noise");
    expect(page.text).not.toContain("alert");
  });

  it("hashes normalized line endings deterministically", () => {
    expect(hashText("a\r\nb")).toBe(hashText("a\nb"));
    expect(hashText("a\nb")).not.toBe(hashText("a\nc"));
  });

  it("rejects local and non-http URLs before fetching", async () => {
    await expect(fetchReadableSource("file:///etc/passwd")).rejects.toBeInstanceOf(SourceFetchError);
    await expect(fetchReadableSource("http://127.0.0.1/")).rejects.toBeInstanceOf(SourceFetchError);
    await expect(fetchReadableSource("http://localhost:3000/")).rejects.toBeInstanceOf(SourceFetchError);
    await expect(fetchReadableSource("not a url")).rejects.toBeInstanceOf(SourceFetchError);
  });
});
