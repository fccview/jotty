"use client";

import { HelpCircleIcon } from "hugeicons-react";
import { NavigationGlobalIcon } from "./NavigationGlobalIcon";
import { useShortcuts } from "@/app/_hooks/useShortcuts";
import { ShortcutId } from "@/app/_consts/shortcuts";
import { useRouter } from "next/navigation";
import { useNavigationGuard } from "@/app/_providers/NavigationGuardProvider";

const HOWTO_SHORTCUTS_PATH = "/howto/shortcuts";

export const NavigationHelpIcon = () => {
  const router = useRouter();
  const { checkNavigation } = useNavigationGuard();

  const openHowto = () =>
    checkNavigation(() => router.push(HOWTO_SHORTCUTS_PATH));

  useShortcuts([
    {
      id: ShortcutId.OPEN_HOWTO,
      handler: openHowto,
    },
  ]);

  return (
    <NavigationGlobalIcon
      icon={<HelpCircleIcon className="h-5 w-5" />}
      onClick={openHowto}
    />
  );
};
