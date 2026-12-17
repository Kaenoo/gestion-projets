/**
 * Protection CSRF (OWASP A05) : vérifie que l'origine d'une requête mutante
 * correspond à l'hôte servi (Origin, Referer de secours, Sec-Fetch-Site).
 */

function allowedHosts(req: Request): Set<string> {
  const candidates = [
    req.headers.get("x-forwarded-host"),
    req.headers.get("host"),
    process.env.APP_URL,
  ].filter((v): v is string => !!v && v.trim().length > 0);

  const hosts = new Set<string>();
  for (const candidate of candidates) {
    let host = candidate.split(",")[0]!.trim().toLowerCase();
    if (candidate === process.env.APP_URL) {
      try {
        host = new URL(candidate).host.toLowerCase();
      } catch {
        // APP_URL invalide : ignoré, Host reste prioritaire.
      }
    }
    if (host) hosts.add(host);
  }
  return hosts;
}

function hostMatches(urlHeader: string, allowed: Set<string>): boolean {
  let parsedHost: string;
  try {
    const parsed = new URL(urlHeader);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return false;
    parsedHost = parsed.host.toLowerCase();
  } catch {
    return false;
  }
  return allowed.has(parsedHost);
}

export function sameOrigin(req: Request): boolean {
  const origin = req.headers.get("origin");
  const allowed = allowedHosts(req);

  if (origin) {
    return hostMatches(origin, allowed);
  }

  // En l'absence d'Origin, un Referer présent doit pointer vers le même hôte.
  const referer = req.headers.get("referer");
  if (referer) {
    if (!hostMatches(referer, allowed)) return false;
  }

  // Sec-Fetch-Site : bloque toute requête cross-site / same-site non same-origin.
  const secFetchSite = req.headers.get("sec-fetch-site");
  return secFetchSite === null || secFetchSite === "same-origin" || secFetchSite === "none";
}
