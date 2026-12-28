/**
 * English source catalog, one file per area in messages/en/<namespace>.json (each file is
 * one top-level namespace). Other languages live in messages/<locale>.json, machine-
 * translated from this by scripts/translate-messages.mjs. Adding a namespace = a file + a line here.
 */
import common from "../../messages/en/common.json";
import meta from "../../messages/en/meta.json";
import notFound from "../../messages/en/notFound.json";
import landing from "../../messages/en/landing.json";
import legal from "../../messages/en/legal.json";
import commandsData from "../../messages/en/commandsData.json";
import alternatives from "../../messages/en/alternatives.json";
import dash from "../../messages/en/dash.json";
import account from "../../messages/en/account.json";
import player from "../../messages/en/player.json";
import activity from "../../messages/en/activity.json";
import settings from "../../messages/en/settings.json";
import permissions from "../../messages/en/permissions.json";
import onboarding from "../../messages/en/onboarding.json";
import releases from "../../messages/en/releases.json";
import assistant from "../../messages/en/assistant.json";
import feedback from "../../messages/en/feedback.json";
import auth from "../../messages/en/auth.json";
import games from "../../messages/en/games.json";
import pass from "../../messages/en/pass.json";

export const en = {
  common,
  meta,
  notFound,
  landing,
  legal,
  commandsData,
  alternatives,
  dash,
  account,
  player,
  activity,
  settings,
  permissions,
  onboarding,
  releases,
  assistant,
  feedback,
  auth,
  games,
  pass,
};

export type Messages = typeof en;
