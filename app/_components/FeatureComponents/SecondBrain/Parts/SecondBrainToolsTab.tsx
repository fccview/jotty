"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import {
  ArrowRight01Icon,
  Download01Icon,
  Link01Icon,
  RefreshIcon,
} from "hugeicons-react";
import { InfoCard } from "@/app/_components/GlobalComponents/Cards/InfoCard";
import { Button } from "@/app/_components/GlobalComponents/Buttons/Button";
import { Input } from "@/app/_components/GlobalComponents/FormElements/Input";
import { Textarea } from "@/app/_components/GlobalComponents/FormElements/Textarea";
import { Dropdown, type DropdownOption } from "@/app/_components/GlobalComponents/Dropdowns/Dropdown";
import { useToast } from "@/app/_providers/ToastProvider";
import {
  createSecondBrainReview,
  exportSecondBrain,
  generateSecondBrainIndex,
  ingestSecondBrainSource,
} from "@/app/_server/actions/second-brain";
import { ItemTypes } from "@/app/_types/enums";
import { itemHref } from "@/app/_utils/global-utils";
import type { SecondBrainNoteSummary, SecondBrainOperationWarning } from "@/app/_types/second-brain";
import { secondBrainWarningMessage } from "../warnings";

interface SecondBrainToolsTabProps {
  onChanged: () => void;
}

