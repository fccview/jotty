"use client";

import { CssEditor } from "@/app/_components/GlobalComponents/FormElements/CSSEditor";
import { Button } from "@/app/_components/GlobalComponents/Buttons/Button";
import { useStyling } from "@/app/_hooks/useStyling";
import { useBorderRadius } from "@/app/_hooks/useBorderRadius";
import { RadiusSlider } from "@/app/_components/GlobalComponents/FormElements/RadiusSlider";
import { EmojiManager } from "@/app/_components/FeatureComponents/Admin/Parts/EmojiManager";
import { CustomThemesSection } from "@/app/_components/FeatureComponents/Admin/Parts/CustomThemesSection";
import { FormWrapper } from "@/app/_components/GlobalComponents/FormElements/FormWrapper";
import { ConfirmModal } from "@/app/_components/GlobalComponents/Modals/ConfirmationModals/ConfirmModal";
import { Logo } from "@/app/_components/GlobalComponents/Layout/Logo/Logo";
import { useTranslations } from "next-intl";

export const StylingTab = () => {
  const t = useTranslations();
  const {
    css,
    isLoadingCss,
    isSavingCss,
    hasCssChanges,
    handleCssChange,
    handleSaveCss,
    isLeaving,
    leave,
    stay,
  } = useStyling();

  const {
    radius,
    isLoading: isLoadingRadius,
    isSaving: isSavingRadius,
    hasRadiusChanges,
    handleRadiusChange,
    handleResetRadius,
    handleSaveRadius,
  } = useBorderRadius();

  return (
    <div className="space-y-6">
      <div className="bg-card">
        <div className="space-y-6">
          <FormWrapper
            title={t("admin.customCSS")}
            action={
              <Button
                onClick={handleSaveCss}
                disabled={isSavingCss || !hasCssChanges || isLoadingCss}
                size="sm"
              >
                {isSavingCss ? <></> : t("admin.saveCSS")}
              </Button>
            }
          >
            <div className="w-full max-h-[600px] overflow-auto">
              {isLoadingCss ? (
                <div className="flex items-center justify-center p-8">
                  <Logo className="h-6 w-6 animate-pulse" />
                </div>
              ) : (
                <CssEditor value={css} onChange={handleCssChange} />
              )}
            </div>
            {hasCssChanges && (
              <p className="text-md lg:text-xs text-muted-foreground">
                {t("admin.unsavedCssChanges")}
              </p>
            )}
          </FormWrapper>

          <FormWrapper
            title={t("admin.borderRadius")}
            action={
              <div className="flex items-center gap-2">
                {hasRadiusChanges && (
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={handleResetRadius}
                    disabled={isSavingRadius}
                  >
                    {t("common.reset")}
                  </Button>
                )}
                <Button
                  onClick={handleSaveRadius}
                  disabled={isSavingRadius || !hasRadiusChanges || isLoadingRadius}
                  size="sm"
                >
                  {t("common.save")}
                </Button>
              </div>
            }
          >
            <RadiusSlider
              value={radius}
              onChange={handleRadiusChange}
              disabled={isLoadingRadius}
              withPreview
            />
            <p className="text-md lg:text-xs text-muted-foreground">
              {t("admin.borderRadiusDescription")}
            </p>
          </FormWrapper>

          <CustomThemesSection />

          <EmojiManager />
        </div>
      </div>

      <ConfirmModal
        isOpen={isLeaving}
        onClose={stay}
        onConfirm={leave}
        title={t("common.unsavedChanges")}
        message={t("admin.leaveUnsavedCss")}
        confirmText={t("themeStudio.discard")}
        variant="destructive"
      />
    </div>
  );
};
