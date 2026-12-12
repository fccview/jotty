"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { cn } from "@/app/_utils/global-utils";
import { extractHeadings as extractHeadingsFromMarkdown } from "@/app/_utils/markdown-utils";
import { useTranslations } from "next-intl";
import { PanelEmpty } from "@/app/_components/FeatureComponents/Notes/Parts/NotePanel/PanelEmpty";

const HEADINGS = "h1, h2, h3, h4, h5, h6";
const LINK_PREVIEW = "[data-link-preview]";
const SCROLL_ROOT = ".jotty-scrollable-content";
const STICKY_BAR = ".sticky";
const ACTIVE_OFFSET = 24;
const USER_SCROLL_EVENTS = ["wheel", "touchstart", "keydown"] as const;
const SETTLE_MS = 150;

type Scroller = HTMLElement | Window;

const scrollRootAbove = (el: HTMLElement) => el.parentElement?.closest<HTMLElement>(SCROLL_ROOT) ?? null;

const scrollRootsOf = (el: HTMLElement): Scroller[] => {
  const roots: HTMLElement[] = [];
  for (let root = el.closest<HTMLElement>(SCROLL_ROOT); root; root = scrollRootAbove(root)) roots.push(root);
  return roots.length ? roots : [window];
};

const overflows = (scroller: Scroller) =>
  scroller instanceof HTMLElement && scroller.scrollHeight > scroller.clientHeight;

const scrollerOf = (el: HTMLElement): Scroller => {
  const roots = scrollRootsOf(el);
  return roots.find(overflows) ?? roots[roots.length - 1];
};

const stickyInset = (scroller: Scroller, heading: HTMLElement) =>
  scroller instanceof HTMLElement
    ? Math.max(
        0,
        ...Array.from(scroller.querySelectorAll<HTMLElement>(STICKY_BAR))
          .filter((bar) => !bar.contains(heading))
          .map((bar) => bar.offsetHeight),
      )
    : 0;

const scrollerTop = (scroller: Scroller) =>
  scroller instanceof HTMLElement ? scroller.getBoundingClientRect().top : 0;

const scrolledBy = (scroller: Scroller) =>
  scroller instanceof HTMLElement ? scroller.scrollTop : scroller.scrollY;

const ownHeadings = (root: ParentNode): HTMLElement[] =>
  Array.from(root.querySelectorAll<HTMLElement>(HEADINGS)).filter(
    (heading) => !heading.closest(LINK_PREVIEW),
  );

interface Heading {
  id: string;
  text: string;
  level: number;
}

interface Pin {
  id: string;
  top: number | null;
}

interface TableOfContentsProps {
  content?: string;
  isEditing?: boolean;
}

const sameHeadings = (a: Heading[], b: Heading[]) =>
  a.length === b.length &&
  a.every((heading, index) =>
    heading.id === b[index].id &&
    heading.text === b[index].text &&
    heading.level === b[index].level,
  );

const locateHeadings = (headings: Pick<Heading, "id" | "text">[]) => {
  const own = ownHeadings(document);
  return headings
    .map(({ id, text }) => ({
      id,
      el: (id && own.find((el) => el.id === id)) || own.find((el) => el.textContent?.trim() === text),
    }))
    .filter((target): target is { id: string; el: HTMLElement } => Boolean(target.el));
};

const findHeadingEl = (id: string, text: string) => locateHeadings([{ id, text }])[0]?.el ?? null;

