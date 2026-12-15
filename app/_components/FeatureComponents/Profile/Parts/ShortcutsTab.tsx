"use client";

import { useMemo, useState } from "react";
import { useTranslations } from "next-intl";
import { Button } from "@/app/_components/GlobalComponents/Buttons/Button";
import { FormWrapper } from "@/app/_components/GlobalComponents/FormElements/FormWrapper";
import { SHORTCUT_GROUPS, SHORTCUTS } from "@/app/_consts/shortcuts";
import {
  ComboVerdict,
  ShortcutId,
  ShortcutModifier,
  ShortcutRefusal,
} from "@/app/_types/shortcuts";
import { usePreferenceSettings } from "@/app/_hooks/settings/usePreferenceSettings";
import { useIsMac } from "@/app/_hooks/useShortcutBindings";
import {
  bindingsOf,
  clashOf,
  modifierName,
  usableOverrides,
  verdictOf,
  withBinding,
} from "@/app/_utils/shortcut-utils";
import { ShortcutRow } from "./ShortcutRow";

const SHORTCUT_IDS = Object.values(ShortcutId);

export const ShortcutsTab = () => {
  const t = useTranslations();
  const isMac = useIsMac();
  const { current, change } = usePreferenceSettings();
  const [refusals, setRefusals] = useState<Partial<Record<ShortcutId, string>>>({});
  const overrides = useMemo(() => usableOverrides(current.shortcuts), [current.shortcuts]);
  const bindings = useMemo(() => bindingsOf(overrides), [overrides]);

  const refusalMessage = ({ reason, takenBy }: ComboVerdict) => {
    if (reason === ShortcutRefusal.TAKEN && takenBy) {
      return t("shortcuts.refusals.taken", { action: t(SHORTCUTS[takenBy].labelKey) });
    }
    if (reason === ShortcutRefusal.NO_MODIFIER) {
      return t("shortcuts.refusals.noModifier", {
        mod: modifierName(ShortcutModifier.MOD, isMac),
      });
    }
    return t(`shortcuts.refusals.${reason}`);
  };

  const bind = (id: ShortcutId, combo: string | null) => {
    const takenBy = clashOf(id, SHORTCUTS[id].combo, bindings);
    const verdict = combo
      ? verdictOf(id, combo, bindings)
      : takenBy && { reason: ShortcutRefusal.TAKEN, takenBy };
    setRefusals((prev) => ({ ...prev, [id]: verdict ? refusalMessage(verdict) : undefined }));
    if (verdict) return;
    change("shortcuts", withBinding(overrides, id, combo));
  };

  const resetAll = () => {
    setRefusals({});
    change("shortcuts", null);
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <p className="max-w-2xl text-md lg:text-sm text-muted-foreground">{t("shortcuts.intro")}</p>
        <Button variant="outline" size="sm" onClick={resetAll} disabled={Object.keys(overrides).length === 0}>
          {t("common.resetAll")}
        </Button>
      </div>

      {SHORTCUT_GROUPS.map(({ titleKey, scopes }) => (
        <FormWrapper key={titleKey} title={t(titleKey)} collapsible>
          <div className="space-y-4">
            {SHORTCUT_IDS.filter((id) => scopes.includes(SHORTCUTS[id].scope)).map((id) => (
              <ShortcutRow
                key={id}
                inputId={`shortcut-${id}`}
                label={t(SHORTCUTS[id].labelKey)}
                combo={bindings[id]}
                isMac={isMac}
                isChanged={bindings[id] !== SHORTCUTS[id].combo}
                refusal={refusals[id]}
                onPick={(combo) => bind(id, combo)}
                onReset={() => bind(id, null)}
              />
            ))}
          </div>
        </FormWrapper>
      ))}
    </div>
  );
};
