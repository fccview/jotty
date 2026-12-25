import { Logout01Icon } from "hugeicons-react";
import { NavigationGlobalIcon } from "./NavigationGlobalIcon";
import { signOut } from "@/app/_utils/offline/sign-out";
import { useRouter } from "next/navigation";

export const NavigationLogoutIcon = () => {
  const router = useRouter();

  const handleLogout = async () => {
    await signOut();
    router.push("/auth/login");
  };

  return (
    <NavigationGlobalIcon
      icon={<Logout01Icon className="h-5 w-5 text-destructive" />}
      onClick={handleLogout}
    />
  );
};
