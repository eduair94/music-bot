"use client";

import { AlertTriangle, BellRing, Send } from "lucide-react";
import { useEffect, useState } from "react";
import { currentSubscription, disableBrowserAlerts, enableBrowserAlerts, permission, pushSupported } from "@/lib/push-client";
import { useToast } from "../Toast";
import { Button, Switch } from "../ui";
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
      toast.push({ title: "Browser alerts are off", detail: "This browser won't show release notifications anymore." });
      return;
    }
    const result = await enableBrowserAlerts();
    setWorking(false);
    if (result === "enabled") {
      setBrowser("on");
      await api.refresh();
      toast.push({ title: "Browser alerts are on", detail: "Send a test to check how they look." });
    } else if (result === "denied") {
      setBrowser("blocked");
      toast.push({ tone: "error", title: "Notifications are blocked", detail: "Allow notifications for this site in your browser's settings, then try again." });
    } else if (result === "unconfigured") {
      setBrowser("unconfigured");
    } else if (result === "unsupported") {
      setBrowser("unsupported");
    } else {
      toast.push({ tone: "error", title: "Couldn't turn on browser alerts", detail: "Try again in a moment." });
    }
  };

  const sendTest = async () => {
    setTesting(true);
    const r = await api.testPush();
    setTesting(false);
    if (r.ok && r.result?.startsWith("sent:") && r.result !== "sent:0") {
      toast.push({ title: "Test sent", detail: "It should pop up in a few seconds." });
    } else if (r.result === "none") {
      toast.push({ tone: "error", title: "No browser is set up yet", detail: "Turn on browser alerts first." });
    } else {
      toast.push({ tone: "error", title: "The test didn't go out", detail: r.error === "timeout" ? "The bot didn't answer. Try again in a minute." : "Try again in a moment." });
    }
  };

  const browserHint: Record<BrowserState, string> = {
    loading: "Checking this browser…",
    on: "This browser shows a notification for every new release, even when the tab is closed.",
    off: "Get a notification in this browser, even when the tab is closed.",
    blocked: "Notifications are blocked for this site. Allow them in your browser's site settings, then turn this on.",
    unsupported: "This browser can't show push notifications. On iPhone, add the dashboard to your Home Screen first.",
    unconfigured: "Browser alerts aren't available yet. DM alerts still work.",
  };

  return (
    <section aria-labelledby="alerts-heading">
      <h2 id="alerts-heading" className="bill border-b-2 border-ink pb-2 text-[28px]">
        Alerts
      </h2>
      {prefs?.dmBlockedAt ? (
        <div role="status" className="mt-3 flex gap-2.5 rounded-[4px] border border-now bg-paper px-3.5 py-2.5 text-[14px] text-ink">
          <AlertTriangle size={17} aria-hidden className="mt-0.5 shrink-0 text-now" />
          <p>
            Bypass couldn&apos;t DM you. In Discord, open a server you share with Bypass → <strong>Privacy Settings</strong> → allow{" "}
            <strong>Direct Messages</strong>. Or turn on browser alerts below.
          </p>
        </div>
      ) : null}
      <div>
        <AlertRow label="Discord DMs" hint="Bypass messages you when an artist you follow releases something.">
          <Switch checked={prefs?.dm ?? true} disabled={!prefs} label="Discord DM alerts" onChange={(v) => void api.setPrefs({ dm: v })} />
        </AlertRow>
        <AlertRow label="This browser" hint={browserHint[browser]}>
            {browser === "on" ? (
              <Button size="sm" variant="ghost" busy={testing} onClick={() => void sendTest()}>
                <Send size={14} /> Send test
              </Button>
            ) : null}
            <Switch
              checked={browser === "on"}
              disabled={working || browser === "loading" || browser === "unsupported" || browser === "unconfigured"}
              label="Browser alerts"
              onChange={(v) => void toggleBrowser(v)}
            />
        </AlertRow>
        <AlertRow stacked label="Group alerts" hint="When several releases land at once, send one message instead of many.">
          <select
            aria-label="Group alerts threshold"
            className="h-10 w-full rounded-[4px] border border-ink bg-paper px-3 text-sm text-ink"
            value={prefs?.digestThreshold ?? 4}
            disabled={!prefs}
            onChange={(e) => void api.setPrefs({ digestThreshold: Number(e.target.value) })}
          >
            {[2, 3, 4, 6, 10].map((n) => (
              <option key={n} value={n}>
                From {n} releases
              </option>
            ))}
          </select>
        </AlertRow>
      </div>
      {prefs && prefs.browsers > 1 ? (
        <p className="mt-1 flex items-center gap-1.5 text-[13px] text-ink-3">
          <BellRing size={13} aria-hidden /> Alerts go to {prefs.browsers} browsers.
        </p>
      ) : null}
    </section>
  );
}
