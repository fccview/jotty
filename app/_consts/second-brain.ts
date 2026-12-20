import {
  SecondBrainNoteTypes,
  type SecondBrainCaptureType,
  type SecondBrainCategoryType,
} from "@/app/_types/second-brain";

export const SECOND_BRAIN_PATH = "/second-brain";
export const SECOND_BRAIN_ROOT = "Second Brain";
export const SECOND_BRAIN_CATEGORY_ROOT = SECOND_BRAIN_ROOT;

export const SecondBrainFolders = {
  [SecondBrainNoteTypes.DAILY]: "Daily",
  [SecondBrainNoteTypes.IDEA]: "Ideas",
  [SecondBrainNoteTypes.PROJECT]: "Projects",
  [SecondBrainNoteTypes.PERSON]: "People",
  [SecondBrainNoteTypes.CONCEPT]: "Knowledge",
  [SecondBrainNoteTypes.DECISION]: "Decisions",
  [SecondBrainNoteTypes.REVIEW]: "Reviews",
  [SecondBrainNoteTypes.LOG]: "Logs",
  [SecondBrainNoteTypes.SOURCE]: "Sources",
  [SecondBrainNoteTypes.SYNTHESIS]: "Knowledge",
  [SecondBrainNoteTypes.CHALLENGE]: "Knowledge",
  [SecondBrainNoteTypes.RECONCILIATION]: "Knowledge",
  [SecondBrainNoteTypes.CONFIG]: "Meta",
  [SecondBrainNoteTypes.INDEX]: "Meta",
} as const;

export const SECOND_BRAIN_FOLDER_NAMES = [
  "Daily",
  "Ideas",
  "Projects",
  "People",
  "Knowledge",
  "Decisions",
  "Reviews",
  "Logs",
  "Sources",
  "Meta",
] as const;

export const secondBrainFolder = (type: SecondBrainNoteTypes): string =>
  `${SECOND_BRAIN_ROOT}/${SecondBrainFolders[type]}`;

export const secondBrainInRoot = (category?: string): boolean =>
  category === SECOND_BRAIN_ROOT || Boolean(category?.startsWith(`${SECOND_BRAIN_ROOT}/`));

export const SECOND_BRAIN_CAPTURE_TYPES: SecondBrainCaptureType[] = [
  SecondBrainNoteTypes.IDEA,
  SecondBrainNoteTypes.CONCEPT,
  SecondBrainNoteTypes.PROJECT,
  SecondBrainNoteTypes.PERSON,
  SecondBrainNoteTypes.DECISION,
];

export const SECOND_BRAIN_CATEGORY_TYPES: readonly SecondBrainCategoryType[] = [
  SecondBrainNoteTypes.IDEA,
  SecondBrainNoteTypes.PROJECT,
  SecondBrainNoteTypes.PERSON,
  SecondBrainNoteTypes.CONCEPT,
];

export const isSecondBrainCategoryType = (
  value: unknown,
): value is SecondBrainCategoryType =>
  typeof value === "string" &&
  (SECOND_BRAIN_CATEGORY_TYPES as readonly string[]).includes(value);

export const SECOND_BRAIN_CAPTURE_LABELS: Record<SecondBrainCaptureType, string> = {
  [SecondBrainNoteTypes.IDEA]: "Idea",
  [SecondBrainNoteTypes.CONCEPT]: "Knowledge",
  [SecondBrainNoteTypes.PROJECT]: "Project",
  [SecondBrainNoteTypes.PERSON]: "Person",
  [SecondBrainNoteTypes.DECISION]: "Decision",
};

export const SECOND_BRAIN_OPERATING_MANUAL_TITLE = "Operating Manual";
export const SECOND_BRAIN_INDEX_TITLE = "Index";
export const SECOND_BRAIN_CONFIG_TAG = "second-brain";

export const SECOND_BRAIN_PREAMBLE_HEADING = "For future agent";

export const SECOND_BRAIN_PREAMBLE_EXEMPT = new Set<string>([
  SecondBrainNoteTypes.SOURCE,
  SecondBrainNoteTypes.LOG,
  SecondBrainNoteTypes.CONFIG,
  SecondBrainNoteTypes.INDEX,
]);

export const SECOND_BRAIN_ORPHAN_EXEMPT = new Set<string>([
  SecondBrainNoteTypes.DAILY,
  SecondBrainNoteTypes.REVIEW,
  SecondBrainNoteTypes.LOG,
  SecondBrainNoteTypes.CONFIG,
  SecondBrainNoteTypes.INDEX,
]);

export const SECOND_BRAIN_CONTENT_TYPES = new Set<string>([
  SecondBrainNoteTypes.IDEA,
  SecondBrainNoteTypes.CONCEPT,
  SecondBrainNoteTypes.PROJECT,
  SecondBrainNoteTypes.PERSON,
  SecondBrainNoteTypes.DECISION,
  SecondBrainNoteTypes.SYNTHESIS,
  SecondBrainNoteTypes.CHALLENGE,
  SecondBrainNoteTypes.RECONCILIATION,
]);

export const SECOND_BRAIN_TEMPLATE_LEFTOVER = /\{\{[^}]+\}\}|<%[\s\S]+?%>/;
