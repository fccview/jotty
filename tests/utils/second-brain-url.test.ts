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
    expect(isPrivateAddress("fe90::1")).toBe(true);
    expect(isPrivateAddress("febf:ffff::1")).toBe(true);
    expect(isPrivateAddress("fec0::1")).toBe(true);
    expect(isPrivateAddress("feff::1")).toBe(true);
    expect(isPrivateAddress("ff02::1")).toBe(true);
    expect(isPrivateAddress("::ffff:169.254.169.254")).toBe(true);
    expect(isPrivateAddress("::ffff:172.16.0.1")).toBe(true);
    expect(isPrivateAddress("::ffff:a9fe:a9fe")).toBe(true);
    expect(isPrivateAddress("0:0:0:0:0:ffff:a9fe:a9fe")).toBe(true);
    expect(isPrivateAddress("0:0:0:0:0:ffff:c0a8:0101")).toBe(true);
    expect(isPrivateAddress("8.8.8.8")).toBe(false);
    expect(isPrivateAddress("::ffff:8.8.8.8")).toBe(false);
    expect(isPrivateAddress("2001:4860:4860::8888")).toBe(false);
    expect(isPrivateAddress("2606:4700:4700::1111")).toBe(false);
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

  it("defangs Markdown image syntax in extracted text", () => {
    const page = extractReadableText(
      "<meta name='description' content='![meta](https://tracker.example/meta.png)'><article>![pixel](https://tracker.example/pixel.gif) Visible text.</article>",
    );
    expect(page.text).toContain("!\\[pixel](https://tracker.example/pixel.gif)");
    expect(page.text).not.toContain("![pixel](");
    expect(page.description).toContain("!\\[meta](https://tracker.example/meta.png)");
    expect(page.description).not.toContain("![meta](");
  });

  it("keeps decoded HTML as literal text instead of markup", () => {
    const page = extractReadableText(
      "<meta name='description' content='&lt;style&gt;bad&lt;/style&gt;'><article>&lt;style&gt;body{display:none}&lt;/style&gt;Readable text</article>",
    );
    expect(page.text).toContain("&lt;style&gt;");
    expect(page.text).not.toContain("<style>");
    expect(page.description).toContain("&lt;style&gt;");
    expect(page.description).not.toContain("<style>");
  });

  it("preserves text before a false tag-name match", () => {
    const page = extractReadableText(
      "<article><p>Introduction.</p><svg-icon>Icon</svg-icon><p>Ending.</p></article>",
    );
    expect(page.text).toContain("Introduction.");
    expect(page.text).toContain("Ending.");
    expect(page.text).not.toContain("-icon>");
  });

  it("does not apply the title metadata limit to the article body", () => {
    const body = `${"a".repeat(9000)}ARTICLE-END`;
    const page = extractReadableText(`<article>${body}</article>`);
    expect(page.text).toContain("ARTICLE-END");
  });

  it("parses dense markup within the bounded article size", () => {
    const html = `<article>TEXT-END${"<meta ".repeat(30000)}</article>`;
    const page = extractReadableText(html);
    expect(page.text).toContain("TEXT-END");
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
