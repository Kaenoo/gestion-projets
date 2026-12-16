import { requireAdmin } from "@/lib/admin";
import { AdminNav } from "./AdminNav";

export default async function AdminLayout({ children }: { children: React.ReactNode }) {
  const user = await requireAdmin();
  return (
    <div className="mx-auto max-w-6xl space-y-5">
      <div>
        <h1 className="text-xl font-semibold tracking-tight text-zinc-900 dark:text-zinc-100">Administration</h1>
        <p className="text-xs text-zinc-500 dark:text-zinc-400">Connecté en tant qu’administrateur · {user.email}</p>
      </div>
      <div className="flex flex-col gap-6 md:flex-row md:items-start">
        <AdminNav />
        <div className="min-w-0 flex-1">{children}</div>
      </div>
    </div>
  );
}
