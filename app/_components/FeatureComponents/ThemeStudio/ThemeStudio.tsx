"use client";

import { useEffect, useState } from "react";
import { usePathname } from "next/navigation";
import { useTranslations } from "next-intl";
import { MinusSignIcon } from "hugeicons-react";
import { useAppMode } from "@/app/_providers/AppModeProvider";
import { PUBLIC_ROUTE_PREFIX } from "@/app/_consts/sharing";
import { StudioDock, TOKEN_GROUPS } from "@/app/_consts/theme-studio";
import { useThemeStudio } from "@/app/_utils/theme-studio-store";
import { useStudioCanvas } from "@/app/_hooks/theme-studio/useStudioCanvas";
import { useStudioSave } from "@/app/_hooks/theme-studio/useStudioSave";
import { ConfirmModal } from "@/app/_components/GlobalComponents/Modals/ConfirmationModals/ConfirmModal";
import { Modal, ModalVariant, ModalWidth } from "@/app/_components/GlobalComponents/Modals/Modal";
import { StudioKicker } from "./Parts/StudioKicker";
import { StudioDetails } from "./Parts/StudioDetails";
import { StartFrom } from "./Parts/StartFrom";
import { SeedPalette } from "./Parts/SeedPalette";
import { ContrastSummary } from "./Parts/ContrastSummary";
import { TokenGroupSection } from "./Parts/TokenGroupSection";
import { StudioFooter } from "./Parts/StudioFooter";
import { StudioMinimised } from "./Parts/StudioMinimised";

const StudioSession = () => {
  const t = useTranslations();
  const dock = useThemeStudio((state) => state.dock);
  const name = useThemeStudio((state) => state.draft?.name);
  const setDock = useThemeStudio((state) => state.setDock);
  const end = useThemeStudio((state) => state.end);
  const { save, isSaving, isDirty, isNew } = useStudioSave();
  const [isLeaving, setIsLeaving] = useState(false);
  const canSave = isDirty || isNew;

  useStudioCanvas();

  const exit = () => (isDirty ? setIsLeaving(true) : end());

  return (
    <>
      <Modal
        isModeless
        isOpen={dock === StudioDock.DOCKED}
        onClose={() => setDock(StudioDock.FLOATING)}
        closeOnEscape={false}
        closeIcon={MinusSignIcon}
        closeLabel={t("themeStudio.minimise")}
        description={t("themeStudio.panelHint")}
        variant={ModalVariant.PANEL}
        width={ModalWidth.NARROW}
        kicker={<StudioKicker />}
        title={name || t("themeStudio.namePlaceholder")}
        footer={() => <StudioFooter isSaving={isSaving} canSave={canSave} onSave={save} onExit={exit} />}
        className="max-h-[60dvh]"
        flush
      >
        <StudioDetails />
        <SeedPalette />
        <StartFrom />
        <ContrastSummary />
        {TOKEN_GROUPS.map((group) => (
          <TokenGroupSection key={group} group={group} />
        ))}
      </Modal>

      {dock === StudioDock.FLOATING && (
        <StudioMinimised isSaving={isSaving} canSave={canSave} onSave={save} onExit={exit} />
      )}

      <ConfirmModal
        isOpen={isLeaving}
        onClose={() => setIsLeaving(false)}
        onConfirm={end}
        title={t("themeStudio.discardTitle")}
        message={t("themeStudio.discardMessage")}
        confirmText={t("themeStudio.discard")}
        variant="destructive"
      />
    </>
  );
};

export const ThemeStudio = () => {
  const { user } = useAppMode();
  const pathname = usePathname();
  const hasDraft = useThemeStudio((state) => Boolean(state.draft));
  const end = useThemeStudio((state) => state.end);
  const [isHydrated, setIsHydrated] = useState(false);
  const isAdmin = Boolean(user?.isAdmin);

  useEffect(() => {
    Promise.resolve(useThemeStudio.persist.rehydrate()).finally(() => setIsHydrated(true));
  }, []);

  useEffect(() => {
    if (isHydrated && hasDraft && !isAdmin) end();
  }, [isHydrated, hasDraft, isAdmin, end]);

  if (!isHydrated || !hasDraft || !isAdmin || pathname?.startsWith(PUBLIC_ROUTE_PREFIX)) return null;

  return <StudioSession />;
};
