import { ChatStorage } from "@/components/assistant/chatStorage";
import { browserImageBox } from "@/components/assistant/imageBox";
import { withTimeout } from "@/lib/with-timeout";
import { signOut as authSignOut } from "next-auth/react";

/**
 * Signs out, taking the account's assistant chats and their images off this browser first: the
 * next person to open it must not find them. They stay in the account.
 * Use this instead of next-auth's `signOut` in every sign-out button.
 */
export async function signOut(options: { callbackUrl: string }): Promise<void> {
  try {
    const storage = new ChatStorage(window.localStorage);
    storage.forgetAccounts();
    // Signing out never waits longer than this for the images; the next visit's chat deletes what was left.
    await withTimeout(browserImageBox.keepOnly(() => storage.imageIds(Date.now())), 1000);
  } catch {
    // Storage blocked: nothing was kept there.
  }
  await authSignOut(options);
}
