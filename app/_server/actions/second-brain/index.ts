"use server";

import { getCurrentUser } from "@/app/_server/actions/users";
import { getTranslations } from "next-intl/server";
import type { Result } from "@/app/_types";
import type {
  SecondBrainAskResult,
  SecondBrainCaptureInput,
  SecondBrainCaptureResult,
  SecondBrainExport,
  SecondBrainHealthReport,
  SecondBrainHealthScope,
  SecondBrainInsightResult,
  SecondBrainNoteSummary,
  SecondBrainOverview,
  SecondBrainSearchHit,
  SecondBrainSourceInput,
} from "@/app/_types/second-brain";
import { SecondBrainAiNotConfiguredError } from "@/app/_utils/second-brain/ai";
import * as secondBrain from "./service";

const _failure = async (error: unknown, label: string): Promise<{ success: false; error: string }> => {
  const t = await getTranslations("secondBrain");
  console.error(`Second Brain ${label} failed:`, error);
  if (error instanceof SecondBrainAiNotConfiguredError) {
    return { success: false, error: t("errors.aiNotConfigured") };
  }
  return { success: false, error: t("errors.failed") };
};

export const getSecondBrainOverview = async (): Promise<Result<SecondBrainOverview>> => {
  const actor = await getCurrentUser();
  if (!actor?.username) return { success: false, error: "Not authenticated" };
  try {
    return { success: true, data: await secondBrain.overview(actor) };
  } catch (error) {
    return _failure(error, "overview");
  }
};

export const initializeSecondBrain = async (): Promise<Result<SecondBrainOverview>> => {
  const actor = await getCurrentUser();
  if (!actor?.username) return { success: false, error: "Not authenticated" };
  try {
    return { success: true, data: await secondBrain.initialize(actor) };
  } catch (error) {
    return _failure(error, "init");
  }
};

export const captureSecondBrain = async (
  input: SecondBrainCaptureInput,
): Promise<Result<SecondBrainCaptureResult>> => {
  const actor = await getCurrentUser();
  if (!actor?.username) return { success: false, error: "Not authenticated" };
  try {
    return { success: true, data: await secondBrain.capture(actor, input) };
  } catch (error) {
    return _failure(error, "capture");
  }
};

export const openSecondBrainDaily = async (): Promise<
  Result<{ uuid: string; title: string; category: string }>
> => {
  const actor = await getCurrentUser();
  if (!actor?.username) return { success: false, error: "Not authenticated" };
  try {
    const note = await secondBrain.openDaily(actor);
    return {
      success: true,
      data: { uuid: note.uuid, title: note.title, category: note.category || "" },
    };
  } catch (error) {
    return _failure(error, "daily");
  }
};

export const findSecondBrain = async (
  query: string,
): Promise<Result<SecondBrainSearchHit[]>> => {
  const actor = await getCurrentUser();
  if (!actor?.username) return { success: false, error: "Not authenticated" };
  try {
    return { success: true, data: await secondBrain.find(actor, query) };
  } catch (error) {
    return _failure(error, "find");
  }
};

export const scanSecondBrainHealth = async (
  scope: SecondBrainHealthScope,
): Promise<Result<SecondBrainHealthReport>> => {
  const actor = await getCurrentUser();
  if (!actor?.username) return { success: false, error: "Not authenticated" };
  try {
    return { success: true, data: await secondBrain.health(actor, scope) };
  } catch (error) {
    return _failure(error, "health");
  }
};

export const generateSecondBrainIndex = async (): Promise<Result<SecondBrainNoteSummary>> => {
  const actor = await getCurrentUser();
  if (!actor?.username) return { success: false, error: "Not authenticated" };
  try {
    return { success: true, data: await secondBrain.generateIndex(actor) };
  } catch (error) {
    return _failure(error, "index");
  }
};

export const createSecondBrainReview = async (
  days: number,
): Promise<Result<SecondBrainNoteSummary>> => {
  const actor = await getCurrentUser();
  if (!actor?.username) return { success: false, error: "Not authenticated" };
  try {
    return { success: true, data: await secondBrain.createReview(actor, days) };
  } catch (error) {
    return _failure(error, "review");
  }
};

export const ingestSecondBrainSource = async (
  input: SecondBrainSourceInput,
): Promise<Result<SecondBrainNoteSummary>> => {
  const actor = await getCurrentUser();
  if (!actor?.username) return { success: false, error: "Not authenticated" };
  try {
    return { success: true, data: await secondBrain.ingestSource(actor, input) };
  } catch (error) {
    return _failure(error, "ingest");
  }
};

export const askSecondBrain = async (
  question: string,
): Promise<Result<SecondBrainAskResult>> => {
  const actor = await getCurrentUser();
  if (!actor?.username) return { success: false, error: "Not authenticated" };
  try {
    return { success: true, data: await secondBrain.ask(actor, question) };
  } catch (error) {
    return _failure(error, "ask");
  }
};

export const synthesizeSecondBrain = async (
  topic = "",
): Promise<Result<SecondBrainInsightResult>> => {
  const actor = await getCurrentUser();
  if (!actor?.username) return { success: false, error: "Not authenticated" };
  try {
    return { success: true, data: await secondBrain.synthesize(actor, topic) };
  } catch (error) {
    return _failure(error, "synthesize");
  }
};

export const challengeSecondBrain = async (
  idea: string,
): Promise<Result<SecondBrainInsightResult>> => {
  const actor = await getCurrentUser();
  if (!actor?.username) return { success: false, error: "Not authenticated" };
  try {
    return { success: true, data: await secondBrain.challenge(actor, idea) };
  } catch (error) {
    return _failure(error, "challenge");
  }
};

export const reconcileSecondBrain = async (
  topic = "",
): Promise<Result<SecondBrainInsightResult>> => {
  const actor = await getCurrentUser();
  if (!actor?.username) return { success: false, error: "Not authenticated" };
  try {
    return { success: true, data: await secondBrain.reconcile(actor, topic) };
  } catch (error) {
    return _failure(error, "reconcile");
  }
};

export const exportSecondBrain = async (): Promise<Result<SecondBrainExport>> => {
  const actor = await getCurrentUser();
  if (!actor?.username) return { success: false, error: "Not authenticated" };
  try {
    return { success: true, data: await secondBrain.exportAll(actor) };
  } catch (error) {
    return _failure(error, "export");
  }
};
