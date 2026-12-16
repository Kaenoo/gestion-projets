"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { FolderTree, Mail, Users, UsersRound } from "lucide-react";
import { cn } from "@/lib/utils";

const ADMIN_TABS = [
  { href: "/admin/users", label: "Utilisateurs", hint: "Comptes, accès et invitations", icon: Users },
  { href: "/admin/groups", label: "Groupes", hint: "Équipes et droits collectifs", icon: UsersRound },
  { href: "/admin/spaces", label: "Espaces", hint: "Espaces, membres et groupes", icon: FolderTree },
  { href: "/admin/smtp", label: "SMTP", hint: "Envoi d’e-mails interne", icon: Mail },
];

export function AdminNav() {
  const pathname = usePathname();
  return (
    <nav aria-label="Sections d’administration" className="flex shrink-0 gap-1 overflow-x-auto md:w-56 md:flex-col">
      {ADMIN_TABS.map((tab) => {
        const active = pathname === tab.href || pathname.startsWith(`${tab.href}/`);
        const Icon = tab.icon;
        return (
          <Link
            key={tab.href}
            href={tab.href}
            aria-current={active ? "page" : undefined}
            className={cn(
              "flex items-start gap-2.5 rounded-md px-3 py-2 text-left text-sm whitespace-nowrap transition-colors",
              active
                ? "bg-zinc-200/70 font-medium text-zinc-950 dark:bg-white/10 dark:text-white"
                : "text-zinc-600 hover:bg-zinc-100 hover:text-zinc-900 dark:text-zinc-400 dark:hover:bg-white/[0.06] dark:hover:text-zinc-100",
            )}
          >
            <Icon size={16} className="mt-0.5 shrink-0 opacity-80" />
            <span className="min-w-0">
              <span className="block font-medium leading-tight">{tab.label}</span>
              <span className="block text-xs font-normal text-zinc-500 dark:text-zinc-400">{tab.hint}</span>
            </span>
          </Link>
        );
      })}
    </nav>
  );
}
