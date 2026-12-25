import { UserDropdown } from "../../FeatureComponents/Navigation/Parts/UserDropdown";
import { AppName } from "./AppName";
import { DynamicLogo } from "./Logo/DynamicLogo";
import { useAppMode } from "@/app/_providers/AppModeProvider";
import { SanitisedUser } from "@/app/_types";
import { signOut } from "@/app/_utils/offline/sign-out";
import { useRouter } from "next/navigation";
import { Logout01Icon } from "hugeicons-react";
import { Button } from "../Buttons/Button";
import { useEffect, useRef, useState } from "react";
import { cn, handleScroll } from "@/app/_utils/global-utils";
import { useTranslations } from "next-intl";
import { ConnectionIndicator } from "@/app/_components/GlobalComponents/Indicators/ConnectionIndicator";
import { NotificationBell } from "../../FeatureComponents/Notifications/NotificationBell";
import { menuCeilingProps } from "@/app/_utils/menu-placement-utils";

interface MobileHeaderProps {
  user: SanitisedUser | null;
  onOpenSettings: () => void;
  currentLocale: string;
}

export const MobileHeader = ({
  user,
  onOpenSettings,
  currentLocale,
}: MobileHeaderProps) => {
  const { isRwMarkable } = useAppMode();
  const [isScrolled, setIsScrolled] = useState(true);
  const [scrollPos, setScrollPos] = useState(0);
  const lastScrollY = useRef(0);
  const router = useRouter();
  const t = useTranslations();

  useEffect(() => {
    const handleGlobalScroll = (e: Event) => {
      handleScroll(e, "jotty-scrollable-content", setIsScrolled, lastScrollY);
      setScrollPos(lastScrollY.current);
    };

    window.addEventListener("scroll", handleGlobalScroll, true);

    return () => {
      window.removeEventListener("scroll", handleGlobalScroll, true);
    };
  }, []);

  const handleLogout = async () => {
    await signOut();
    router.push("/auth/login");
  };

  const mobileHeaderClasses = cn(
    "w-full z-30 border-transparent border-b border-border -mt-20",
    `lg:hidden flex items-center justify-between w-full py-3 px-4 transition-all duration-300 ease-in-out`,
    scrollPos < 150
      ? "relative bg-background !mt-0 !max-w-[100%] !left-0"
      : "fixed max-w-[80%] mt-5 left-[10%] border rounded-jotty bg-muted",
    isScrolled && scrollPos > 500 ? "mt-5" : scrollPos > 500 && "-mt-20",
  );

  return (
    <div className={mobileHeaderClasses} {...menuCeilingProps}>
      <a href="/" className="flex items-center gap-3">
        <div className="relative">
          <DynamicLogo className="h-10 w-10" />
          <ConnectionIndicator
            borderColor={scrollPos < 150 ? "border-background" : "border-muted"}
          />
        </div>
        <div className="flex items-center gap-2">
          <AppName
            className="text-2xl font-bold text-foreground jotty-app-name"
            fallback={isRwMarkable ? "rwMarkable" : "jotty·page"}
          />
        </div>
      </a>

      {user ? (
        <div className="flex items-center gap-2">
          <UserDropdown
            username={user.username}
            avatarUrl={user.avatarUrl}
            onOpenSettings={onOpenSettings}
            currentLocale={currentLocale}
          />
          <NotificationBell />
        </div>
      ) : (
        <Button
          variant="destructive"
          size="icon"
          onClick={handleLogout}
          className="lg:hidden jotty-mobile-navigation-icon"
          aria-label={t("common.logout")}
        >
          <Logout01Icon className="h-5 w-5" />
        </Button>
      )}
    </div>
  );
};
