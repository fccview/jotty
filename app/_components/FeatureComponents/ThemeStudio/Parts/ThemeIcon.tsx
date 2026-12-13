import { createElement } from "react";
import { themeIconOf } from "@/app/_consts/themes";

export const ThemeIcon = ({ name, className }: { name?: string; className?: string }) =>
  createElement(themeIconOf(name), { className });
