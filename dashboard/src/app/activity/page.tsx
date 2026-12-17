import ActivityApp from "@/components/games/ActivityApp";
import { pickMessages } from "@/i18n/pick";
import { activityConfig } from "@/lib/activity/config";
import { localeFromAcceptLanguage } from "@/lib/activity/locale";
import { NextIntlClientProvider } from "next-intl";
import { getMessages } from "next-intl/server";
import { headers } from "next/headers";

// Read per request: the client id comes from the runtime env (the Docker build has none).
export const dynamic = "force-dynamic";

/**
 * /activity — Bypass's games in a Discord Activity (opened by /game). Discord
 * loads it at its proxy's root, which the middleware rewrites here
 * (lib/activity/launch.ts). Outside Discord it explains where to find it, or,
 * in development, runs with pretend players (lib/activity/config.ts).
 */
export default async function ActivityPage() {
  const locale = localeFromAcceptLanguage((await headers()).get("accept-language"));
  const messages = pickMessages(await getMessages({ locale }), ["games"]);
  const config = activityConfig();
  return (
    <NextIntlClientProvider locale={locale} messages={messages}>
      <ActivityApp clientId={config.clientId} devMode={config.devMode} />
    </NextIntlClientProvider>
  );
}
