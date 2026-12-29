/**
 * What the people listening just earned, shown on the player card. The module
 * that knows (modules/rewards) registers itself here, so the core card never
 * imports it. Both lines are built in the language in force (utils/i18n).
 */
export interface ListenerNews {
  /** The latest thing earned in this server, in one line; null when nothing is recent. */
  latest(guildId: string): string | null;
  /** Everything earned in the session that just ended, null for nothing. Forgets it: the next session starts clean. */
  takeRecap(guildId: string): (() => string) | null;
}

let source: ListenerNews | null = null;

export function registerListenerNews(news: ListenerNews | null): void {
  source = news;
}

export function listenerNews(): ListenerNews | null {
  return source;
}
