"use client";

import { useState } from "react";
import { Mail, Send } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/switch";
import { useToast } from "@/components/ui/ToastProvider";

type SmtpData = {
  enabled: boolean;
  host: string;
  port: number;
  encryption: "NONE" | "STARTTLS" | "TLS";
  username: string;
  fromEmail: string;
  hasPassword: boolean;
};

export function SmtpForm({ initial, adminEmail }: { initial: SmtpData; adminEmail: string }) {
  const toast = useToast();
  const [cfg, setCfg] = useState(initial);
  const [password, setPassword] = useState("");
  const [testEmail, setTestEmail] = useState(adminEmail);
  const [busy, setBusy] = useState(false);
  const [testing, setTesting] = useState(false);

  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    try {
      const r = await fetch("/api/admin/smtp", {
        method: "PUT",
        headers: { "Content-Type": "application/json", Origin: window.location.origin },
        body: JSON.stringify({
          enabled: cfg.enabled,
          host: cfg.host,
          port: Number(cfg.port),
          encryption: cfg.encryption,
          username: cfg.username,
          password: password || undefined,
          fromEmail: cfg.fromEmail,
        }),
      });
      const json = (await r.json().catch(() => ({}))) as { error?: string };
      if (!r.ok) throw new Error(json.error || "Enregistrement impossible");
      if (password) {
        setCfg((prev) => ({ ...prev, hasPassword: true }));
        setPassword("");
      }
      toast.success("Configuration SMTP enregistrée.");
    } catch (err) {
      toast.error((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const sendTest = async () => {
    setTesting(true);
    try {
      const r = await fetch("/api/admin/smtp/test", {
        method: "POST",
        headers: { "Content-Type": "application/json", Origin: window.location.origin },
        body: JSON.stringify({ to: testEmail.trim() || adminEmail }),
      });
      const json = (await r.json().catch(() => ({}))) as { error?: string; to?: string };
      if (!r.ok) throw new Error(json.error || "Échec de l'envoi de test");
      toast.success(`E-mail de test envoyé à ${json.to}.`);
    } catch (err) {
      toast.error((err as Error).message);
    } finally {
      setTesting(false);
    }
  };

  return (
    <div className="space-y-5">
      <section className="rounded-xl border border-zinc-200 bg-white p-5 shadow-[0_1px_2px_rgba(0,0,0,0.04)] dark:border-zinc-800 dark:bg-zinc-900 dark:shadow-none">
        <div className="mb-4 flex items-center justify-between gap-4 border-b border-zinc-100 pb-4 dark:border-zinc-800">
          <div className="flex items-center gap-2.5">
            <Mail size={17} className="text-zinc-600 dark:text-zinc-400" />
            <div>
              <h2 className="text-base font-semibold text-zinc-900 dark:text-zinc-100">Serveur SMTP interne</h2>
              <p className="text-xs text-zinc-500 dark:text-zinc-400">
                Désactivé ou non configuré, les notifications basculent silencieusement sur la boîte de réception in-app uniquement.
              </p>
            </div>
          </div>
          <div className="flex items-center gap-2">
            <span className="text-xs text-zinc-500">{cfg.enabled ? "Activé" : "Désactivé"}</span>
            <Switch
              checked={cfg.enabled}
              aria-label="Activer l'envoi SMTP"
              onClick={() => setCfg((prev) => ({ ...prev, enabled: !prev.enabled }))}
            />
          </div>
        </div>

        <form onSubmit={save} className="space-y-4">
          <div className="grid gap-3 sm:grid-cols-3">
            <label className="block space-y-1 text-xs sm:col-span-2">
              <span className="font-medium text-zinc-700 dark:text-zinc-300">Hôte SMTP</span>
              <input
                value={cfg.host}
                onChange={(e) => setCfg({ ...cfg, host: e.target.value })}
                placeholder="smtp.interne.local"
                className="w-full"
              />
            </label>
            <label className="block space-y-1 text-xs">
              <span className="font-medium text-zinc-700 dark:text-zinc-300">Port</span>
              <input
                type="number"
                min={1}
                max={65535}
                value={cfg.port}
                onChange={(e) => setCfg({ ...cfg, port: Number(e.target.value) || 587 })}
                className="w-full"
              />
            </label>
          </div>

          <div className="grid gap-3 sm:grid-cols-2">
            <label className="block space-y-1 text-xs">
              <span className="font-medium text-zinc-700 dark:text-zinc-300">Chiffrement</span>
              <select
                value={cfg.encryption}
                onChange={(e) => setCfg({ ...cfg, encryption: e.target.value as SmtpData["encryption"] })}
                className="w-full"
              >
                <option value="STARTTLS">STARTTLS (port 587 recommandé)</option>
                <option value="TLS">TLS implicite (port 465)</option>
                <option value="NONE">Aucun (relais interne de confiance)</option>
              </select>
            </label>
            <label className="block space-y-1 text-xs">
              <span className="font-medium text-zinc-700 dark:text-zinc-300">Adresse expéditeur</span>
              <input
                type="email"
                value={cfg.fromEmail}
                onChange={(e) => setCfg({ ...cfg, fromEmail: e.target.value })}
                placeholder="projets@example.com"
                className="w-full"
              />
            </label>
          </div>

          <div className="grid gap-3 sm:grid-cols-2">
            <label className="block space-y-1 text-xs">
              <span className="font-medium text-zinc-700 dark:text-zinc-300">Utilisateur SMTP (facultatif)</span>
              <input
                value={cfg.username}
                onChange={(e) => setCfg({ ...cfg, username: e.target.value })}
                placeholder="identifiant"
                className="w-full"
              />
            </label>
            <label className="block space-y-1 text-xs">
              <span className="font-medium text-zinc-700 dark:text-zinc-300">
                Mot de passe SMTP {cfg.hasPassword ? "(enregistré et chiffré)" : "(facultatif)"}
              </span>
              <input
                type="password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder={cfg.hasPassword ? "Laisser vide pour conserver l'actuel" : "Mot de passe"}
                className="w-full"
              />
            </label>
          </div>

          <div className="flex flex-wrap items-center gap-2 pt-2">
            <Button type="submit" loading={busy}>
              {busy ? "Enregistrement…" : "Enregistrer la configuration"}
            </Button>
          </div>
        </form>
      </section>

      <section className="rounded-xl border border-zinc-200 bg-white p-5 shadow-[0_1px_2px_rgba(0,0,0,0.04)] dark:border-zinc-800 dark:bg-zinc-900 dark:shadow-none">
        <h3 className="mb-2 text-sm font-semibold text-zinc-900 dark:text-zinc-100">Tester la configuration</h3>
        <p className="mb-3 text-xs text-zinc-500 dark:text-zinc-400">
          Enregistrez vos paramètres puis envoyez un message de test pour vérifier la connexion au relais SMTP.
        </p>
        <div className="flex flex-wrap items-center gap-2">
          <input
            type="email"
            value={testEmail}
            onChange={(e) => setTestEmail(e.target.value)}
            aria-label="Destinataire du test SMTP"
            className="min-w-60 flex-1"
          />
          <Button type="button" variant="outline" loading={testing} disabled={!cfg.host} onClick={() => void sendTest()}>
            {!testing && <Send size={14} />}
            {testing ? "Envoi…" : "Envoyer un e-mail de test"}
          </Button>
        </div>
      </section>
    </div>
  );
}