export const SecondBrainToolsTab = ({ onChanged }: SecondBrainToolsTabProps) => {
  const t = useTranslations();
  const router = useRouter();
  const { showToast } = useToast();
  const [working, setWorking] = useState<string | null>(null);
  const [days, setDays] = useState("7");
  const [url, setUrl] = useState("");
  const [sourceTitle, setSourceTitle] = useState("");
  const [sourceText, setSourceText] = useState("");
  const [lastNote, setLastNote] = useState<SecondBrainNoteSummary | null>(null);

  const dayOptions: DropdownOption[] = [
    { id: "7", name: t("secondBrain.tools.review7") },
    { id: "30", name: t("secondBrain.tools.review30") },
    { id: "90", name: t("secondBrain.tools.review90") },
  ];

  const reportError = (message?: string) => {
    showToast({
      type: "error",
      title: t("common.error"),
      message: message || t("secondBrain.errors.failed"),
    });
  };

  const reportSaved = (warnings?: SecondBrainOperationWarning[]) => {
    const warning = secondBrainWarningMessage(warnings, t);
    showToast(
      warning
        ? {
            type: "info",
            title: t("common.warning"),
            message: warning,
          }
        : { type: "success", title: t("common.success") },
    );
  };

  const makeIndex = async () => {
    setWorking("index");
    try {
      const result = await generateSecondBrainIndex();
      if (!result.success || !result.data) {
        reportError(result.error);
        return;
      }
      setLastNote(result.data);
      reportSaved(result.data.warnings);
      onChanged();
    } catch (error) {
      console.error("Second Brain index failed:", error);
      reportError();
    } finally {
      setWorking(null);
    }
  };

  const makeReview = async () => {
    setWorking("review");
    try {
      const result = await createSecondBrainReview(Number(days));
      if (!result.success || !result.data) {
        reportError(result.error);
        return;
      }
      setLastNote(result.data);
      reportSaved(result.data.warnings);
      onChanged();
    } catch (error) {
      console.error("Second Brain review failed:", error);
      reportError();
    } finally {
      setWorking(null);
    }
  };

  const ingest = async () => {
    if (!url.trim() && !sourceText.trim()) return;
    setWorking("ingest");
    try {
      const result = await ingestSecondBrainSource({
        url: url.trim() || undefined,
        title: sourceTitle.trim() || undefined,
        text: sourceText.trim() || undefined,
      });
      if (!result.success || !result.data) {
        reportError(result.error);
        return;
      }
      setLastNote(result.data);
      setUrl("");
      setSourceTitle("");
      setSourceText("");
      reportSaved(result.data.warnings);
      onChanged();
    } catch (error) {
      console.error("Second Brain ingest failed:", error);
      reportError();
    } finally {
      setWorking(null);
    }
  };

  const download = async () => {
    setWorking("export");
    try {
      const result = await exportSecondBrain();
      if (!result.success || !result.data) {
        reportError(result.error);
        return;
      }
      const blob = new Blob([JSON.stringify(result.data, null, 2)], { type: "application/json" });
      const href = URL.createObjectURL(blob);
      const anchor = document.createElement("a");
      anchor.href = href;
      anchor.download = `jotty-second-brain-${new Date().toISOString().slice(0, 10)}.json`;
      document.body.appendChild(anchor);
      anchor.click();
      anchor.remove();
      URL.revokeObjectURL(href);
      showToast({ type: "success", title: t("common.success") });
    } catch (error) {
      console.error("Second Brain export failed:", error);
      reportError();
    } finally {
      setWorking(null);
    }
  };

  const busy = working !== null;

  return (
    <div className="space-y-5">
      <div>
        <h3 className="text-lg font-semibold text-foreground">{t("secondBrain.tools.title")}</h3>
        <p className="mt-1 text-md lg:text-sm text-muted-foreground">
          {t("secondBrain.tools.description")}
        </p>
      </div>

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <InfoCard
          icon={<RefreshIcon className="h-5 w-5 text-primary" />}
          title={t("secondBrain.tools.indexTitle")}
        >
          <p>{t("secondBrain.tools.indexDescription")}</p>
          <Button className="mt-4" size="sm" onClick={makeIndex} disabled={busy}>
            {working === "index" ? t("secondBrain.tools.working") : t("secondBrain.tools.indexButton")}
          </Button>
        </InfoCard>

        <InfoCard
          icon={<RefreshIcon className="h-5 w-5 text-primary" />}
          title={t("secondBrain.tools.reviewTitle")}
        >
          <p>{t("secondBrain.tools.reviewDescription")}</p>
          <div className="mt-4 flex flex-col gap-3 sm:flex-row sm:items-end">
            <div className="w-full max-w-[200px] space-y-2">
              <label className="text-md lg:text-sm font-medium text-foreground">
                {t("secondBrain.tools.reviewDays")}
              </label>
              <Dropdown value={days} options={dayOptions} onChange={setDays} />
            </div>
            <Button size="sm" onClick={makeReview} disabled={busy}>
              {working === "review" ? t("secondBrain.tools.working") : t("secondBrain.tools.reviewButton")}
            </Button>
          </div>
        </InfoCard>

        <InfoCard
          icon={<Link01Icon className="h-5 w-5 text-primary" />}
          title={t("secondBrain.tools.ingestTitle")}
        >
          <p>{t("secondBrain.tools.ingestDescription")}</p>
          <div className="mt-4 space-y-3">
            <Input
              id="secondBrainIngestUrl"
              name="url"
              type="url"
              label={t("secondBrain.tools.url")}
              placeholder={t("secondBrain.tools.urlPlaceholder")}
              value={url}
              disabled={busy}
              onChange={(event) => setUrl(event.target.value)}
            />
            <Input
              id="secondBrainIngestTitle"
              name="sourceTitle"
              type="text"
              label={t("secondBrain.tools.sourceTitle")}
              placeholder={t("secondBrain.tools.sourceTitlePlaceholder")}
              value={sourceTitle}
              disabled={busy}
              onChange={(event) => setSourceTitle(event.target.value)}
            />
            <Textarea
              id="secondBrainIngestText"
              name="text"
              label={t("secondBrain.tools.text")}
              placeholder={t("secondBrain.tools.textPlaceholder")}
              value={sourceText}
              disabled={busy}
              onChange={(event) => setSourceText(event.target.value)}
              rows={4}
            />
            <Button size="sm" onClick={ingest} disabled={busy || (!url.trim() && !sourceText.trim())}>
              {working === "ingest" ? t("secondBrain.tools.working") : t("secondBrain.tools.ingestButton")}
            </Button>
          </div>
        </InfoCard>

        <InfoCard
          icon={<Download01Icon className="h-5 w-5 text-primary" />}
          title={t("secondBrain.tools.exportTitle")}
        >
          <p>{t("secondBrain.tools.exportDescription")}</p>
          <Button className="mt-4" size="sm" onClick={download} disabled={busy}>
            {working === "export" ? t("secondBrain.tools.working") : t("secondBrain.tools.exportButton")}
          </Button>
        </InfoCard>
      </div>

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
            {t("secondBrain.capture.viewNote")}
            <ArrowRight01Icon className="h-4 w-4" />
          </Button>
        </div>
      )}
    </div>
  );
};
