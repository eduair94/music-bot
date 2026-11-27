import { auth } from "@/auth";
import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { ReleasesClient } from "./ReleasesClient";

export const dynamic = "force-dynamic";

export const metadata: Metadata = { title: "Releases" };

const DEMO = process.env.NEXT_PUBLIC_DASH_DEMO === "1";

export default async function ReleasesPage() {
  const session = await auth();
  if (!session && !DEMO) redirect("/login");

  return <ReleasesClient demo={!session} />;
}
