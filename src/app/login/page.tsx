import { redirect } from "next/navigation";
import { login } from "@/lib/auth";

async function action(form: FormData) {
  "use server";
  const ok = await login(String(form.get("email")), String(form.get("password")));
  redirect(ok ? "/" : "/login?erreur=1");
}
export default async function Login({ searchParams }: { searchParams: Promise<{ erreur?: string }> }) {
  const { erreur } = await searchParams;
  return (
    <main className="mx-auto mt-28 w-full max-w-sm px-4">
      <form
        action={action}
        className="flex flex-col gap-3 rounded-xl border border-zinc-200 bg-white p-6 shadow-[0_1px_2px_rgba(0,0,0,0.04)] dark:border-zinc-800 dark:bg-zinc-900 dark:shadow-none"
      >
        <div className="mb-1">
          <h1 className="text-lg font-semibold tracking-tight text-zinc-900 dark:text-zinc-100">Connexion</h1>
          <p className="text-xs text-zinc-500 dark:text-zinc-400">Accédez à votre espace de gestion de projets.</p>
        </div>
        <input name="email" type="email" placeholder="Adresse e-mail" required />
        <input name="password" type="password" placeholder="Mot de passe" required />
        {erreur && <p role="alert" className="text-xs text-red-600 dark:text-red-400">E-mail ou mot de passe incorrect.</p>}
        <button className="mt-1 rounded-md bg-zinc-900 px-3 py-2 text-sm font-medium text-white transition-colors hover:bg-zinc-800 dark:bg-zinc-100 dark:text-zinc-950 dark:hover:bg-white">
          Se connecter
        </button>
      </form>
    </main>
  );
}
