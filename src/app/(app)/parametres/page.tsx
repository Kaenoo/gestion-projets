import { cookies } from "next/headers";
import { requireUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { NOTIFICATION_TYPES } from "@/lib/notifications";
import { SettingsClient } from "./SettingsClient";

export default async function ParametresPage() {
  const user = await requireUser();
  const [saved, cookieStore] = await Promise.all([
    db.notificationPref.findMany({ where: { userId: user.id } }),
    cookies(),
  ]);
  const map = new Map(saved.map((s) => [s.type, s]));
  const prefs = NOTIFICATION_TYPES.map((def) => ({
    type: def.type,
    label: def.label,
    description: def.description,
    inApp: map.get(def.type)?.inApp ?? true,
    email: map.get(def.type)?.email ?? true,
  }));
  const sidebarCollapsedDefault = cookieStore.get("sidebar_collapsed")?.value === "1";

  return (
    <div className="mx-auto max-w-5xl space-y-5">
      <div>
        <h1 className="text-xl font-semibold tracking-tight text-zinc-900 dark:text-zinc-100">Paramètres</h1>
        <p className="text-xs text-zinc-500 dark:text-zinc-400">
          Profil, sécurité, apparence et préférences de notifications.
        </p>
      </div>
      <SettingsClient
        initialName={user.name}
        email={user.email}
        hasAvatar={Boolean(user.avatarPath)}
        initialPrefs={prefs}
        initialSidebarCollapsed={sidebarCollapsedDefault}
      />
    </div>
  );
}
