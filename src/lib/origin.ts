/** Protection CSRF : vérifie que l'origine d'une écriture correspond à l'hôte servi. */
export function sameOrigin(req: Request): boolean {
  const origin = req.headers.get("origin");

  if (!origin) {
    // Navigateurs : Origin est envoyé sur les POST cross-site ; Sec-Fetch-Site
    // permet aussi de distinguer une navigation same-site d'une requête suspecte.
    const secFetchSite = req.headers.get("sec-fetch-site");
    return secFetchSite === null || secFetchSite === "same-origin" || secFetchSite === "none";
  }

  let originHost: string;
  try {
    originHost = new URL(origin).host.toLowerCase();
  } catch {
    return false;
  }

  // Accès LAN : l'en-tête Host (ou X-Forwarded-Host derrière un proxy local)
  // porte le nom/IP + port utilisés par le client, pas l'adresse de liaison 0.0.0.0.
  const candidates = [
    req.headers.get("x-forwarded-host"),
    req.headers.get("host"),
    process.env.APP_URL,
  ].filter((v): v is string => !!v && v.trim().length > 0);

  for (const candidate of candidates) {
    let host = candidate.split(",")[0]!.trim().toLowerCase();
    if (candidate === process.env.APP_URL) {
      try {
        host = new URL(candidate).host.toLowerCase();
      } catch {
        // APP_URL invalide : ignoré, Host reste prioritaire.
      }
    }
    if (host === originHost) return true;
  }

  return false;
}
