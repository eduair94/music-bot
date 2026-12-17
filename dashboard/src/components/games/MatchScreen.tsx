"use client";

import { BillHeading, cx } from "@/components/fest/ui";
import { marketFlag, marketName } from "@/lib/activity/games/markets";
import { HIGHER, LOWER, type MatchView, type RoomAction, type RoomView } from "@/lib/activity/types";
import { ArrowDown, ArrowUp } from "lucide-react";
import { useFormatter, useLocale, useTranslations } from "next-intl";
import { type CSSProperties, useEffect } from "react";
import { Avatar, ChoiceButton, choiceState, ClockBar, Cover, Panel } from "./ui";

/**
 * A match being played: the round's clock, its question (quiz, Higher or
 * Lower, lyrics), who has answered, and on reveal the answer, everyone's
 * points for the round and the running ranking. Keys 1–4 answer (H/L and the
 * arrow keys in Higher or Lower).
 */

type Answer = (choice: number) => void;

function useAnswerKeys(match: MatchView, canAnswer: boolean, answer: Answer) {
  useEffect(() => {
    if (!canAnswer) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.altKey || event.ctrlKey || event.metaKey || (event.target as HTMLElement)?.tagName === "INPUT") return;
      const key = event.key.toLowerCase();
      if (match.question.kind === "higherlower") {
        if (key === "h" || key === "arrowup" || key === "1") answer(HIGHER);
        if (key === "l" || key === "arrowdown" || key === "2") answer(LOWER);
        return;
      }
      const n = Number(key);
      if (Number.isInteger(n) && n >= 1 && n <= match.question.choices.length) answer(n - 1);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [match, canAnswer, answer]);
}

function QuizQuestion({ match, canAnswer, answer }: { match: MatchView; canAnswer: boolean; answer: Answer }) {
  const t = useTranslations("games.round");
  if (match.question.kind !== "quiz") return null;
  const reveal = match.reveal?.kind === "quiz" ? match.reveal : null;
  return (
    <div className="grid gap-4">
      <div className="flex min-w-0 items-center gap-4">
        {reveal ? (
          <Cover song={reveal.song} size="md" className="stamp-in" />
        ) : (
          // The site's EQ bars (globals.css .eq), printed in stock on an ink square; still until the clip plays.
          <span
            aria-hidden
            className="grid size-20 shrink-0 place-items-center rounded-[3px] border border-ink bg-ink sm:size-24"
            style={{ "--amber": "#f2ede4" } as CSSProperties}
          >
            <span className={cx("eq scale-[1.6]", match.stage !== "open" && "[&>span]:[animation:none]")}>
              {[0, 1, 2, 3, 4].map((i) => (
                <span key={i} />
              ))}
            </span>
          </span>
        )}
        <div className="min-w-0">
          {reveal ? (
            <>
              <p className="text-[13px] font-semibold text-ink-3">{t("itWas")}</p>
              <p className="bill truncate text-2xl sm:text-3xl">{reveal.song.title}</p>
              <p className="truncate text-sm text-ink-2">{reveal.song.artist}</p>
            </>
          ) : (
            <>
              <BillHeading as="h2" size="sm">
                {match.question.ask === "artist" ? t("whichArtist") : t("whichSong")}
              </BillHeading>
              <p className="mt-1 text-[13px] text-ink-3">{match.stage === "open" ? t("listening") : t("getReady")}</p>
            </>
          )}
        </div>
      </div>
      <div className="grid gap-2 sm:grid-cols-2">
        {match.question.choices.map((choice, i) => (
          <ChoiceButton key={i} index={i} state={choiceState(i, match.mine, reveal?.correct ?? null)} disabled={!canAnswer} onPick={() => answer(i)}>
            {choice}
          </ChoiceButton>
        ))}
      </div>
    </div>
  );
}