const useTableOfContents = (content?: string, isEditing?: boolean) => {
  const [activeHeading, setActiveHeading] = useState<string | null>(null);
  const [domHeadings, setDomHeadings] = useState<Heading[]>([]);
  const pinned = useRef<Pin | null>(null);
  const settle = useRef(() => {});

  const markdownHeadings = useMemo(
    () => (isEditing && content ? extractHeadingsFromMarkdown(content) : []),
    [content, isEditing],
  );

  const headings = isEditing ? markdownHeadings : domHeadings;

  useEffect(() => {
    if (isEditing) return;

    const extractHeadingsFromDOM = (): Heading[] => {
      const contentArea = document.querySelector(".prose, [class*='prose']");
      const searchRoot = contentArea || document.body;
      const headingElements = ownHeadings(searchRoot);
      const extracted: Heading[] = [];

      headingElements.forEach((element) => {
        const id = element.id;
        const text = element.textContent || "";
        const tagName = element.tagName.toLowerCase();
        const level = parseInt(tagName.charAt(1));

        if (id && text.trim()) {
          extracted.push({ id, text: text.trim(), level });
        }
      });

      return extracted;
    };

    const updateHeadings = () => {
      const next = extractHeadingsFromDOM();
      setDomHeadings((current) => (sameHeadings(current, next) ? current : next));
    };

    const timeoutId = setTimeout(updateHeadings, 100);

    const observer = new MutationObserver(() => {
      updateHeadings();
    });

    observer.observe(document.body, {
      childList: true,
      subtree: true,
    });

    return () => {
      clearTimeout(timeoutId);
      observer.disconnect();
    };
  }, [isEditing]);

  useEffect(() => {
    if (headings.length === 0) return;

    let detach = () => {};
    const timeoutId = setTimeout(() => {
      let targets = locateHeadings(headings);
      if (!targets.length) return;
      const anchor = targets[0].el;
      const roots = scrollRootsOf(anchor);
      let container = scrollerOf(anchor);
      let inset = stickyInset(container, anchor);
      const follow = () => {
        const el = targets[0]?.el;
        if (!el?.isConnected) return;
        const next = scrollerOf(el);
        if (next === container) return;
        container = next;
        inset = stickyInset(next, el);
      };

      let frame = 0;
      let settling: ReturnType<typeof setTimeout> | undefined;
      settle.current = () => {
        clearTimeout(settling);
        settling = setTimeout(() => {
          follow();
          if (pinned.current) pinned.current.top = scrolledBy(container);
        }, SETTLE_MS);
      };
      const update = () => {
        frame = 0;
        if (pinned.current) return;
        if (!targets.length || targets.some(({ el }) => !el.isConnected)) targets = locateHeadings(headings);
        follow();
        const line = scrollerTop(container) + inset + ACTIVE_OFFSET;
        const passed = targets.filter(({ el }) => el.getBoundingClientRect().top <= line);
        setActiveHeading(passed.length ? passed[passed.length - 1].id : null);
      };
      const onScroll = () => {
        const held = pinned.current;
        if (held?.top != null && Math.abs(scrolledBy(container) - held.top) > 1) pinned.current = null;
        else if (held) settle.current();
        if (!frame) frame = requestAnimationFrame(update);
      };
      const unpin = () => {
        pinned.current = null;
      };

      roots.forEach((root) => {
        root.addEventListener("scroll", onScroll, { passive: true });
        USER_SCROLL_EVENTS.forEach((type) => root.addEventListener(type, unpin, { passive: true }));
      });
      update();

      detach = () => {
        cancelAnimationFrame(frame);
        clearTimeout(settling);
        settle.current = () => {};
        roots.forEach((root) => {
          root.removeEventListener("scroll", onScroll);
          USER_SCROLL_EVENTS.forEach((type) => root.removeEventListener(type, unpin));
        });
      };
    }, isEditing ? 300 : 0);

    return () => {
      clearTimeout(timeoutId);
      detach();
    };
  }, [headings, isEditing]);

  const pin = (id: string) => {
    pinned.current = { id, top: null };
    settle.current();
    setActiveHeading(id);
  };

  return { headings, activeHeading, pin };
};

export const TableOfContents = ({ content, isEditing }: TableOfContentsProps) => {
  const { headings, activeHeading, pin } = useTableOfContents(content, isEditing);
  const t = useTranslations();
  const navRef = useRef<HTMLElement>(null);

  useEffect(() => {
    if (!activeHeading) return;
    const button = navRef.current?.querySelector<HTMLElement>(`[data-heading="${CSS.escape(activeHeading)}"]`);
    button?.scrollIntoView({ block: "nearest" });
  }, [activeHeading]);

  const scrollToHeading = (id: string, text: string) => {
    const element = findHeadingEl(id, text);
    if (!element) return;

    const scroller = scrollerOf(element);
    if (scroller instanceof HTMLElement) {
      const offset =
        element.getBoundingClientRect().top -
        scrollerTop(scroller) +
        scroller.scrollTop -
        stickyInset(scroller, element);
      scroller.scrollTo({ top: offset, behavior: "smooth" });
    } else {
      element.scrollIntoView({ behavior: "smooth", block: "start" });
    }
    pin(id);
  };

  if (headings.length === 0) return <PanelEmpty>{t("notes.noHeadingsFound")}</PanelEmpty>;

  const topLevel = Math.min(...headings.map((heading) => heading.level));

  return (
    <nav ref={navRef} className="mx-2 my-1 flex flex-col border-l border-border">
      {headings.map((heading) => (
        <button
          key={heading.id}
          type="button"
          data-heading={heading.id}
          title={heading.text}
          onClick={() => scrollToHeading(heading.id, heading.text)}
          className={cn(
            "-ml-px truncate border-l-2 py-1 pr-1 text-left text-md lg:text-sm transition-colors focus-visible:outline-none focus-visible:text-foreground",
            activeHeading === heading.id
              ? "border-primary text-foreground font-medium"
              : "border-transparent text-muted-foreground hover:text-foreground",
          )}
          style={{ paddingLeft: `${0.75 + (heading.level - topLevel) * 0.75}rem` }}
        >
          {heading.text}
        </button>
      ))}
    </nav>
  );
};
