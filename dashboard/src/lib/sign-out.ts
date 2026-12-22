import { ChatStorage } from "@/components/assistant/chatStorage";
import { signOut as authSignOut } from "next-auth/react";

/**
 * Signs out, taking the account's assistant chats off this browser first: the
 * next person to open it must not find them. They stay in the account.
 * Use this instead of next-auth's `signOut` in every sign-out button.
 */
export function signOut(options: { callbackUrl: string }): void {
  try {
    new ChatStorage(window.localStorage).forgetAccounts();
  } catch {
    // Storage blocked: nothing was kept there.
  }
  void authSignOut(options);
}
