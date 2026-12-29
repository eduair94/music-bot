import { registerComponentHandler } from "../../structs/componentRouter";
import { showOwnCard, welcomeArrivals } from "./arrivals";
import { answerQuestion, buildAskModal } from "./ask";
import { type HqContext, repeat } from "./context";
import { onCounterVoice, updateCounters } from "./counters";
import { checkCrew, checkPending, setCrewContext } from "./crew";
import { postDailyPoll } from "./daily";
import { onLoungeVoice } from "./lounge";
import { updateStats } from "./stats";
import { postUpdates } from "./updates";
import { postVideos } from "./videos";

const SECOND = 1_000;
const MINUTE = 60 * SECOND;

/**
 * What makes the official server move without anyone posting. Started by
 * SupportServerService, on the primary only. A part whose channel does not
 * exist does nothing.
 */
export function startHq(hq: HqContext): void {
  setCrewContext(hq);
  registerComponentHandler("hq", (interaction, [action]) => {
    if (action === "card") return showOwnCard(interaction);
    if (action === "question") return answerQuestion(interaction);
    if (action === "ask" && interaction.isMessageComponent()) return interaction.showModal(buildAskModal());
  });
  repeat("arrivals", 25 * SECOND, 20 * SECOND, () => welcomeArrivals(hq));
  repeat("videos", 40 * SECOND, 10 * MINUTE, () => postVideos(hq));
  repeat("stats", 90 * SECOND, 60 * MINUTE, () => updateStats(hq));
  repeat("counters", 50 * SECOND, 10 * MINUTE, () => updateCounters(hq));
  repeat("improvements", 75 * SECOND, 10 * MINUTE, () => postUpdates(hq));
  repeat("daily poll", 2 * MINUTE, 15 * MINUTE, () => postDailyPoll(hq));
  repeat("rules accepted", 60 * SECOND, 60 * SECOND, () => checkPending());
  repeat("crew check", 5 * MINUTE, 60 * MINUTE, () => checkCrew());
  hq.client.on("voiceStateUpdate", (before, after) => void onLoungeVoice(hq, before, after));
  hq.client.on("voiceStateUpdate", (_before, after) => void onCounterVoice(hq, after));
}
