import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import { redirect } from "next/navigation";
import { BrowseLayout } from "@/app/_components/FeatureComponents/Browse/BrowseLayout";
import { SecondBrainPageClient } from "@/app/_components/FeatureComponents/SecondBrain/SecondBrainPageClient";
import { getCategories } from "@/app/_server/actions/category";
import { getCurrentUser } from "@/app/_server/actions/users";
import { overview } from "@/app/_server/actions/second-brain/service";
import { localDate } from "@/app/_utils/second-brain/format";
import { Modes } from "@/app/_types/enums";

export const dynamic = "force-dynamic";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("secondBrain");
  return { title: t("title") };
}

export default async function SecondBrainPage() {
  const user = await getCurrentUser();
  if (!user?.username) redirect("/auth/login");

  const [categoriesResult, initialOverview] = await Promise.all([
    getCategories(Modes.NOTES),
    overview(user),
  ]);
  const categories = categoriesResult.success && categoriesResult.data ? categoriesResult.data : [];

  return (
    <BrowseLayout mode={Modes.NOTES} categories={categories} user={user}>
      <SecondBrainPageClient initialOverview={initialOverview} today={localDate()} />
    </BrowseLayout>
  );
}
