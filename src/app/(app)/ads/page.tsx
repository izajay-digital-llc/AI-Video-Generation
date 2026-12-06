import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { AdBuilder } from "@/components/ads/ad-builder";
import { isStudy } from "@/lib/ads/study";
import { getUser } from "@/lib/supabase/server";

export const metadata: Metadata = { title: "Ad builder" };

export default async function AdsPage() {
  const { user } = await getUser();
  if (!user) redirect("/login");
  return <AdBuilder userId={user.id} study={isStudy()} />;
}
