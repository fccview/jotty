const MAX_SLUG = 40;
const FALLBACK_SLUG = "theme";

const slugOf = (name: string): string =>
  name
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, MAX_SLUG)
    .replace(/-+$/g, "") || FALLBACK_SLUG;

export const themeIdFor = (name: string, taken: Set<string>): string => {
  const slug = slugOf(name);
  if (!taken.has(slug)) return slug;

  let suffix = 2;
  while (taken.has(`${slug}-${suffix}`)) suffix++;
  return `${slug}-${suffix}`;
};
