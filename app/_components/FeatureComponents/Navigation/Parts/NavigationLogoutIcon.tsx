import { Logout01Icon } from "hugeicons-react";
import { NavigationGlobalIcon } from "./NavigationGlobalIcon";
import { useSignOut } from "@/app/_hooks/useSignOut";

export const NavigationLogoutIcon = () => {

  const handleLogout = useSignOut();

  return (
    <NavigationGlobalIcon
      icon={<Logout01Icon className="h-5 w-5 text-destructive" />}
      onClick={handleLogout}
    />
  );
};
