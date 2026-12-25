"use client";

import { useRouter } from "next/navigation";
import { LOGIN_PATH } from "@/app/_consts/sso";
import { signOut } from "@/app/_utils/offline/sign-out";

export const useSignOut = (): (() => Promise<void>) => {
  const router = useRouter();

  return async () => {
    await signOut();
    router.push(LOGIN_PATH);
  };
};
