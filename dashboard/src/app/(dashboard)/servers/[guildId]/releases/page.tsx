import type { Metadata } from "next";
import { FeedScreen } from "@/components/fest/releases/FeedScreen";

export const metadata: Metadata = { title: "Releases" };

export default function Page() {
  return <FeedScreen />;
}
