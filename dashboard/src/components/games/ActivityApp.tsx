"use client";

import { BillHeading, Button } from "@/components/fest/ui";
import type { RoomAction } from "@/lib/activity/types";
import { useTranslations } from "next-intl";
import { type ReactNode, useCallback, useEffect, useState } from "react";
import { type ActivitySession, type BootStep, bootInDev, bootInDiscord, launchedByDiscord } from "./boot";
import { ActivityApiError } from "./client";
import { FinalScreen } from "./FinalScreen";
import { Lobby } from "./Lobby";
import { MatchScreen } from "./MatchScreen";
import { SoundControl } from "./ui";
import { useClock } from "./useClock";
import { useRoom } from "./useRoom";
import { useRoundAudio } from "./useRoundAudio";

/**
 * Bypass's games Activity: signs the player in through Discord, joins the
 * room of their Activity instance and shows the lobby, the match or the final
 * ranking. Outside Discord it says where to find it; in development it runs
 * with pretend players (?room=&player=).
 */

type Boot = { status: "booting"; step: BootStep } | { status: "outside" } | { status: "failed"; code: string } | { status: "ready"; session: ActivitySession };

function Shell({ children, aside }: { children: ReactNode; aside?: ReactNode }) {
  const t = useTranslations("games");
  return (
    <main className="fest site min-h-dvh overflow-x-hidden">
      <div className="mx-auto grid w-full max-w-3xl gap-4 px-4 pb-6 pt-[max(1rem,env(safe-area-inset-top))] sm:px-6">
        <header className="flex min-h-10 items-center justify-between gap-3 border-b-2 border-ink pb-2">
          <p className="bill text-2xl">{t("title")}</p>
          {aside}
        </header>
        {children}
      </div>
    </main>
  );
}

function Message({ title, body, action }: { title?: string; body: string; action?: ReactNode }) {
  return (
    <div className="grid justify-items-start gap-3 py-10" role="status">
      {title ? (
        <BillHeading as="h1" size="md">
          {title}
        </BillHeading>
      ) : null}
      <p className="max-w-prose text-[15px] text-ink-2">{body}</p>
      {action}
    </div>
  );
}

function Room({ session, onRetry }: { session: ActivitySession; onRetry: () => void }) {
  const t = useTranslations("games");
  const room = useRoom(session);
  const audio = useRoundAudio(session, room.view, room.serverNow);
  const playing = room.view?.phase === "playing";
  const now = useClock(room.serverNow, playing);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // An action's error stays a few seconds, then gets out of the way.
  useEffect(() => {
    if (!error) return;
    const timer = setTimeout(() => setError(null), 5000);
    return () => clearTimeout(timer);
  }, [error]);

  const act = useCallback(
    (action: RoomAction) => {
      setBusy(action.type === "start");
      setError(null);
      void room.act(action).then((code) => {
        setBusy(false);
        // A late answer after the clock ran out is not worth a message.
        if (code && !(action.type === "answer" && code === "closed")) setError(code);
      });
    },
    [room],
  );

  const quiz = room.view?.match?.game === "quiz" && playing;
  const aside = quiz ? <SoundControl audio={audio} /> : null;

  if (room.fatal) {
    return (
      <Shell>
        <Message
          body={t(`error.${room.fatal}` as "error.server")}
          action={
            <Button variant="ink" onClick={onRetry}>
              {t("boot.retry")}
            </Button>
          }
        />
      </Shell>
    );
  }
  if (!room.view) {
    return (
      <Shell>
        <Message body={t("boot.joining")} />
      </Shell>
    );
  }

  const view = room.view;
  const me = session.user.id;
  return (
    <Shell aside={aside}>
      {session.platform === "dev" ? (
        <p className="rounded-[4px] border border-dashed border-ink px-3 py-2 text-[12.5px] text-ink-2">
          {t("dev.banner", { player: me, room: session.instanceId })}
        </p>
      ) : null}
      {room.offline ? (
        <p role="status" className="rounded-[4px] border border-now px-3 py-2 text-[13px] font-semibold text-now">
          {t("error.network")}
        </p>
      ) : null}
      {error ? (
        <p role="alert" className="rounded-[4px] border border-now px-3 py-2 text-[13px] font-semibold text-now">
          {t(`error.${error}` as "error.server")}
        </p>
      ) : null}
      {quiz && audio.blocked ? (
        <Button variant="ink" onClick={audio.resume} className="justify-self-start">
          {t("round.enableSound")}
        </Button>
      ) : null}
      {view.phase === "lobby" || view.phase === "loading" ? <Lobby view={view} me={me} act={act} busy={busy} /> : null}
      {view.phase === "playing" && view.match ? <MatchScreen view={view} me={me} now={now} act={act} /> : null}
      {view.phase === "final" && view.match ? <FinalScreen view={view} me={me} act={act} busy={busy} /> : null}
    </Shell>
  );
}

export default function ActivityApp({ clientId, devMode }: { clientId: string; devMode: boolean }) {
  const t = useTranslations("games");
  const [boot, setBoot] = useState<Boot>({ status: "booting", step: "connecting" });
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let cancelled = false;
    const search = window.location.search;
    const onStep = (step: BootStep) => !cancelled && setBoot({ status: "booting", step });
    onStep("connecting");
    const start = launchedByDiscord(search)
      ? bootInDiscord(clientId, onStep)
      : devMode
        ? bootInDev(search)
        : null;
    if (!start) {
      setBoot({ status: "outside" });
      return;
    }
    start
      .then((session) => !cancelled && setBoot({ status: "ready", session }))
      .catch((error) => !cancelled && setBoot({ status: "failed", code: error instanceof ActivityApiError ? error.code : "discord" }));
    return () => {
      cancelled = true;
    };
  }, [clientId, devMode, attempt]);

  if (boot.status === "ready") return <Room key={attempt} session={boot.session} onRetry={() => setAttempt((n) => n + 1)} />;
  if (boot.status === "outside") {
    return (
      <Shell>
        <Message title={t("boot.outsideTitle")} body={t("boot.outside")} />
      </Shell>
    );
  }
  if (boot.status === "failed") {
    return (
      <Shell>
        <Message
          body={t(`error.${boot.code}` as "error.server")}
          action={
            <Button variant="ink" onClick={() => setAttempt((n) => n + 1)}>
              {t("boot.retry")}
            </Button>
          }
        />
      </Shell>
    );
  }
  return (
    <Shell>
      <Message body={t(`boot.${boot.step}`)} />
    </Shell>
  );
}

