"use client";

import { BillHeading, Button, cx, Select } from "@/components/fest/ui";
import { HOL_MARKETS, marketFlag, marketName } from "@/lib/activity/games/markets";
import { GAME_IDS, QUIZ_ASKS } from "../../../../shared/activityGames";
import { GENRE_KEYS } from "../../../../shared/previewPools";
import type { GameId, RoomAction, RoomSetup, RoomView, SetupPatch } from "@/lib/activity/types";
import { useLocale, useTranslations } from "next-intl";
import type { ReactNode } from "react";
import { Panel, PlayerTag } from "./ui";

/** Round counts offered in the lobby (the server accepts 3–15). */
const ROUND_CHOICES = [3, 5, 8, 10, 12, 15];


/** A set of mutually exclusive options printed as buttons (radio semantics). */
function Choices<T extends string>({
  label,
  options,
  value,
  onChange,
  disabled,
  render,
  columns = "grid-cols-3",
}: {
  label: string;
  options: readonly T[];
  value: T;
  onChange: (value: T) => void;
  disabled: boolean;
  render: (value: T) => ReactNode;
  columns?: string;
}) {
  return (
    <div role="radiogroup" aria-label={label} className={cx("grid gap-2", columns)}>
      {options.map((option) => {
        const checked = option === value;
        return (
          <button
            key={option}
            type="button"
            role="radio"
            aria-checked={checked}
            disabled={disabled}
            onClick={() => onChange(option)}
            className={cx(
              "min-h-10 min-w-0 rounded-[4px] border px-2 py-2 text-[13.5px] font-semibold transition-colors",
              checked ? "border-ink bg-ink text-stock" : "border-ink/30 bg-paper text-ink enabled:hover:border-ink",
              "disabled:cursor-default",
            )}
          >
            {/* Wraps (hyphenated) instead of clipping: "Título de la canción" in a third of a phone. */}
            <span className="block text-balance leading-tight hyphens-auto [overflow-wrap:break-word]">{render(option)}</span>
          </button>
        );
      })}
    </div>
  );
}

function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="grid gap-2">
      <span className="text-[13px] font-semibold text-ink-2">{label}</span>
      {children}
    </div>
  );
}

function Options({ setup, disabled, change }: { setup: RoomSetup; disabled: boolean; change: (patch: SetupPatch) => void }) {
  const t = useTranslations("games");
  const locale = useLocale();
  const game = setup.game;
  const rounds = setup[game].rounds;
  const roundsField = (
    <Field label={t("lobby.rounds")}>
      <Select
        value={rounds}
        disabled={disabled}
        aria-label={t("lobby.rounds")}
        onChange={(e) => change({ [game]: { rounds: Number(e.target.value) } } as SetupPatch)}
      >
        {[...new Set([...ROUND_CHOICES, rounds])].sort((a, b) => a - b).map((n) => (
          <option key={n} value={n}>
            {t("lobby.roundsValue", { count: n })}
          </option>
        ))}
      </Select>
    </Field>
  );

  if (game === "higherlower") {
    return (
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label={t("lobby.market")}>
          <Select
            value={setup.higherlower.market}
            disabled={disabled}
            aria-label={t("lobby.market")}
            onChange={(e) => change({ higherlower: { market: e.target.value } })}
          >
            {HOL_MARKETS.map((code) => (
              <option key={code} value={code}>
                {marketFlag(code)} {marketName(code, locale, t("market.global"))}
              </option>
            ))}
          </Select>
        </Field>
        {roundsField}
      </div>
    );
  }

  const block = game === "quiz" ? setup.quiz : setup.lyrics;
  return (
    <div className="grid gap-4">
      <Field label={t("lobby.genre")}>
        <Choices
          label={t("lobby.genre")}
          options={GENRE_KEYS}
          value={block.genre}
          disabled={disabled}
          onChange={(genre) => change({ [game]: { genre } } as SetupPatch)}
          render={(genre) => t(`genre.${genre}`)}
        />
      </Field>
      <div className="grid gap-4 sm:grid-cols-2">
        {game === "quiz" ? (
          <Field label={t("lobby.ask")}>
            <Choices
              label={t("lobby.ask")}
              options={QUIZ_ASKS}
              value={setup.quiz.ask}
              disabled={disabled}
              onChange={(ask) => change({ quiz: { ask } })}
              render={(ask) => t(`ask.${ask}`)}
            />
          </Field>
        ) : null}
        {roundsField}
      </div>
    </div>
  );
}

