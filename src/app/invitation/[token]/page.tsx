"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import { useToast } from "@/components/ui/ToastProvider";

export default function AcceptInvitation({ params }: { params: Promise<{ token: string }> }) {
  const router = useRouter();
  const toast = useToast();
  const [token, setToken] = useState<string | null>(null);
  const [email, setEmail] = useState("");
  const [invalid, setInvalid] = useState(false);
  const [busy, setBusy] = useState(false);
  const [ok, setOk] = useState(false);

  useEffect(() => {
    let alive = true;
    params.then(async ({ token: t }) => {
      const r = await fetch(`/api/invitation/${t}`);
      if (!alive) return;
      if (!r.ok) {
        setInvalid(true);
        return;
      }
      setToken(t);
      setEmail((await r.json()).email);
    });
    return () => { alive = false; };
  }, [params]);

  return (
    <main className="mx-auto mt-24 max-w-md px-4">
      <div className="rounded-xl border border-zinc-200 bg-white p-6 shadow-[0_1px_2px_rgba(0,0,0,0.04)] dark:border-zinc-800 dark:bg-zinc-900 dark:shadow-none">
        <h1 className="mb-4 text-lg font-semibold tracking-tight text-zinc-900 dark:text-zinc-100">
          Accepter l&apos;invitation
        </h1>
        {invalid ? (
          <p role="alert" className="text-sm text-red-600 dark:text-red-400">
            Lien invalide ou expiré.
          </p>
        ) : ok ? (
          <div className="space-y-3 rounded-lg border border-emerald-200 bg-emerald-50/70 p-4 dark:border-emerald-900/60 dark:bg-emerald-950/30">
            <p className="text-sm text-zinc-800 dark:text-zinc-200">Compte créé. Vous pouvez vous connecter.</p>
            <Button onClick={() => router.push("/login")}>Aller à la connexion</Button>
          </div>
        ) : token ? (
          <form
            className="flex flex-col gap-3"
            onSubmit={async (e) => {
              e.preventDefault();
              setBusy(true);
              const d = new FormData(e.currentTarget);
              try {
                const r = await fetch(`/api/invitation/${token}`, {
                  method: "POST",
                  headers: { "Content-Type": "application/json", Origin: window.location.origin },
                  body: JSON.stringify({ name: d.get("name"), password: d.get("password") }),
                });
                if (!r.ok) throw new Error((await r.json()).error || "Erreur");
                setOk(true);
                toast.success("Compte créé avec succès.");
              } catch (err) {
                toast.error((err as Error).message);
              } finally {
                setBusy(false);
              }
            }}
          >
            <p className="text-xs text-zinc-500 dark:text-zinc-400">Adresse : {email}</p>
            <input name="name" placeholder="Votre nom" required />
            <input name="password" type="password" placeholder="Mot de passe (8 caractères minimum)" minLength={8} required />
            <Button type="submit" loading={busy}>Créer mon compte</Button>
          </form>
        ) : (
          <p className="text-xs text-zinc-500 dark:text-zinc-400">Vérification du lien…</p>
        )}
      </div>
    </main>
  );
}
