import { pickMessages } from "@/i18n/pick";
import type { Metadata } from "next";
import { NextIntlClientProvider } from "next-intl";
import { getMessages } from "next-intl/server";
import { Anybody, Public_Sans } from "next/font/google";
import "../../dashboard.css";

const anybody = Anybody({
  subsets: ["latin"],
  axes: ["wdth"],
  display: "swap",
  variable: "--font-anybody",
});

const publicSans = Public_Sans({
  subsets: ["latin"],
  display: "swap",
  variable: "--font-public",
});

export const metadata: Metadata = {
  title: "Sign in",
  robots: { index: false, follow: false },
};

/** Sign-in lives outside the dashboard layout, so it carries the bill's fonts and stock itself. */
export default async function AuthLayout({ children }: { children: React.ReactNode }) {
  const messages = pickMessages(await getMessages(), ["common", "notFound", "assistant", "auth"]);
  return (
    <NextIntlClientProvider messages={messages}>
      <div className={`fest ${anybody.variable} ${publicSans.variable}`}>{children}</div>
    </NextIntlClientProvider>
  );
}
