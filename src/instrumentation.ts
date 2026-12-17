/**
 * Hook de démarrage Next.js : valide les secrets critiques en fail-fast
 * avant de servir toute requête en production.
 */
export async function register() {
  if (process.env.NEXT_RUNTIME === "nodejs") {
    const { assertRuntimeSecrets } = await import("./lib/env");
    assertRuntimeSecrets();
  }
}
