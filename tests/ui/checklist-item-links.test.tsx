// @vitest-environment happy-dom
import { act, KeyboardEvent as ReactKeyboardEvent, useRef } from "react";
import { createRoot, Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const settings = vi.hoisted(() => ({ editor: { enableBilateralLinks: true } }));

vi.mock("next-intl", () => ({ useTranslations: () => (key: string) => key }));
vi.mock("@/app/_providers/AppModeProvider", () => ({ useAppMode: () => ({ user: null, appSettings: settings }) }));
vi.mock("@/app/_components/FeatureComponents/Tags/TagLinkComponent", () => ({
  TagLinkViewComponent: ({ tag }: { tag: string }) => <span data-pill={tag}>{tag}</span>,
}));
vi.mock("@/app/_components/FeatureComponents/Notes/Parts/TipTap/CustomExtensions/InternalLinkComponent", () => ({
  InternalLinkComponent: ({ node }: { node: { attrs: { href: string } } }) => <span data-internal={node.attrs.href} tabIndex={0} />,
}));

import { ChecklistItemText } from "@/app/_components/FeatureComponents/Checklists/Parts/Common/ChecklistItemText";
import { KanbanCardHead } from "@/app/_components/FeatureComponents/Kanban/KanbanCardHead";
import { DropdownMenu } from "@/app/_components/GlobalComponents/Dropdowns/DropdownMenu";
import { urlEnd } from "@/app/_utils/outside-links";
import { plainItemText } from "@/app/_utils/item-href-utils";
import { Item } from "@/app/_types";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const NOTE = "/note/9e5e4c9f-4dd0-4306-9690-3af758cc23f1";

let host: HTMLElement;
let root: Root;

const show = async (node: React.ReactNode) => {
  await act(async () => root.render(node));
  return host;
};

const linksIn = async (text: string) => {
  const view = await show(<ChecklistItemText text={text} />);
  return Array.from(view.querySelectorAll("a")).map((link) => [link.textContent, link.getAttribute("href")]);
};

const MenuCard = () => {
  const card = useRef<HTMLDivElement>(null);
  return (
    <div ref={card}>
      <a href="/checklist/1" data-row>row</a>
      <span data-text><ChecklistItemText text="see [docs](https://a.com)" /></span>
      <DropdownMenu contextTarget={card} trigger={<button>more</button>} items={[{ label: "Archive", onClick: () => {} }]} />
    </div>
  );
};

describe("links in checklist item text", () => {
  beforeEach(() => {
    settings.editor.enableBilateralLinks = true;
    host = document.createElement("div");
    document.body.appendChild(host);
    root = createRoot(host);
  });

  afterEach(async () => {
    await act(async () => root.unmount());
    host.remove();
  });

  it.each([
    ["see [the docs](https://jotty.page/docs) now", "the docs", "https://jotty.page/docs"],
    ["[plain](http://example.com)", "plain", "http://example.com"],
    ["[Ann](mailto:ann@example.com)", "Ann", "mailto:ann@example.com"],
    ["[bird](https://en.wikipedia.org/wiki/Heron_(bird))", "bird", "https://en.wikipedia.org/wiki/Heron_(bird)"],
    ["[a \\[b\\]](https://example.com)", "a [b]", "https://example.com"],
    ["[](https://example.com)", "https://example.com", "https://example.com"],
    ["go to https://example.com/a?b=1#c", "https://example.com/a?b=1#c", "https://example.com/a?b=1#c"],
    ["Https://Example.com", "Https://Example.com", "Https://Example.com"],
  ])("links %s", async (text, label, href) => {
    expect(await linksIn(text)).toEqual([[label, href]]);
  });

  it.each([
    ["Read https://example.com.", "https://example.com"],
    ["Read https://example.com, then rest", "https://example.com"],
    ["(https://example.com)", "https://example.com"],
    ["https://example.com?!", "https://example.com"],
    ["(https://en.wikipedia.org/wiki/Heron_(bird))", "https://en.wikipedia.org/wiki/Heron_(bird)"],
    ["https://en.wikipedia.org/wiki/Heron_(bird).", "https://en.wikipedia.org/wiki/Heron_(bird)"],
  ])("leaves the punctuation after %s out of the link and in the text", async (text, href) => {
    expect(await linksIn(text)).toEqual([[href, href]]);
    expect(host.textContent).toBe(text);
  });

  it.each([
    "[x](javascript:alert(1))",
    "[x](javascript:alert`1`)",
    "[x](JaVaScRiPt:alert`1`)",
    "[x](\u0001javascript:alert`1`)",
    "[x](data:text/html,<b>1</b>)",
    "[x](vbscript:msgbox)",
    "[x](file:///etc/passwd)",
    "[x](ftp://example.com)",
    "[x](blob:https://example.com/1)",
    "[x](//example.com)",
    "[x](/settings)",
    "[x](example.com)",
    "[x](https://)",
    "[https://good.example](javascript:alert`1`)",
    "javascript:https://example.com",
    "ftp://example.com and data:text/html,1",
    "![x](https://example.com/a.png)",
    "foohttps://example.com",
  ])("keeps %s as plain text", async (text) => {
    expect(await linksIn(text)).toEqual([]);
    expect(host.textContent).toBe(text);
  });

  it("keeps outside links when links between notes are off", async () => {
    settings.editor.enableBilateralLinks = false;
    expect(await linksIn(`[a](https://example.com) [b](${NOTE})`)).toEqual([["a", "https://example.com"]]);
    expect(host.querySelector("[data-internal]")).toBeNull();
  });

  it("still sends links to our own notes to the internal link", async () => {
    expect(await linksIn(`[b](${NOTE})`)).toEqual([]);
    expect(host.querySelector("[data-internal]")?.getAttribute("data-internal")).toBe(NOTE);
  });

  it.each([
    [`(https://a.com),[Plan](${NOTE})`, ["https://a.com"], 1],
    [`https://a.com,[Plan](${NOTE})`, ["https://a.com"], 1],
    [`https://a.com[b](https://b.com)`, ["https://a.com", "https://b.com"], 0],
    ["(https://a.com)/(https://b.com)", ["https://a.com", "https://b.com"], 0],
    ["https://a.com/?ids[]=1&b=2", ["https://a.com/?ids[]=1&b=2"], 0],
    ["https://youtu.be/abcdefghij_", ["https://youtu.be/abcdefghij_"], 0],
    ["https://a.com/?ids[].", ["https://a.com/?ids[]"], 0],
    ["[https://a.com/x]", ["https://a.com/x"], 0],
    ["**https://a.com/x.** and _https://a.com/y_", ["https://a.com/x", "https://a.com/y"], 0],
  ])("ends each link where it should in %s", async (text, hrefs, notes) => {
    expect((await linksIn(text)).map(([, href]) => href)).toEqual(hrefs);
    expect(host.querySelectorAll("[data-internal]").length).toBe(notes);
  });

  it("reads a very long tail without freezing the page", () => {
    const text = `https://a.com/[x]${"]".repeat(50_000)}`;
    const started = performance.now();
    expect(text.slice(0, urlEnd(text, 0))).toBe("https://a.com/[x]");
    expect(performance.now() - started).toBeLessThan(1000);
  });

  it.each(["(https://a.com)/", "_https://%_", "https://%[a"])("reads each piece of a long run of %s once", (piece) => {
    const text = piece.repeat(20_000);
    const started = performance.now();
    ChecklistItemText({ text });
    expect(performance.now() - started).toBeLessThan(1500);
  });

  it.each([
    ["a.item-link", false],
    ["[data-text]", true],
    ["[data-row]", true],
  ])("right click on %s opens the card menu: %s", async (selector, ours) => {
    await show(<MenuCard />);
    const event = new MouseEvent("contextmenu", { bubbles: true, cancelable: true });
    await act(async () => {
      host.querySelector(selector)!.dispatchEvent(event);
    });
    expect(event.defaultPrevented).toBe(ours);
    expect(document.body.textContent!.includes("Archive")).toBe(ours);
  });

  it("opens in the same tab and is not a native drag source", async () => {
    await linksIn("https://example.com");
    const link = host.querySelector("a");
    expect(link?.hasAttribute("target")).toBe(false);
    expect(link?.getAttribute("draggable")).toBe("false");
  });

  it.each([
    ["an outside link", "https://example.com", "a"],
    ["a link to a note", `[b](${NOTE})`, "[data-internal]"],
  ])("never lets %s reach the row", async (_name, text, selector) => {
    const row = vi.fn();
    const onKeyDown = (event: ReactKeyboardEvent) => {
      if (event.key === "Enter") event.preventDefault();
      row(event.key);
    };
    await show(
      <div onClick={row} onDoubleClick={row} onPointerDown={row} onMouseDown={row} onKeyDown={onKeyDown}>
        <ChecklistItemText text={text} />
      </div>,
    );
    const link = host.querySelector(selector) as HTMLElement;
    link.addEventListener("click", (event) => event.preventDefault());
    const enter = new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true });
    await act(async () => {
      for (const type of ["pointerdown", "mousedown", "click", "dblclick"]) {
        link.dispatchEvent(new MouseEvent(type, { bubbles: true, cancelable: true }));
      }
      link.dispatchEvent(enter);
      link.dispatchEvent(new KeyboardEvent("keydown", { key: " ", bubbles: true, cancelable: true }));
    });
    expect(row).not.toHaveBeenCalled();
    expect(enter.defaultPrevented).toBe(false);
  });

  it("lets other keys through to the page", async () => {
    const row = vi.fn();
    await show(<div onKeyDown={row}><ChecklistItemText text="https://example.com" /></div>);
    await act(async () => {
      host.querySelector("a")?.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    });
    expect(row).toHaveBeenCalledTimes(1);
  });

  it("links in a card title without opening the card, title attribute stays plain", async () => {
    const onOpen = vi.fn();
    const item = { id: "1", text: "[docs](https://example.com/(a))", completed: false, order: 0 } as Item;
    await show(<KanbanCardHead item={item} statuses={[]} onOpen={onOpen} />);
    const link = host.querySelector("a") as HTMLElement;
    link.addEventListener("click", (event) => event.preventDefault());
    await act(async () => {
      link.dispatchEvent(new MouseEvent("mousedown", { bubbles: true }));
      link.click();
    });
    expect(onOpen).not.toHaveBeenCalled();
    expect(host.querySelector("p")?.getAttribute("title")).toBe("docs");
  });
});

describe("plainItemText", () => {
  it("drops the syntax of a link whose address has brackets", () => {
    expect(plainItemText("a [bird](https://en.wikipedia.org/wiki/Heron_(bird)) b")).toBe("a bird b");
  });
});
