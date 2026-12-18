import { redirect } from "next/navigation";
import { getAuthContextFromCookies } from "@/server/security/session";

export const dynamic = "force-dynamic";

export default async function RootPage() {
  try {
    const ctx = await getAuthContextFromCookies();
    if (ctx) {
      redirect("/console");
    }
  } catch {
    // Database may not be initialized yet; direct user to login screen.
  }

  redirect("/login");
}
