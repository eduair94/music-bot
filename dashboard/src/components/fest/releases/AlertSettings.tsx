"use client";

import { AlertTriangle, BellRing, Send } from "lucide-react";
import { useTranslations } from "next-intl";
import { useEffect, useState } from "react";
import { currentSubscription, disableBrowserAlerts, enableBrowserAlerts, permission, pushSupported } from "@/lib/push-client";
import { useToast } from "../Toast";
import { Button, Select, Switch } from "../ui";
import type { ReleasesApi } from "./useReleases";

type BrowserState = "loading" | "on" | "off" | "blocked" | "unsupported" | "unconfigured";

/** Label and hint with the control beside them; fits the narrow side column. */
function AlertRow({ label, hint, children, stacked }: { label: string; hint: string; children: React.ReactNode; stacked?: boolean }) {
  return (
    <div className="border-t border-rule py-4 first:border-t-0">
      <div className={stacked ? "" : "flex items-start justify-between gap-4"}>
        <div className="min-w-0">
          <p className="text-[15px] font-semibold text-ink">{label}</p>
          <p className="mt-0.5 text-[13px] leading-snug text-ink-3">{hint}</p>
        </div>
        <div className={stacked ? "mt-2.5" : "flex shrink-0 items-center gap-2 pt-0.5"}>{children}</div>
      </div>
    </div>
  );
}

/** How release alerts reach the user: Discord DM and this browser. */
export function AlertSettings({ api }: { api: ReleasesApi }) {
  const t = useTranslations("releases");
  const toast = useToast();
  const { prefs } = api;
  const [browser, setBrowser] = useState<BrowserState>("loading");
  const [working, setWorking] = useState(false);
  const [testing, setTesting] = useState(false);

  useEffect(() => {
    let alive = true;
    (async () => {
      if (api.demo) return setBrowser("off");
      if (!pushSupported()) return setBrowser("unsupported");
      if (prefs && !prefs.pushConfigured) return setBrowser("unconfigured");
      if (permission() === "denied") return setBrowser("blocked");
      const sub = await currentSubscription().catch(() => null);
      if (alive) setBrowser(sub ? "on" : "off");
    })();
    return () => {
      alive = false;
    };
  }, [api.demo, prefs]);

  const toggleBrowser = async (on: boolean) => {
    setWorking(true);
    if (api.demo) {
      setBrowser(on ? "on" : "off");
      setWorking(false);
      return;
    }
    if (!on) {
      await disableBrowserAlerts();
      setBrowser("off");
      await api.refresh();
      setWorking(false);
      toast.push({ title: t("alerts.browserOffTitle"), detail: t("alerts.browserOffDetail") });
      return;
    }
    const result = await enableBrowserAlerts();
    setWorking(false);
    if (result === "enabled") {
      setBrowser("on");
      await api.refresh();
      toast.push({ title: t("alerts.browserOnTitle"), detail: t("alerts.browserOnDetail") });
    } else if (result === "denied") {
      setBrowser("blocked");
      toast.push({ tone: "error", title: t("alerts.blockedTitle"), detail: t("alerts.blockedDetail") });
    } else if (result === "unconfigured") {
      setBrowser("unconfigured");
    } else if (result === "unsupported") {
      setBrowser("unsupported");
    } else {
      toast.push({ tone: "error", title: t("alerts.enableFailed"), detail: t("tryAgainMoment") });
    }
  };

  const sendTest = async () => {
    setTesting(true);
    const r = await api.testPush();
    setTesting(false);
    if (r.ok && r.result?.startsWith("sent:") && r.result !== "sent:0") {
      toast.push({ title: t("alerts.testSent"), detail: t("alerts.testSentDetail") });
    } else if (r.result === "none") {
      toast.push({ tone: "error", title: t("alerts.noBrowser"), detail: t("alerts.noBrowserDetail") });
    } else {
      toast.push({ tone: "error", title: t("alerts.testFailed"), detail: r.error === "timeout" ? t("botNoAnswer") : t("tryAgainMoment") });
    }
  };

  const browserHint = (state: BrowserState) => t(`alerts.hint.${state}`);

  return (
    <section aria-labelledby="alerts-heading">
      <h2 id="alerts-heading" className="bill border-b-2 border-ink pb-2 text-[28px]">
        {t("alerts.heading")}
      </h2>
      {prefs?.dmBlockedAt ? (
        <div role="status" className="mt-3 flex gap-2.5 rounded-[4px] border border-now bg-paper px-3.5 py-2.5 text-[14px] text-ink">
          <AlertTriangle size={17} aria-hidden className="mt-0.5 shrink-0 text-now" />
          <p>{t.rich("alerts.dmBlocked", { strong: (chunks) => <strong>{chunks}</strong> })}</p>
        </div>
      ) : null}
      <div>
        <AlertRow label={t("alerts.dmLabel")} hint={t("alerts.dmHint")}>
          <Switch checked={prefs?.dm ?? true} disabled={!prefs} label={t("alerts.dmSwitch")} onChange={(v) => void api.setPrefs({ dm: v })} />
        </AlertRow>
        <AlertRow label={t("alerts.browserLabel")} hint={browserHint(browser)}>
            {browser === "on" ? (
              <Button size="sm" variant="ghost" busy={testing} onClick={() => void sendTest()}>
                <Send size={14} /> {t("alerts.sendTest")}
              </Button>
            ) : null}
            <Switch
              checked={browser === "on"}
              disabled={working || browser === "loading" || browser === "unsupported" || browser === "unconfigured"}
              label={t("alerts.browserSwitch")}
              onChange={(v) => void toggleBrowser(v)}
            />
        </AlertRow>
        <AlertRow stacked label={t("alerts.groupLabel")} hint={t("alerts.groupHint")}>
          <Select
            aria-label={t("alerts.groupSelect")}
            value={prefs?.digestThreshold ?? 4}
            disabled={!prefs}
            onChange={(e) => void api.setPrefs({ digestThreshold: Number(e.target.value) })}
          >
            {[2, 3, 4, 6, 10].map((n) => (
              <option key={n} value={n}>
                {t("alerts.groupOption", { count: n })}
              </option>
            ))}
          </Select>
        </AlertRow>
      </div>
      {prefs && prefs.browsers > 1 ? (
        <p className="mt-1 flex items-center gap-1.5 text-[13px] text-ink-3">
          <BellRing size={13} aria-hidden /> {t("alerts.browsers", { count: prefs.browsers })}
        </p>
      ) : null}
    </section>
  );
}
