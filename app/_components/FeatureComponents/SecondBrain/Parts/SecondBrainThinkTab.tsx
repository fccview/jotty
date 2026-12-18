"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { ArrowRight01Icon, SparklesIcon } from "hugeicons-react";
import { InfoCard, InfoCardVariant } from "@/app/_components/GlobalComponents/Cards/InfoCard";
import { Button } from "@/app/_components/GlobalComponents/Buttons/Button";
import { Input } from "@/app/_components/GlobalComponents/FormElements/Input";
import { Textarea } from "@/app/_components/GlobalComponents/FormElements/Textarea";
import { useToast } from "@/app/_providers/ToastProvider";
import {
  askSecondBrain,
  challengeSecondBrain,
  reconcileSecondBrain,
  synthesizeSecondBrain,
} from "@/app/_server/actions/second-brain";
import { ItemTypes } from "@/app/_types/enums";
import { itemHref } from "@/app/_utils/global-utils";
import type {
  SecondBrainAskResult,
  SecondBrainNoteSummary,
} from "@/app/_types/second-brain";
import { secondBrainWarningMessage } from "../warnings";

interface SecondBrainThinkTabProps {
  aiConfigured: boolean;
  onChanged: () => void;
}

export const SecondBrainThinkTab = ({ aiConfigured, onChanged }: SecondBrainThinkTabProps) => {
  const t = useTranslations();
  const router = useRouter();
  const { showToast } = useToast();
  const [working, setWorking] = useState<string | null>(null);
  const [question, setQuestion] = useState("");
  const [answer, setAnswer] = useState<SecondBrainAskResult | null>(null);
  const [synthesisTopic, setSynthesisTopic] = useState("");
  const [challengeIdea, setChallengeIdea] = useState("");
  const [reconcileTopic, setReconcileTopic] = useState("");
  const [lastNote, setLastNote] = useState<SecondBrainNoteSummary | null>(null);

  const reportError = (message?: string) => {
    showToast({
      type: "error",
      title: t("common.error"),
      message: message || t("secondBrain.errors.failed"),
    });
  };

  const ask = async () => {
    if (!question.trim() || working) return;
    setWorking("ask");
    try {
      const result = await askSecondBrain(question);
      if (!result.success || !result.data) {
        reportError(result.error);
        return;
      }
      setAnswer(result.data);
    } catch (error) {
      console.error("Second Brain ask failed:", error);
      reportError();
    } finally {
      setWorking(null);
    }
  };

  const runInsight = async (
    key: "synthesize" | "challenge" | "reconcile",
    run: () => Promise<Awaited<ReturnType<typeof synthesizeSecondBrain>>>,
  ) => {
    if (working) return;
    setWorking(key);
    try {
      const result = await run();
      if (!result.success || !result.data) {
        reportError(result.error);
        return;
      }
      setLastNote(result.data.note);
      if (key === "synthesize") setSynthesisTopic("");
      if (key === "challenge") setChallengeIdea("");
      if (key === "reconcile") setReconcileTopic("");
      const warning = secondBrainWarningMessage(result.data.warnings, t);
      showToast(
        warning
          ? {
              type: "info",
              title: t("common.warning"),
              message: warning,
            }
          : { type: "success", title: t("common.success") },
      );
      onChanged();
    } catch (error) {
      console.error(`Second Brain ${key} failed:`, error);
      reportError();
    } finally {
      setWorking(null);
    }
  };

  if (!aiConfigured) {
    return (
      <InfoCard
        icon={<SparklesIcon className="h-5 w-5 text-primary" />}
        title={t("secondBrain.think.notConfiguredTitle")}
        variant={InfoCardVariant.WARNING}
      >
        <p>{t("secondBrain.think.notConfiguredDescription")}</p>
      </InfoCard>
    );
  }

  return (
    <div className="space-y-5">
      <div>
        <h3 className="text-lg font-semibold text-foreground">{t("secondBrain.think.title")}</h3>
        <p className="mt-1 text-md lg:text-sm text-muted-foreground">
          {t("secondBrain.think.description")}
        </p>
      </div>

      <InfoCard icon={<SparklesIcon className="h-5 w-5 text-primary" />} title={t("secondBrain.think.askTitle")}>
        <p>{t("secondBrain.think.askDescription")}</p>
        <div className="mt-4 space-y-3">
          <Input
            id="secondBrainAskQuestion"
            name="question"
            type="text"
            placeholder={t("secondBrain.think.askPlaceholder")}
            value={question}
            disabled={working !== null}
            onChange={(event) => setQuestion(event.target.value)}
          />
          <Button
            size="sm"
            onClick={ask}
            disabled={!question.trim() || working !== null}
          >
            {working === "ask" ? t("secondBrain.think.asking") : t("secondBrain.think.askButton")}
          </Button>
        </div>
      </InfoCard>

      {answer && (
        <div className="space-y-3 rounded-jotty border border-primary/20 bg-primary/5 p-4">
          <h4 className="text-md lg:text-sm font-semibold text-foreground">
            {t("secondBrain.think.answerTitle")}
          </h4>
          <div className="whitespace-pre-wrap text-md lg:text-sm text-foreground">{answer.answer}</div>
          {answer.sources.length > 0 && (
            <div>
              <p className="mb-2 text-xs font-medium uppercase text-muted-foreground">
                {t("secondBrain.think.sources")}
              </p>
              <div className="flex flex-wrap gap-2">
                {answer.sources.map((source) => (
                  <Button
                    key={source.uuid}
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() => router.push(itemHref(ItemTypes.NOTE, source.uuid))}
                  >
                    {source.title}
                  </Button>
                ))}
              </div>
            </div>
          )}
        </div>
      )}

      {lastNote && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-jotty border border-primary/20 bg-primary/5 p-4">
          <div>
            <p className="text-md lg:text-sm font-medium text-foreground">{lastNote.title}</p>
            <p className="text-xs text-muted-foreground">{lastNote.category}</p>
          </div>
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => router.push(itemHref(ItemTypes.NOTE, lastNote.uuid))}
          >
            {t("secondBrain.think.openNote")}
            <ArrowRight01Icon className="h-4 w-4" />
          </Button>
        </div>
      )}

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
        <InfoCard icon={<SparklesIcon className="h-5 w-5 text-primary" />} title={t("secondBrain.think.synthesizeTitle")}>
          <p>{t("secondBrain.think.synthesizeDescription")}</p>
          <div className="mt-4 space-y-3">
            <Input
              id="secondBrainSynthesisTopic"
              name="synthesisTopic"
              type="text"
              placeholder={t("secondBrain.think.synthesizePlaceholder")}
              value={synthesisTopic}
              disabled={working !== null}
              onChange={(event) => setSynthesisTopic(event.target.value)}
            />
            <Button
              size="sm"
              onClick={() => runInsight("synthesize", () => synthesizeSecondBrain(synthesisTopic))}
              disabled={working !== null}
            >
              {working === "synthesize" ? t("secondBrain.think.synthesizing") : t("secondBrain.think.synthesizeButton")}
            </Button>
          </div>
        </InfoCard>

        <InfoCard icon={<SparklesIcon className="h-5 w-5 text-primary" />} title={t("secondBrain.think.challengeTitle")}>
          <p>{t("secondBrain.think.challengeDescription")}</p>
          <div className="mt-4 space-y-3">
            <Textarea
              id="secondBrainChallengeIdea"
              name="challengeIdea"
              placeholder={t("secondBrain.think.challengePlaceholder")}
              value={challengeIdea}
              disabled={working !== null}
              onChange={(event) => setChallengeIdea(event.target.value)}
              rows={3}
            />
            <Button
              size="sm"
              onClick={() => runInsight("challenge", () => challengeSecondBrain(challengeIdea))}
              disabled={!challengeIdea.trim() || working !== null}
            >
              {working === "challenge" ? t("secondBrain.think.challenging") : t("secondBrain.think.challengeButton")}
            </Button>
          </div>
        </InfoCard>

        <InfoCard icon={<SparklesIcon className="h-5 w-5 text-primary" />} title={t("secondBrain.think.reconcileTitle")}>
          <p>{t("secondBrain.think.reconcileDescription")}</p>
          <div className="mt-4 space-y-3">
            <Input
              id="secondBrainReconcileTopic"
              name="reconcileTopic"
              type="text"
              placeholder={t("secondBrain.think.reconcilePlaceholder")}
              value={reconcileTopic}
              disabled={working !== null}
              onChange={(event) => setReconcileTopic(event.target.value)}
            />
            <Button
              size="sm"
              onClick={() => runInsight("reconcile", () => reconcileSecondBrain(reconcileTopic))}
              disabled={working !== null}
            >
              {working === "reconcile" ? t("secondBrain.think.reconciling") : t("secondBrain.think.reconcileButton")}
            </Button>
          </div>
        </InfoCard>
      </div>
    </div>
  );
};
