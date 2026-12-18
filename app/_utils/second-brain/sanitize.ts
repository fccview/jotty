export const defangMarkdownImages = (value: string): string =>
  value.replace(/!\[/g, "!\\[");
