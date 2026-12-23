// @vitest-environment happy-dom
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { act } from "react";
import { createRoot, Root } from "react-dom/client";
import { TableOfContents } from "@/app/_components/FeatureComponents/Notes/Parts/TableOfContents";

vi.mock("next-intl", () => ({ useTranslations: () => (key: string) => key }));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const HEADING = "Second chapter";
const VISIBLE = 500;
const TALL = 4000;

let root: Root;

const sized = (id: string, scrollHeight: number) => {
  const node = document.getElementById(id)!;
  Object.defineProperty(node, "clientHeight", { configurable: true, value: VISIBLE });
  Object.defineProperty(node, "scrollHeight", { configurable: true, value: scrollHeight });
  const scrollTo = vi.fn();
  node.scrollTo = scrollTo as typeof node.scrollTo;
  return scrollTo;
};

const clickHeading = async () => {
  await act(async () => root.render(<TableOfContents />));
  await act(async () => void vi.advanceTimersByTime(200));
  const entry = document.querySelector<HTMLButtonElement>('[data-heading="second"]')!;
  await act(async () => entry.click());
};

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "requestAnimationFrame", "cancelAnimationFrame"] });
  document.body.innerHTML = `
    <div id="outer" class="jotty-scrollable-content">
      <div id="inner" class="jotty-scrollable-content">
        <div class="prose"><h2 id="first">First chapter</h2><h2 id="second">${HEADING}</h2></div>
      </div>
    </div>
    <div id="panel"></div>`;
  root = createRoot(document.getElementById("panel")!);
});

afterEach(async () => {
  await act(async () => root.unmount());
  document.body.innerHTML = "";
  vi.useRealTimers();
});

describe("Table of contents scrolling (#683)", () => {
  it("scrolls the outer area when the closest one has nothing to scroll", async () => {
    const inner = sized("inner", VISIBLE);
    const outer = sized("outer", TALL);
    await clickHeading();

    expect(outer).toHaveBeenCalledTimes(1);
    expect(inner).not.toHaveBeenCalled();
  });

  it("scrolls the closest area when that one overflows", async () => {
    const inner = sized("inner", TALL);
    const outer = sized("outer", TALL);
    await clickHeading();

    expect(inner).toHaveBeenCalledTimes(1);
    expect(outer).not.toHaveBeenCalled();
  });
});
