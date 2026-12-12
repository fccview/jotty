import { useState, useEffect } from "react";
import { useToast } from "@/app/_providers/ToastProvider";
import { useTranslations } from "next-intl";
import { loadCustomCSS, saveCustomCSS } from "@/app/_server/actions/config";
import { useNavigationGuard } from "@/app/_providers/NavigationGuardProvider";

export const useStyling = () => {
  const { showToast } = useToast();
  const t = useTranslations();
  const {
    registerNavigationGuard,
    unregisterNavigationGuard,
    executePendingNavigation,
    clearPendingNavigation,
  } = useNavigationGuard();

  const [css, setCss] = useState("");
  const [isLoadingCss, setIsLoadingCss] = useState(true);
  const [isSavingCss, setIsSavingCss] = useState(false);
  const [hasCssChanges, setHasCssChanges] = useState(false);
  const [isLeaving, setIsLeaving] = useState(false);

  useEffect(() => {
    const loadCss = async () => {
      try {
        const result = await loadCustomCSS();
        if (result.success) {
          setCss(result.data || "");
        } else {
          showToast({
            type: "error",
            title: t("errors.loadError"),
            message: result.error || t("errors.failedToLoadCustomCSS"),
          });
        }
      } catch (error) {
        console.error("Failed to load custom CSS:", error);
        showToast({
          type: "error",
          title: t("errors.loadError"),
          message: t("errors.couldNotLoadCustomCSS"),
        });
      } finally {
        setIsLoadingCss(false);
      }
    };

    loadCss();
  }, [showToast]);

  useEffect(() => {
    if (!hasCssChanges) return;
    registerNavigationGuard(() => {
      setIsLeaving(true);
      return false;
    });
    return () => unregisterNavigationGuard();
  }, [hasCssChanges, registerNavigationGuard, unregisterNavigationGuard]);

  const leave = () => {
    setIsLeaving(false);
    executePendingNavigation();
  };

  const stay = () => {
    setIsLeaving(false);
    clearPendingNavigation();
  };

  const handleCssChange = (newCss: string) => {
    setCss(newCss);
    setHasCssChanges(true);
  };

  const handleSaveCss = async () => {
    setIsSavingCss(true);
    try {
      const result = await saveCustomCSS(css);
      if (result.success) {
        showToast({
          type: "success",
          title: t("common.success"),
          message: t("errors.customCSSSavedSuccessfully"),
        });
        setHasCssChanges(false);
        window.dispatchEvent(new CustomEvent("css-updated"));
      } else {
        throw new Error(result.error || "Failed to save CSS");
      }
    } catch (error) {
      console.error("Failed to save custom CSS:", error);
      showToast({
        type: "error",
        title: t("errors.saveError"),
        message:
          error instanceof Error ? error.message : t("errors.anUnknownErrorOccurred"),
      });
    } finally {
      setIsSavingCss(false);
    }
  };

  return {
    css,
    isLoadingCss,
    isSavingCss,
    hasCssChanges,
    handleCssChange,
    handleSaveCss,
    isLeaving,
    leave,
    stay,
  };
};
