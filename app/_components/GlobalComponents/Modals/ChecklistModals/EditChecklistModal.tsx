"use client";

import { useState, useEffect } from "react";
import { useRouter } from "next/navigation";
import { viewList, updateList } from "@/app/_server/actions/checklist";
import { Button } from "@/app/_components/GlobalComponents/Buttons/Button";
import { CategoryTreeSelector } from "@/app/_components/GlobalComponents/Dropdowns/CategoryTreeSelector";
import { Modal } from "@/app/_components/GlobalComponents/Modals/Modal";
import { Category, Checklist } from "@/app/_types";
import { itemHref } from "@/app/_utils/global-utils";
import { ItemTypes, isKanbanType } from "@/app/_types/enums";
import { useAppMode } from "@/app/_providers/AppModeProvider";
import { Input } from "@/app/_components/GlobalComponents/FormElements/Input";
import { Toggle } from "@/app/_components/GlobalComponents/FormElements/Toggle";
import { cascades } from "@/app/_utils/checklist-utils";
import { useTranslations } from "next-intl";

interface EditChecklistModalProps {
  checklist: Checklist;
  categories: Category[];
  onClose: () => void;
  onUpdated: () => void;
  unarchive?: boolean;
}

export const EditChecklistModal = ({
  checklist: initialChecklist,
  categories,
  onClose,
  onUpdated,
  unarchive,
}: EditChecklistModalProps) => {
  const t = useTranslations();
  const router = useRouter();
  const { user } = useAppMode();
  const [title, setTitle] = useState(initialChecklist.title);
  const initialCategory = unarchive ? "" : initialChecklist.category || "";
  const [category, setCategory] = useState(initialCategory);
  const [isLoading, setIsLoading] = useState(false);
  const [checklist, setChecklist] = useState<Checklist>(initialChecklist);
  const [cascade, setCascade] = useState<boolean | null>(null);
  const [savedCascade, setSavedCascade] = useState<boolean | null>(null);
  const [isMissing, setIsMissing] = useState(false);

  const isOwner = Boolean(user?.username && user.username === checklist.owner);
  const showCascade = !unarchive && !isKanbanType(checklist.type);

  useEffect(() => {
    const fetchChecklist = async () => {
      if (!user?.username || !initialChecklist.uuid) return;

      const fetchedChecklist = await viewList(initialChecklist.uuid);

      if (!fetchedChecklist) {
        setIsMissing(true);
        return;
      }

      setChecklist(fetchedChecklist);
      setTitle(fetchedChecklist.title || initialChecklist.title || "");
      setCascade(cascades(fetchedChecklist));
      setSavedCascade(cascades(fetchedChecklist));

      if (!unarchive) {
        setCategory(fetchedChecklist.category || "");
      }
    };
    fetchChecklist();
  }, [initialChecklist, user?.username, unarchive]);

  if (isMissing) {
    return (
      <Modal isOpen={true} onClose={onClose} title={t("checklists.checklistNotFound")}>
        <p>{t("checklists.checklistNotFound")}</p>
      </Modal>
    );
  }

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!title.trim()) return;

    setIsLoading(true);
    const formData = new FormData();
    formData.append("title", title.trim());
    formData.append("unarchive", unarchive ? "true" : "false");
    if (showCascade && cascade !== null && cascade !== savedCascade) {
      formData.append("cascadeParents", String(cascade));
    }
    if (checklist.uuid) {
      formData.append("uuid", checklist.uuid);
    }

    if (isOwner) {
      formData.append("category", category || "");
    } else if (unarchive) {
      formData.append("category", category || "Uncategorized");
    }

    const result = await updateList(formData);
    setIsLoading(false);

    if (result.success && result.data) {
      if (!unarchive && result.data.uuid) {
        router.push(itemHref(ItemTypes.CHECKLIST, result.data.uuid), { scroll: false });
      }

      onUpdated();
    }
  };

  return (
    <Modal
      isOpen={true}
      onClose={onClose}
      title={unarchive ? t("checklists.unarchiveChecklist") : t("checklists.editChecklist")}
    >
      <form onSubmit={handleSubmit} className="space-y-6">
        <div className={unarchive ? "hidden" : ""}>
          <Input
            id="checklistName"
            name="checklistName"
            label={`${t("checklists.checklistName")} *`}
            type="text"
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            placeholder={t("checklists.enterChecklistName")}
            required
            disabled={isLoading || unarchive}
            autoFocus
          />
        </div>

        {unarchive && (
          <h3 className="text-lg font-bold text-foreground mb-2">{title}</h3>
        )}

        {isOwner && (
          <div>
            <label className="block text-md lg:text-sm font-medium text-foreground mb-2">{t('notes.category')}</label>
            <CategoryTreeSelector
              categories={categories}
              selectedCategory={category}
              onCategorySelect={setCategory}
              className="w-full"
              placeholder={t('common.selectCategory')}
              requireCreate
            />
          </div>
        )}

        {showCascade && (
          <div className="flex items-center justify-between gap-4">
            <div className="min-w-0">
              <label
                htmlFor="checklist-cascade-parents"
                className="block text-md lg:text-sm font-medium text-foreground"
              >
                {t("checklists.cascadeParents")}
              </label>
              <p className="mt-0.5 text-sm lg:text-xs text-muted-foreground">
                {t("checklists.cascadeParentsHint")}
              </p>
            </div>
            <Toggle
              id="checklist-cascade-parents"
              checked={cascade ?? false}
              onCheckedChange={setCascade}
              disabled={isLoading || cascade === null}
            />
          </div>
        )}

        <div className="flex gap-3 pt-4">
          <Button
            type="button"
            variant="outline"
            onClick={onClose}
            disabled={isLoading}
            className="flex-1"
          >{t('common.cancel')}</Button>
          <Button
            type="submit"
            disabled={isLoading || !title.trim()}
            className="flex-1"
          >
            {isLoading
              ? t("checklists.updating")
              : unarchive
                ? t("checklists.unarchiveChecklist")
                : t("checklists.updateChecklist")}
          </Button>
        </div>
      </form>
    </Modal>
  );
};
