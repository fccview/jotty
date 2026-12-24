import { describe, it, expect, vi } from "vitest";

vi.unmock("unified");
vi.unmock("unist-util-visit");

vi.mock("next-intl", () => ({ useTranslations: () => (key: string) => key }));
vi.mock("@/app/_providers/AppModeProvider", () => ({ useAppMode: () => ({ user: null }) }));
vi.mock("@/app/_providers/ToastProvider", () => ({ useToast: () => ({ showToast: vi.fn() }) }));

import { renderToString } from "react-dom/server";
import { parse, type DefaultTreeAdapterTypes } from "parse5";
import { UnifiedMarkdownRenderer } from "@/app/_components/FeatureComponents/Notes/Parts/UnifiedMarkdownRenderer";
import { DiagramKind, writeDiagramComment } from "@/app/_utils/markdown/diagram-comment";

const HANDLER = /^on/i;
const SCRIPT_URL = /^\s*javascript:(?!throw new Error)/i;
const SMIL = new Set(["animate", "set", "animatemotion", "animatetransform"]);
const LINKING_TAGS = new Set(["a", "area", "form", "button", "input", "mi"]);

const render = (content: string) =>
  renderToString(<UnifiedMarkdownRenderer content={content} showStats={false} />);

const liveParts = (html: string): string[] => {
  const hits: string[] = [];
  const walk = (node: DefaultTreeAdapterTypes.Node) => {
    if ("tagName" in node) {
      const tag = node.tagName.toLowerCase();
      if (tag === "script") hits.push(tag);
      node.attrs.forEach(({ name, value }) => {
        if (HANDLER.test(name)) hits.push(`${tag}[${name}]`);
        if (LINKING_TAGS.has(tag) && SCRIPT_URL.test(value)) hits.push(`${tag}[${name}=url]`);
        if (SMIL.has(tag) && name.toLowerCase() === "attributename" && /href\s*$/i.test(value)) hits.push(`${tag}->href`);
      });
    }
    if ("childNodes" in node) node.childNodes.forEach(walk);
    if ("content" in node) walk(node.content);
  };
  walk(parse(html));
  return hits;
};

const INERT: [string, string][] = [
  ["made up element", `<x-a onanimationstart="go()">h</x-a>`],
  ["plain element", `<p onclick="go()">h</p>`],
  ["upper case attribute", `<div ONMOUSEOVER="go()">h</div>`],
  ["template", `<template><p onclick="go()">x</p></template>`],
  ["animated link", `<svg><a><animate attributeName="href" values="javascript:go()"></animate><text>x</text></a></svg>`],
  ["set xlink", `<svg><a href="#"><set attributeName="xlink:href" to="javascript:go()"></set><text>x</text></a></svg>`],
  ["set spaced", `<svg><a href="#"><set attributeName=" HREF " to="javascript:go()"></set><text>x</text></a></svg>`],
  ["xlink", `<svg><a xlink:href="javascript:go()"><text>x</text></a></svg>`],
  ["made up href", `<x-a href="javascript:go()">x</x-a>`],
  ["math href", `<math><mi href="javascript:go()">x</mi></math>`],
  ["svg style", `<svg><style>&lt;img src=x onerror=go()&gt;</style></svg>`],
  ["math style", `<math><style>&lt;img src=x onerror=go()&gt;</style></math>`],
  ["html style", `<style>&lt;img src=x onerror=go()&gt;</style>`],
  ["noscript style", `<noscript><style></noscript><img src=x onerror=go()></style></noscript>`],
  ["nested svg style", `<svg><foreignObject><div><svg><style>&lt;img src=x onerror=go()&gt;</style></svg></div></foreignObject></svg>`],
  ["cdata style", `<svg><style><![CDATA[<img src=x onerror=go()>]]></style></svg>`],
  ["title style", `<svg><title><style>&lt;img src=x onerror=go()&gt;</style></title></svg>`],
  ["desc style", `<svg><desc><style></desc></svg><img src=x onerror=go()></style></desc></svg>`],
  ["hoisted style", `<svg><style href="a" precedence="b">&lt;/style&gt;&lt;img src=x onerror=go()&gt;</style></svg>`],
  ["split style", `<svg><style>&lt;<!---->img src=x onerror=go()&gt;</style></svg>`],
  [
    "glued styles",
    `<style href="a" precedence="p"><</style>\n<style href="b" precedence="p">/style><</style>\n<style href="c" precedence="p">img src=x onerror=go()></style>`,
  ],
  ["paragraph break out", `<svg></p><style>&lt;img src=x onerror=go()&gt;</style></svg>`],
];

const KEPT: [string, string, string[]][] = [
  ["inline tags", `<kbd class="k">a</kbd> <mark style="background-color: red">b</mark> <sub>c</sub> <sup>d</sup> <u>e</u> <abbr title="t">f</abbr>`, [`<kbd class="k">a</kbd>`, `<mark style="background-color:red">b</mark>`, "<sub>c</sub>", "<sup>d</sup>", "<u>e</u>", `<abbr title="t"`]],
  ["details", `<details open><summary>s</summary>x</details>`, [`<details open=""><summary>s</summary>x</details>`]],
  ["styled boxes", `<div style="width: 10px"><span style="color: red; font-family: serif">r</span></div>`, [`<div style="width:10px"><span style="color:red;font-family:serif">r</span></div>`]],
  ["media", `<img src="/a.png" alt="a" width="10" height="20">\n\n<video src="/a.mp4"></video>\n\n<a href="https://example.com" title="t">l</a><br>`, [`<img src="/a.png" alt="a" width="10" height="20"/>`, `<video src="/a.mp4"></video>`, `<a href="https://example.com" title="t">l</a>`, "<br/>"]],
  ["table", `<table style="min-width: 75px"><colgroup><col style="min-width: 25px"></colgroup><tbody><tr><th colspan="2">h</th></tr><tr><td rowspan="1">d</td></tr></tbody></table>`, [`<table style="min-width:75px">`, `<col style="min-width:25px"/>`, `<th colSpan="2">h</th>`, `<td rowSpan="1">d</td>`]],
  ["drawing", `<svg viewBox="0 0 9 9"><style>.a{fill:red}</style><circle class="a" r="3"><animate attributeName="r" values="1;3" dur="1s"></animate></circle></svg>`, [`<svg viewBox="0 0 9 9">`, "<style>.a{fill:red}</style>", `<animate attributeName="r" values="1;3" dur="1s">`]],
  ["plain css", `<style><!-- .a > b { color: red } @media (width < 600px) { .a { content: "<" } } --></style>`, [`<style><!-- .a > b { color: red } @media (width < 600px) { .a { content: "<" } } --></style>`]],
  ["blank first line in code", "```text\n\nfirst\n```", ["\nfirst"]],
  ["mermaid fence", "```mermaid\ngraph TD; A-->B\n```", ["mermaid"]],
];

describe("html typed into notes", () => {
  it.each(INERT)("shows %s as content only", (_name, markdown) => {
    expect(liveParts(render(markdown))).toEqual([]);
  });

  it.each(KEPT)("keeps %s", (_name, markdown, expected) => {
    const html = render(markdown);

    expected.forEach((piece) => expect(html).toContain(piece));
  });

  it("keeps drawings stored in comments", () => {
    const svgData = `<svg xmlns="http://www.w3.org/2000/svg"></svg>`;
    const html = [DiagramKind.Drawio, DiagramKind.Excalidraw].map((kind) =>
      render(writeDiagramComment(kind, { svgData, diagramData: "d" })),
    );

    html.forEach((view) => expect(view).toContain("data-svg-frame"));
  });
});
