import { redirect } from "@/i18n/navigation";
import { getLocale } from "next-intl/server";

export default async function DashboardHome() {
  redirect({ href: "/servers", locale: await getLocale() });
}
