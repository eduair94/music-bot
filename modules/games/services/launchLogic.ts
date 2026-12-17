/**
 * Pure rules of /game's launch: why Discord refused to open the Activity,
 * so the member gets the one explanation that applies.
 */

/** Discord: "Unknown interaction" (the 3-second window passed). */
const UNKNOWN_INTERACTION = 10062;

/**
 * - `expired`: the interaction is gone, nothing can be answered.
 * - `notEnabled`: the application has no Activity yet (no EMBEDDED flag).
 * - `cannotHost`: the Activity exists but Discord would not start it here.
 */
export type LaunchFailure = "expired" | "notEnabled" | "cannotHost";

/**
 * @param embedded whether the application carries the EMBEDDED flag (Activities
 * enabled in the Developer Portal); null when the flags are not known.
 */
export function launchFailure(error: unknown, embedded: boolean | null): LaunchFailure {
  if ((error as { code?: unknown } | null)?.code === UNKNOWN_INTERACTION) return "expired";
  return embedded === true ? "cannotHost" : "notEnabled";
}
