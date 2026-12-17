"use client";

import { BillHeading, Button, cx } from "@/components/fest/ui";
import type { RoomAction, RoomView } from "@/lib/activity/types";
import { useFormatter, useTranslations } from "next-intl";
import { Avatar, Panel } from "./ui";

/** The final bill: winner, full ranking, and the host's way back into a game. */
export function FinalScreen({ view, me, act, busy }: { view: RoomView; me: string; act: (action: RoomAction) => void; busy: boolean }) {
  const t = useTranslations("games");
  const format = useFormatter();
  const match = view.match!;
  const players = new Map(view.players.map((p) => [p.id, p]));
  const rows = match.ranking.map((id) => ({ player: players.get(id)!, score: match.scores[id] })).filter((row) => row.player && row.score);
  const best = rows[0];
  const tie = rows.length > 1 && best && rows[1].score.points === best.score.points && rows[1].score.correct === best.score.correct;
  const headline = !best || best.score.points === 0 ? t("final.nobody") : tie ? t("final.tie") : t("final.winner", { name: best.player.name });
  const isHost = view.hostId === me;
  const host = view.players.find((p) => p.id === view.hostId);

  return (
    <div className="grid gap-4">
      <Panel>
        <p className="text-[13px] font-semibold text-ink-3">
          {t("final.title")} · {t(`game.${match.game}.name`)}
        </p>
        <BillHeading as="h1" size="lg" className="mt-1 print-pull">
          {headline}
        </BillHeading>
        <table className="mt-4 w-full table-fixed border-collapse text-sm">
          <thead>
            <tr className="border-b border-ink text-start text-[11.5px] font-semibold uppercase tracking-[0.06em] text-ink-3">
              <th scope="col" className="w-10 py-2 text-start">
                {t("final.place")}
              </th>
              <th scope="col" className="py-2 text-start">
                {t("final.player")}
              </th>
              <th scope="col" className="w-16 py-2 text-end">
                {t("final.correct")}
              </th>
              <th scope="col" className="hidden w-24 py-2 text-end sm:table-cell">
                {t("final.streak")}
              </th>
              <th scope="col" className="w-20 py-2 text-end">
                {t("final.points")}
              </th>
            </tr>
          </thead>
          <tbody>
            {rows.map(({ player, score }, i) => (
              <tr key={player.id} className={cx("border-b border-rule", player.id === me && "bg-ink/[0.05]")}>
                <td className="clock py-2 text-lg">{i + 1}</td>
                <td className="py-2">
                  <span className="flex min-w-0 items-center gap-2">
                    <Avatar player={player} size={24} />
                    <span className="truncate font-semibold">{player.name}</span>
                  </span>
                </td>
                <td className="py-2 text-end">
                  {score.correct}/{match.total}
                </td>
                <td className="hidden py-2 text-end sm:table-cell">{score.bestStreak}</td>
                <td className="clock py-2 text-end text-lg">{format.number(score.points)}</td>
              </tr>
            ))}
          </tbody>
        </table>
        {view.inGuild ? <p className="mt-3 text-[12.5px] text-ink-3">{t("final.posted")}</p> : null}
      </Panel>
      {isHost ? (
        <div className="grid gap-2 sm:grid-cols-2">
          <Button variant="ink" size="lg" busy={busy} onClick={() => act({ type: "start" })}>
            {t("final.playAgain")}
          </Button>
          <Button variant="outline" size="lg" disabled={busy} onClick={() => act({ type: "lobby" })}>
            {t("final.changeGame")}
          </Button>
        </div>
      ) : (
        <p className="py-2 text-center text-sm font-semibold text-ink-2">{t("final.waitingHost", { host: host?.name ?? "…" })}</p>
      )}
    </div>
  );
}
