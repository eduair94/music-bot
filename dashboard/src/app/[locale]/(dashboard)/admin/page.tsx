import AdminConsole from "@/components/admin/AdminConsole";
import { isOwnerSession } from "@/lib/admin-auth";
import type { Metadata } from "next";
import { redirect } from "next/navigation";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Admin",
  robots: { index: false, follow: false }
};

export default async function AdminPage() {
  if (!(await isOwnerSession())) redirect("/dashboard");
  // .site re-points the console's studio tokens to the bill's: the console sits
  // inside the dashboard's .fest stock, where the dark studio values went unread.
  return (
    <div className="site shell-wide py-8">
      <AdminConsole />
    </div>
  );
}
