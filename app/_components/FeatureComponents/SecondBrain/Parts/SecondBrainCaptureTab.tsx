"use client";

import { FormEvent, useState } from "react";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { ArrowRight01Icon, NoteAddIcon } from "hugeicons-react";
import { Input } from "@/app/_components/GlobalComponents/FormElements/Input";
import { Textarea } from "@/app/_components/GlobalComponents/FormElements/Textarea";
import { Dropdown, type DropdownOption } from "@/app/_components/GlobalComponents/Dropdowns/Dropdown";
import { Button } from "@/app/_components/GlobalComponents/Buttons/Button";
import { useToast } from "@/app/_providers/ToastProvider";
import { captureSecondBrain } from "@/app/_server/actions/second-brain";
import { SECOND_BRAIN_CAPTURE_TYPES } from "@/app/_consts/second-brain";
import { ItemTypes } from "@/app/_types/enums";
import { itemHref } from "@/app/_utils/global-utils";
import { SecondBrainNoteTypes, type SecondBrainCaptureType, type SecondBrainNoteSummary } from "@/app/_types/second-brain";
import { secondBrainWarningMessage } from "../warnings";

interface SecondBrainCaptureTabProps {
  onChanged: () => void;
}

export const SecondBrainCaptureTab = ({ onChanged }: SecondBrainCaptureTabProps) => {
  const t = useTranslations();
  const router = useRouter();
  const { showToast } = useToast();
  const [type, setType] = useState<SecondBrainCaptureType>(SecondBrainNoteTypes.IDEA);
  const [title, setTitle] = useState("");
  const [tags, setTags] = useState("");
  const [body, setBody] = useState("");
  const [isSaving, setIsSaving] = useState(false);
  const [lastSaved, setLastSaved] = useState<SecondBrainNoteSummary | null>(null);

  const typeOptions: DropdownOption[] = SECOND_BRAIN_CAPTURE_TYPES.map((option) => ({
    id: option,
    name: t(`secondBrain.types.${option}`),
  }));

  const handleSubmit = async (event: FormEvent) => {
    event.preventDefault();
    if (!title.trim() || !body.trim() || isSaving) return;

    setIsSaving(true);
    try {
      const result = await captureSecondBrain({ type, title, body, tags });
      if (!result.success || !result.data) {
        showToast({
          type: "error",
          title: t("common.error"),
          message: result.error || t("secondBrain.errors.failed"),
        });
        return;
      }
      setLastSaved(result.data.note);
      setTitle("");
      setTags("");
      setBody("");
      const warning = secondBrainWarningMessage(result.data.warnings, t);
      showToast(
        warning
          ? {
              type: "info",
              title: t("common.warning"),
              message: warning,
            }
          : {
              type: "success",
              title: t("common.success"),
              message: t("secondBrain.capture.success", { category: result.data.note.category }),
            },
      );
      onChanged();
    } catch (error) {
      console.error("Second Brain capture failed:", error);
      showToast({ type: "error", title: t("common.error"), message: t("secondBrain.errors.failed") });
    } finally {
      setIsSaving(false);
    }
  };

  return (
    <div className="space-y-5">
      <div>
        <h3 className="text-lg font-semibold text-foreground">{t("secondBrain.capture.title")}</h3>
        <p className="mt-1 text-md lg:text-sm text-muted-foreground">
          {t("secondBrain.capture.description")}
        </p>
      </div>

      <form onSubmit={handleSubmit} className="space-y-4">
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
          <Input
            id="secondBrainCaptureTitle"
            name="title"
            type="text"
            label={t("secondBrain.capture.noteTitle")}
            placeholder={t("secondBrain.capture.titlePlaceholder")}
            value={title}
            disabled={isSaving}
            onChange={(event) => setTitle(event.target.value)}
            maxLength={180}
            required
          />
          <div className="space-y-2 w-full">
            <label className="text-md lg:text-sm font-medium leading-none text-foreground">
              {t("secondBrain.capture.type")}
            </label>
            <Dropdown
              value={type}
              options={typeOptions}
              disabled={isSaving}
              onChange={(value) => setType(value as SecondBrainCaptureType)}
            />
          </div>
        </div>

        <Input
          id="secondBrainCaptureTags"
          name="tags"
          type="text"
          label={t("secondBrain.capture.tags")}
          placeholder={t("secondBrain.capture.tagsPlaceholder")}
          value={tags}
          disabled={isSaving}
          onChange={(event) => setTags(event.target.value)}
        />

        <Textarea
          id="secondBrainCaptureBody"
          name="body"
          label={t("secondBrain.capture.body")}
          placeholder={t("secondBrain.capture.bodyPlaceholder")}
          value={body}
          disabled={isSaving}
          onChange={(event) => setBody(event.target.value)}
          rows={8}
          minHeight="12rem"
          required
        />

        <div className="flex flex-wrap items-center gap-3">
          <Button type="submit" size="sm" disabled={isSaving || !title.trim() || !body.trim()}>
            <NoteAddIcon className="h-4 w-4" />
            {isSaving ? t("secondBrain.capture.saving") : t("secondBrain.capture.submit")}
          </Button>
        </div>
      </form>

      {lastSaved && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-jotty border border-primary/20 bg-primary/5 p-4">
          <div>
            <p className="text-md lg:text-sm font-medium text-foreground">{lastSaved.title}</p>
            <p className="text-xs text-muted-foreground">{lastSaved.category}</p>
          </div>
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => router.push(itemHref(ItemTypes.NOTE, lastSaved.uuid))}
          >
            {t("secondBrain.capture.viewNote")}
            <ArrowRight01Icon className="h-4 w-4" />
          </Button>
        </div>
      )}
    </div>
  );
};