export function Lobby({
  view,
  me,
  act,
  busy,
}: {
  view: RoomView;
  me: string;
  act: (action: RoomAction) => void;
  busy: boolean;
}) {
  const t = useTranslations("games");
  const host = view.players.find((p) => p.id === view.hostId);
  const isHost = view.hostId === me;
  const loading = view.phase === "loading";
  const locked = !isHost || loading;
  const change = (setup: SetupPatch) => act({ type: "setup", setup });
  const game: GameId = view.setup.game;

  return (
    <div className="grid gap-4">
      <Panel>
        <BillHeading as="h1" size="md">
          {t("lobby.pickGame")}
        </BillHeading>
        {!isHost && host ? <p className="mt-1 text-[13px] text-ink-3">{t("lobby.hostOnly", { host: host.name })}</p> : null}
        <div role="radiogroup" aria-label={t("lobby.pickGame")} className="mt-4 grid gap-2 sm:grid-cols-3">
          {GAME_IDS.map((id) => {
            const checked = id === game;
            return (
              <button
                key={id}
                type="button"
                role="radio"
                aria-checked={checked}
                disabled={locked}
                onClick={() => change({ game: id })}
                className={cx(
                  "grid min-w-0 gap-1 rounded-[4px] border-[1.5px] p-3 text-start transition-colors disabled:cursor-default",
                  checked ? "border-ink bg-ink text-stock" : "border-ink/30 bg-paper text-ink enabled:hover:border-ink",
                )}
              >
                <span className="bill text-[22px]">{t(`game.${id}.name`)}</span>
                <span className={cx("text-[13px] leading-snug", checked ? "text-stock/80" : "text-ink-3")}>{t(`game.${id}.blurb`)}</span>
              </button>
            );
          })}
        </div>
      </Panel>

      <Panel>
        <Options setup={view.setup} disabled={locked} change={change} />
        <p className="mt-4 border-t border-rule pt-3 text-[12.5px] text-ink-3">{t("lobby.howScoring")}</p>
      </Panel>

      <Panel>
        <div className="flex items-baseline justify-between gap-2">
          <BillHeading as="h2" size="sm">
            {t("lobby.players")}
          </BillHeading>
          <span className="text-[13px] text-ink-3">{t("lobby.playersCount", { count: view.players.length })}</span>
        </div>
        <ul className="mt-2 grid gap-x-6 sm:grid-cols-2">
          {view.players.map((p) => (
            <PlayerTag key={p.id} player={p} isHost={p.id === view.hostId} isYou={p.id === me} />
          ))}
        </ul>
      </Panel>

      {view.notice ? (
        <p role="alert" className="rounded-[4px] border border-now bg-paper px-4 py-3 text-sm font-semibold text-now">
          {t(`notice.${view.notice}` as "notice.load_failed")}
        </p>
      ) : null}

      <div className="sticky bottom-0 -mx-4 border-t border-ink bg-stock/95 px-4 py-3 backdrop-blur-sm sm:static sm:mx-0 sm:border-0 sm:bg-transparent sm:p-0">
        {isHost ? (
          <Button variant="ink" size="lg" className="w-full" busy={loading || busy} onClick={() => act({ type: "start" })}>
            {loading ? t("lobby.loading") : t("lobby.start", { game: t(`game.${game}.name`) })}
          </Button>
        ) : (
          <p className="py-2 text-center text-sm font-semibold text-ink-2" aria-live="polite">
            {loading ? t("lobby.loading") : t("lobby.waitingHost", { host: host?.name ?? "…" })}
          </p>
        )}
      </div>
    </div>
  );
}
