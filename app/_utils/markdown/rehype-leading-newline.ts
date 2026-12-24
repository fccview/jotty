import type { Root } from "hast";
import { visit } from "unist-util-visit";
import { isElement, isText } from "./parse/hast/types";

export const rehypeLeadingNewline = () => (tree: Root) => {
  visit(tree, "element", (node) => {
    if (node.tagName !== "pre") return;
    const code = node.children[0];
    const first = isElement(code, "code") ? code.children[0] : code;
    if (isText(first) && first.value.startsWith("\n")) first.value = `\n${first.value}`;
  });
};
