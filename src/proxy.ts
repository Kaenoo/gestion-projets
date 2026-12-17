import { NextResponse, type NextRequest } from "next/server";
import { sameOrigin } from "./lib/origin";

const CSP_DIRECTIVES = [
  "default-src 'self'",
  "script-src 'self' 'unsafe-inline'",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob:",
  "font-src 'self'",
  "connect-src 'self'",
  "object-src 'none'",
  "frame-ancestors 'none'",
  "base-uri 'self'",
  "form-action 'self'",
].join("; ");

const MUTATING_METHODS = new Set(["POST", "PUT", "PATCH", "DELETE"]);

/**
 * Défense en profondeur uniquement (convention Next.js 16 `proxy.ts`) :
 * - Pose les en-têtes de sécurité HTTP (dont HSTS si COOKIE_SECURE=true)
 * - Bloque les requêtes mutantes cross-origin sur /api/**
 * IMPORTANT (Zero-trust) : l'authentification et le RBAC restent systématiquement
 * vérifiés côté serveur dans chaque Route Handler et Server Component.
 */
export function proxy(req: NextRequest) {
  if (req.nextUrl.pathname.startsWith("/api/") && MUTATING_METHODS.has(req.method)) {
    if (!sameOrigin(req)) {
      return NextResponse.json({ error: "Origine refusée" }, { status: 403 });
    }
  }

  const res = NextResponse.next();
  const isBinaryDownload =
    req.nextUrl.pathname.startsWith("/api/attachments/") ||
    req.nextUrl.pathname === "/api/me/avatar" ||
    /^\/api\/users\/[^/]+\/avatar$/.test(req.nextUrl.pathname);
  res.headers.set("Content-Security-Policy", isBinaryDownload ? "default-src 'none'; sandbox" : CSP_DIRECTIVES);
  res.headers.set("X-Content-Type-Options", "nosniff");
  res.headers.set("X-Frame-Options", "DENY");
  res.headers.set("Referrer-Policy", "strict-origin-when-cross-origin");
  res.headers.set(
    "Permissions-Policy",
    "camera=(), microphone=(), geolocation=(), payment=(), usb=(), browsing-topics=()",
  );
  res.headers.set("X-DNS-Prefetch-Control", "off");
  if (process.env.COOKIE_SECURE === "true") {
    res.headers.set("Strict-Transport-Security", "max-age=31536000; includeSubDomains");
  }
  return res;
}

export const config = {
  matcher: ["/((?!_next/static|_next/image|favicon.ico).*)"],
};