function HigherLowerQuestion({ match, canAnswer, answer }: { match: MatchView; canAnswer: boolean; answer: Answer }) {
  const t = useTranslations("games.round");
  const tm = useTranslations("games.market");
  const format = useFormatter();
  const locale = useLocale();
  if (match.question.kind !== "higherlower") return null;
  const { a, b, market } = match.question;
  const reveal = match.reveal?.kind === "higherlower" ? match.reveal : null;
  const streams = (n: number) => format.number(n, { notation: "compact", maximumFractionDigits: 1 });
  const exact = (n: number) => format.number(n);
  const side = (choice: number) => choiceState(choice, match.mine, reveal?.correct ?? null);
  return (
    <div className="grid gap-4">
      <p className="text-[13px] font-semibold text-ink-3">
        {marketFlag(market)} {t("chart", { market: marketName(market, locale, tm("global")) })}
      </p>
      <div className="grid gap-3 sm:grid-cols-2">
        <div className="flex min-w-0 items-center gap-3 rounded-[4px] border border-ink/30 bg-paper p-3">
          <Cover song={a} size="sm" />
          <div className="min-w-0">
            <p className="truncate font-semibold">{a.title}</p>
            <p className="truncate text-[13px] text-ink-3">{a.artist}</p>
            <p className="clock mt-1 text-xl" title={exact(a.streams)}>
              {t("streamsYesterday", { streams: streams(a.streams) })}
            </p>
          </div>
        </div>
        <div className="flex min-w-0 items-center gap-3 rounded-[4px] border-[1.5px] border-ink bg-paper p-3">
          <Cover song={b} size="sm" />
          <div className="min-w-0">
            <p className="truncate font-semibold">{b.title}</p>
            <p className="truncate text-[13px] text-ink-3">{b.artist}</p>
            <p className={cx("clock mt-1 text-xl", reveal ? "stamp-in" : "text-ink-3")} title={reveal ? exact(reveal.streams) : undefined}>
              {reveal ? t("streamsYesterday", { streams: streams(reveal.streams) }) : "?"}
            </p>
          </div>
        </div>
      </div>
      <p className="text-sm font-semibold">{t("moreOrFewer")}</p>
      <div className="grid grid-cols-2 gap-2">
        <ChoiceButton index={HIGHER} state={side(HIGHER)} disabled={!canAnswer} onPick={() => answer(HIGHER)}>
          <span className="inline-flex items-center gap-1.5">
            <ArrowUp size={16} aria-hidden /> {t("higher")}
          </span>
        </ChoiceButton>
        <ChoiceButton index={LOWER} state={side(LOWER)} disabled={!canAnswer} onPick={() => answer(LOWER)}>
          <span className="inline-flex items-center gap-1.5">
            <ArrowDown size={16} aria-hidden /> {t("lower")}
          </span>
        </ChoiceButton>
      </div>
    </div>
  );
}

function LyricsQuestion({ match, canAnswer, answer }: { match: MatchView; canAnswer: boolean; answer: Answer }) {
  const t = useTranslations("games.round");
  if (match.question.kind !== "lyrics") return null;
  const { song, before, choices } = match.question;
  const reveal = match.reveal?.kind === "lyrics" ? match.reveal : null;
  return (
    <div className="grid gap-4">
      <div className="flex min-w-0 items-center gap-3">
        <Cover song={song} size="sm" />
        <div className="min-w-0">
          <p className="bill truncate text-xl">{song.title}</p>
          <p className="truncate text-[13px] text-ink-3">{song.artist}</p>
        </div>
      </div>
      <blockquote className="border-s-2 border-ink ps-3 text-[15px] italic leading-relaxed text-ink-2">
        {before.map((line, i) => (
          <p key={i}>{line}</p>
        ))}
        <p className="font-semibold not-italic text-ink">{t("whatComesNext")}</p>
      </blockquote>
      <div className="grid gap-2">
        {choices.map((choice, i) => (
          <ChoiceButton key={i} index={i} state={choiceState(i, match.mine, reveal?.correct ?? null)} disabled={!canAnswer} onPick={() => answer(i)}>
            {choice}
          </ChoiceButton>
        ))}
      </div>
    </div>
  );
}

