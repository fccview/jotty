import type { Element, Root } from "hast";
import { SKIP, visit } from "unist-util-visit";

const HANDLER_PROP = /^on/i;
const LINK_TARGET = /href\s*$/i;
const TAG_OPENER = /<(?=[a-z\/]|$)/gi;
const CSS_LESS_THAN = "\\3c ";
const TARGET_PROP = "attributename";
const ANIMATIONS = new Set(["animate", "set", "animatemotion", "animatetransform"]);

const retargetsLink = ({ tagName, properties }: Element) =>
  ANIMATIONS.has(tagName.toLowerCase()) &&
  Object.entries(properties).some(
    ([name, value]) => name.toLowerCase() === TARGET_PROP && LINK_TARGET.test(String(value)),
  );

const tameStyle = (style: Element) => {
  const css = style.children.map((child) => (child.type === "text" ? child.value : "")).join("");
  style.children = [{ type: "text", value: css.replace(TAG_OPENER, CSS_LESS_THAN) }];
};

export const rehypeDefuse = () => (tree: Root) => {
  visit(tree, "element", (node, index, parent) => {
    if (parent && index !== undefined && retargetsLink(node)) {
      parent.children.splice(index, 1);
      return [SKIP, index];
    }
    Object.keys(node.properties)
      .filter((name) => HANDLER_PROP.test(name))
      .forEach((name) => delete node.properties[name]);
    if (node.tagName === "style" && node.children.length) tameStyle(node);
  });
};
