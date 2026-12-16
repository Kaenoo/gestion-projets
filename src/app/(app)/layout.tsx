import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { requireUser } from "@/lib/auth";
import { shellData } from "@/lib/shell-data";
import { AppShell } from "@/components/layout/AppShell";

export default async function AuthenticatedLayout({ children }: { children: React.ReactNode }) {
  await requireUser();
  const shell = await shellData();
  if (!shell) redirect("/login");
  const jar = await cookies();
  const initialCollapsed = jar.get("sidebarCollapsed")?.value === "1";

  return (
    <AppShell
      user={shell.user}
      spaces={shell.spaces}
      projects={shell.projects}
      initialCollapsed={initialCollapsed}
    >
      {children}
    </AppShell>
  );
}