/** Who answered (open) or how everyone did (reveal), top of the ranking first. */
function RoundPeople({ view, me }: { view: RoomView; me: string }) {
  const t = useTranslations("games.round");
  const format = useFormatter();
  const match = view.match!;
  const players = new Map(view.players.map((p) => [p.id, p]));
  if (match.stage !== "reveal") {
    const here = view.players.filter((p) => p.active);
    const answered = new Set(match.answered);
    return (
      <div className="flex min-w-0 flex-wrap items-center gap-2" aria-live="polite">
        <span className="text-[13px] font-semibold text-ink-2">
          {t("answered", { count: here.filter((p) => answered.has(p.id)).length, total: here.length })}
        </span>
        <span className="flex flex-wrap gap-1">
          {here.map((p) => (
            <span key={p.id} className={cx("transition-opacity", answered.has(p.id) ? "opacity-100" : "opacity-30")} title={p.name}>
              <Avatar player={p} size={24} />
            </span>
          ))}
        </span>
      </div>
    );
  }
  return (
    <ol className="grid gap-1" aria-live="polite">
      {match.ranking.slice(0, 8).map((id, i) => {
        const player = players.get(id);
        if (!player) return null;
        const outcome = match.outcomes?.[id];
        const score = match.scores[id];
        return (
          <li key={id} className={cx("flex min-w-0 items-center gap-2 rounded-[3px] px-2 py-1", id === me && "bg-ink/[0.06]")}>
            <span className="clock w-5 text-end text-base">{i + 1}</span>
            <Avatar player={player} size={24} />
            <span className="min-w-0 flex-1 truncate text-sm font-semibold">{player.name}</span>
            <span className={cx("shrink-0 text-[13px] font-semibold", outcome?.correct ? "text-signal" : "text-ink-3")}>
              {outcome ? (outcome.correct ? t("points", { points: outcome.points }) : t("wrong")) : t("noAnswer")}
            </span>
            {score && score.streak >= 3 ? <span className="hidden shrink-0 text-[12px] text-ink-3 sm:inline">{t("streak", { count: score.streak })}</span> : null}
            <span className="clock w-16 shrink-0 text-end text-lg">{format.number(score?.points ?? 0)}</span>
          </li>
        );
      })}
    </ol>
  );
}

export function MatchScreen({ view, me, now, act }: { view: RoomView; me: string; now: number; act: (action: RoomAction) => void }) {
  const t = useTranslations("games.round");
  const match = view.match!;
  const open = match.stage === "open" && now < match.closesAt;
  const canAnswer = open && match.mine === null;
  const answer: Answer = (choice) => {
    if (canAnswer) act({ type: "answer", round: match.round, choice });
  };
  useAnswerKeys(match, canAnswer, answer);

  const seconds = Math.max(0, Math.ceil((match.stageEndsAt - now) / 1000));
  const last = match.round + 1 >= match.total;
  const clock =
    match.stage === "open" ? (
      <ClockBar endsAt={match.closesAt} startedAt={match.opensAt} now={now} label={t("secondsLeft", { seconds })} />
    ) : (
      <p className="text-[13px] font-semibold text-ink-2" aria-live="polite">
        {match.stage === "countdown" ? `${t("getReady")} · ${seconds}` : last ? t("finalIn", { seconds }) : t("nextIn", { seconds })}
      </p>
    );

  return (
    <div className="grid gap-4">
      <Panel className="grid gap-4">
        <div className="flex items-baseline justify-between gap-3">
          <p className="clock text-lg">{t("label", { round: match.round + 1, total: match.total })}</p>
          {match.mine !== null && match.stage === "open" ? <p className="text-[13px] font-semibold text-ink-2">{t("lockedIn")}</p> : null}
        </div>
        {clock}
        {match.stage === "countdown" && match.round === 0 ? null : (
          <>
            <QuizQuestion match={match} canAnswer={canAnswer} answer={answer} />
            <HigherLowerQuestion match={match} canAnswer={canAnswer} answer={answer} />
            <LyricsQuestion match={match} canAnswer={canAnswer} answer={answer} />
          </>
        )}
        {match.stage === "countdown" && match.round === 0 ? (
          <p className="bill py-10 text-center text-[64px] print-pull" key={seconds}>
            {seconds}
          </p>
        ) : null}
      </Panel>
      <Panel>
        <RoundPeople view={view} me={me} />
      </Panel>
      {match.question.kind !== "higherlower" ? <p className="hidden text-center text-[12px] text-ink-3 sm:block">{t("keys")}</p> : null}
    </div>
  );
}
