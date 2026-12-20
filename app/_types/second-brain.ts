export enum SecondBrainNoteTypes {
  IDEA = "idea",
  CONCEPT = "concept",
  PROJECT = "project",
  PERSON = "person",
  DECISION = "decision",
  DAILY = "daily",
  REVIEW = "review",
  LOG = "log",
  SOURCE = "source",
  SYNTHESIS = "synthesis",
  CHALLENGE = "challenge",
  RECONCILIATION = "reconciliation",
  CONFIG = "second-brain-config",
  INDEX = "second-brain-index",
}

export type SecondBrainCaptureType =
  | SecondBrainNoteTypes.IDEA
  | SecondBrainNoteTypes.CONCEPT
  | SecondBrainNoteTypes.PROJECT
  | SecondBrainNoteTypes.PERSON
  | SecondBrainNoteTypes.DECISION;

export type SecondBrainCategoryType =
  | SecondBrainNoteTypes.IDEA
  | SecondBrainNoteTypes.CONCEPT
  | SecondBrainNoteTypes.PROJECT
  | SecondBrainNoteTypes.PERSON;

export interface SecondBrainNote {
  id?: string;
  uuid: string;
  title: string;
  category: string;
  content: string;
  tags: string[];
  extraMetadata?: Record<string, unknown>;
  createdAt: string;
  updatedAt: string;
  encrypted?: boolean;
}

export type SecondBrainOperationWarning = "log-not-updated" | "daily-not-updated";

export interface SecondBrainNoteSummary {
  uuid: string;
  title: string;
  category: string;
  type: string;
  tags: string[];
  updatedAt: string;
  warnings?: SecondBrainOperationWarning[];
}

export interface SecondBrainOverview {
  initialized: boolean;
  aiConfigured: boolean;
  total: number;
  countsByType: Record<string, number>;
  recent: SecondBrainNoteSummary[];
  daily: { uuid: string; title: string } | null;
  index: { uuid: string; title: string } | null;
  operatingManual: { uuid: string; title: string } | null;
  warnings?: SecondBrainOperationWarning[];
}

export interface SecondBrainAskResult {
  answer: string;
  sources: SecondBrainSearchHit[];
}

export interface SecondBrainInsightResult {
  note: SecondBrainNoteSummary;
  content: string;
  warnings?: SecondBrainOperationWarning[];
}

export interface SecondBrainCaptureInput {
  type: SecondBrainCaptureType;
  title: string;
  body: string;
  tags?: string;
}

export interface SecondBrainCaptureResult {
  note: SecondBrainNoteSummary;
  daily: { uuid: string; title: string } | null;
  warnings?: SecondBrainOperationWarning[];
}

export type SecondBrainHealthSeverity = "error" | "warning" | "info";

export interface SecondBrainHealthFinding {
  code: string;
  severity: SecondBrainHealthSeverity;
  messageKey: string;
  messageValues?: Record<string, string | number>;
  noteUuid?: string;
  noteTitle?: string;
  category?: string;
  target?: string;
}

export interface SecondBrainHealthSummary {
  scanned: number;
  errors: number;
  warnings: number;
  info: number;
  total: number;
}

export interface SecondBrainHealthReport {
  summary: SecondBrainHealthSummary;
  findings: SecondBrainHealthFinding[];
}

export interface SecondBrainSearchHit {
  uuid: string;
  title: string;
  category: string;
  type: string;
  excerpt: string;
  updatedAt: string;
}

export type SecondBrainHealthScope = "second-brain" | "all";

export interface SecondBrainSourceInput {
  url?: string;
  title?: string;
  text?: string;
}

export interface SecondBrainExport {
  version: number;
  exportedAt: string;
  owner: string;
  notes: SecondBrainNote[];
}
