"use client";

import { Fragment, KeyboardEvent, ReactNode, SyntheticEvent } from "react";
import { WIKI_EMBED_MARK, WIKILINK_REGEX } from "@/app/_consts/relations";
import { TAG_BOUNDARY, TAG_PATTERN } from "@/app/_utils/markdown/parse/tags";
import { currentOrigins, ITEM_LINK_SOURCE, parseItemHref } from "@/app/_utils/item-href-utils";
import { unescapeLabel } from "@/app/_utils/item-links";
import { outsideHref, startsUrl, urlEnd, URL_START_SOURCE } from "@/app/_utils/outside-links";
import { useAppMode } from "@/app/_providers/AppModeProvider";
import { TagLinkViewComponent } from "@/app/_components/FeatureComponents/Tags/TagLinkComponent";
import { InternalLinkComponent } from "@/app/_components/FeatureComponents/Notes/Parts/TipTap/CustomExtensions/InternalLinkComponent";
import { WikiLink } from "@/app/_components/FeatureComponents/Notes/Parts/WikiLink";

interface ChecklistItemTextProps {
  text: string;
  tagsEnabled?: boolean;
  compact?: boolean;
}

const TOKENS = new RegExp(
  `${ITEM_LINK_SOURCE}|${WIKILINK_REGEX.source}|${TAG_PATTERN.source}|(${URL_START_SOURCE})`,
  "giu",
);
const ROW_KEYS = new Set(["Enter", " "]);

const _hush = (event: SyntheticEvent) => event.stopPropagation();

const _hushRowKeys = (event: KeyboardEvent) => {
  if (ROW_KEYS.has(event.key)) event.stopPropagation();
};

const Inline = ({ children }: { children: ReactNode }) => (
  <span
    className="inline"
    onPointerDown={_hush}
    onMouseDown={_hush}
    onClick={_hush}
    onDoubleClick={_hush}
    onKeyDown={_hushRowKeys}
  >
    {children}
  </span>
);

const OutsideLink = ({ href, label }: { href: string; label: string }) => (
  <a href={href} draggable={false} className="item-link">
    {label}
  </a>
);

export const ChecklistItemText = ({
  text,
  tagsEnabled = false,
  compact = false,
}: ChecklistItemTextProps) => {
  const { appSettings } = useAppMode();
  const linksEnabled = appSettings?.editor?.enableBilateralLinks !== false;
  const parts: ReactNode[] = [];
  let last = 0;

  const tokens = new RegExp(TOKENS);
  let match: RegExpExecArray | null;

  while ((match = tokens.exec(text))) {
    const at = match.index;
    const [found, label, href, wikiTarget, wikiLabel, tag, bareUrl] = match;
    let whole = found;
    let piece: ReactNode = null;

    if (href !== undefined) {
      const target = parseItemHref(href, currentOrigins());
      const outside = text[at - 1] === WIKI_EMBED_MARK ? null : outsideHref(href);
      if (target && linksEnabled) {
        piece = (
          <InternalLinkComponent
            showCategory={!compact}
            node={{ attrs: { href, title: unescapeLabel(label || ""), type: target.type, uuid: target.uuid } }}
          />
        );
      } else if (!target && outside) {
        piece = <OutsideLink href={outside} label={unescapeLabel(label || "") || outside} />;
      }
    } else if (bareUrl !== undefined && startsUrl(text, at)) {
      whole = text.slice(at, urlEnd(text, at));
      tokens.lastIndex = at + whole.length;
      piece = outsideHref(whole) && <OutsideLink href={whole} label={whole} />;
    } else if (wikiTarget !== undefined && linksEnabled && text[at - 1] !== WIKI_EMBED_MARK) {
      piece = (
        <WikiLink
          target={wikiTarget.trim()}
          label={wikiLabel?.trim() || undefined}
          showCategory={!compact}
        />
      );
    } else if (tag !== undefined && tagsEnabled && (at === 0 || TAG_BOUNDARY.test(text[at - 1]))) {
      piece = <TagLinkViewComponent tag={tag} />;
    }

    if (!piece) continue;
    if (at > last) parts.push(text.slice(last, at));
    parts.push(
      <Inline key={at}>
        {piece}
      </Inline>,
    );
    last = at + whole.length;
    tokens.lastIndex = last;
  }

  if (last < text.length) parts.push(text.slice(last));
  return <>{parts.map((part, index) => <Fragment key={index}>{part}</Fragment>)}</>;
};
