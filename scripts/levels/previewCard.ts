/**
 * Renders sample listening cards to ./tmp-cards (or the folder given) so the
 * layout can be checked without Discord: npx ts-node scripts/levels/previewCard.ts [dir]
 * With --poster (and VENICE_API_KEY or OPENAI_API_KEY set) the first sample also gets a real
 * personal poster, made through the same call /user poster uses (~$0.07).
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { renderCard } from "../../services/levels/card";
import { levelProgress, tierForLevel, totalXpForLevel, type GenrePanel } from "../../services/levels/logic";
import { personalPosterPrompt, TIER_ART } from "../../services/levels/art";
import { callImageApi, shrink } from "../../services/levels/poster";

const out = process.argv.slice(2).find((a) => !a.startsWith("--")) ?? "tmp-cards";
mkdirSync(out, { recursive: true });

const samples: Array<{ file: string; name: string; xp: number; panel: GenrePanel; artists: string[] }> = [
  { file: "rock", name: "eduair94", xp: totalXpForLevel(12) + 210, panel: "rock", artists: ["Arctic Monkeys", "Foo Fighters", "The Strokes", "Queens of the Stone Age", "Muse", "Royal Blood"] },
  { file: "latin-long", name: "María José de los Ángeles", xp: totalXpForLevel(4) + 30, panel: "latin", artists: ["Bad Bunny", "Rauw Alejandro", "KAROL G", "Feid"] },
  { file: "new", name: "newbie", xp: 12, panel: "mixed", artists: [] },
  { file: "cjk", name: "さくら🌸", xp: totalXpForLevel(52), panel: "asiapop", artists: ["YOASOBI", "米津玄師", "NewJeans", "aespa", "Ado", "King Gnu"] }
];

(async () => {
  let poster: Buffer | null = null;
  if (process.argv.includes("--poster")) {
    const tier = tierForLevel(levelProgress(samples[0].xp).level);
    poster = await shrink(await callImageApi(personalPosterPrompt(["rock", "indie", "electronic"], tier.id, TIER_ART[tier.id].ink)));
    writeFileSync(join(out, "poster.jpg"), new Uint8Array(poster));
  }
  for (const s of samples) {
    const progress = levelProgress(s.xp);
    const tier = tierForLevel(progress.level);
    const png = await renderCard({
      name: s.name,
      avatar: null,
      progress,
      tier,
      artists: s.artists,
      panel: s.panel,
      poster: s === samples[0] ? poster : null,
      labels: {
        presents: "Bypass presents",
        level: `Level ${progress.level}`,
        tier: tier.id,
        progress: `${progress.into} / ${progress.needed} XP · ${progress.needed - progress.into} XP to level ${progress.level + 1}`,
        lineup: "Lineup",
        lineupEmpty: "Listen with Bypass in a voice channel and your top artists will headline here.",
        stats: [
          { label: "Hours", value: "48" },
          { label: "Songs", value: "1,204" },
          { label: "Day streak", value: "6" },
          { label: "Top genre", value: s.panel }
        ],
        footer: "bypassmusicbot.com"
      }
    });
    writeFileSync(join(out, `${s.file}.png`), new Uint8Array(png));
    console.log(s.file, png.length);
  }
})();
