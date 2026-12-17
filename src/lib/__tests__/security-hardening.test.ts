import { describe, expect, it } from "vitest";
import { SlidingWindowLimiter } from "../rate-limit";
import { buildAuditEntry } from "../audit-log";
import { validateEncryptionKeyValue, validateRuntimeSecrets } from "../env";
import { sameOrigin } from "../origin";
import { normalizeMarkdown, sanitizeMarkdown } from "../markdown";
import { validateAttachment } from "../file-validation";
import { attachmentHeaders } from "../attachment-storage";

describe("SlidingWindowLimiter (OWASP A07)", () => {
  const cfg = {
    windowMs: 60_000,
    maxAttempts: 3,
    baseLockoutMs: 30_000,
    maxLockoutMs: 120_000,
  };

  it("bloque après dépassement de fenêtre avec verrouillage progressif exponentiel", () => {
    const limiter = new SlidingWindowLimiter();
    let t = 1_000_000;

    expect(limiter.record("k", cfg, t).allowed).toBe(true);
    expect(limiter.record("k", cfg, t + 1000).allowed).toBe(true);
    const third = limiter.record("k", cfg, t + 2000);
    expect(third.allowed).toBe(false);
    expect(third.retryAfterSec).toBe(30);

    // Pendant le verrouillage : toujours bloqué
    expect(limiter.check("k", cfg, t + 10_000).allowed).toBe(false);

    // Après expiration du 1er verrouillage (30s) -> second dépassement = 60s
    t += 35_000;
    expect(limiter.check("k", cfg, t).allowed).toBe(true);
    limiter.record("k", cfg, t);
    limiter.record("k", cfg, t + 100);
    const secondStrike = limiter.record("k", cfg, t + 200);
    expect(secondStrike.allowed).toBe(false);
    expect(secondStrike.retryAfterSec).toBe(60);

    // Après reset (ex. login réussi), tout repart à zéro
    limiter.reset("k");
    expect(limiter.check("k", cfg, t + 500).allowed).toBe(true);
  });

  it("fait glisser la fenêtre temporelle pour expirer les anciennes tentatives", () => {
    const limiter = new SlidingWindowLimiter();
    limiter.record("s", cfg, 0);
    limiter.record("s", cfg, 10_000);
    // À t=65_000, la 1re tentative (t=0) est sortie de la fenêtre de 60s, tandis que t=10_000 y reste
    const res = limiter.record("s", cfg, 65_000);
    expect(res.allowed).toBe(true);
    expect(res.remaining).toBe(1);
  });
});

describe("Audit Log JSON & rédaction des secrets (OWASP A09)", () => {
  it("produit une entrée JSON structurée et rédige récursivement tout secret", () => {
    const entry = buildAuditEntry({
      event: "auth.login.failure",
      outcome: "failure",
      actorEmail: "alice@example.com",
      ip: "10.0.0.5",
      meta: {
        password: "SuperSecretPassword!",
        nested: {
          invitationToken: "abc123456",
          sessionCookie: "session=xyz",
          encryptionKey: "deadbeef",
          safeField: "ok",
        },
        headerValue: "Bearer eyJhbGciOi...",
      },
    });

    expect(entry.channel).toBe("security_audit");
    expect(entry.event).toBe("auth.login.failure");
    expect(entry.level).toBe("warn");
    const serialized = JSON.stringify(entry);
    expect(serialized).not.toContain("SuperSecretPassword!");
    expect(serialized).not.toContain("abc123456");
    expect(serialized).not.toContain("session=xyz");
    expect(serialized).not.toContain("deadbeef");
    expect(serialized).not.toContain("eyJhbGciOi");
    expect(serialized).toContain("[REDACTED]");
    expect(serialized).toContain("safeField");
  });
});

describe("Fail-fast secrets en production (OWASP A02/A05)", () => {
  it("refuse les clés absentes, courtes, d'exemple ou sans entropie", () => {
    expect(validateEncryptionKeyValue(undefined).ok).toBe(false);
    expect(validateEncryptionKeyValue("trop-courte").ok).toBe(false);
    expect(validateEncryptionKeyValue("changez-cette-cle-secrete-en-production").ok).toBe(false);
    expect(validateEncryptionKeyValue("a".repeat(64)).ok).toBe(false);
    expect(
      validateEncryptionKeyValue("9f86d081884c7d659a2feaa0c55ad015a3bf4f1b2b0b822cd15d6c15b0f00a08").ok,
    ).toBe(true);
  });

  it("n'échoue pas pendant la phase de build Next.js mais bloque au runtime production", () => {
    expect(
      validateRuntimeSecrets({ NODE_ENV: "production", NEXT_PHASE: "phase-production-build" } as NodeJS.ProcessEnv).ok,
    ).toBe(true);
    expect(
      validateRuntimeSecrets({ NODE_ENV: "production" } as NodeJS.ProcessEnv).ok,
    ).toBe(false);
    expect(
      validateRuntimeSecrets({
        NODE_ENV: "production",
        DATABASE_URL: "postgresql://app:pw@db:5432/gestion",
        APP_ENCRYPTION_KEY: "9f86d081884c7d659a2feaa0c55ad015a3bf4f1b2b0b822cd15d6c15b0f00a08",
      } as NodeJS.ProcessEnv).ok,
    ).toBe(true);
  });
});

describe("Protection CSRF Referer + Origin (OWASP A05)", () => {
  it("rejette un Referer cross-origin lorsque Origin est absent", () => {
    const bad = new Request("http://0.0.0.0:3000/api/me/password", {
      method: "POST",
      headers: { host: "projets.local:3000", referer: "https://evil.example/attack" },
    });
    expect(sameOrigin(bad)).toBe(false);

    const good = new Request("http://0.0.0.0:3000/api/me/password", {
      method: "POST",
      headers: { host: "projets.local:3000", referer: "http://projets.local:3000/parametres" },
    });
    expect(sameOrigin(good)).toBe(true);
  });
});

describe("Assainissement XSS Markdown (OWASP A03)", () => {
  it("supprime <script>, <iframe>, <svg>, onerror= et liens javascript:", () => {
    const dirty =
      'Texte normal <script>alert(1)</script> <iframe src="http://evil"></iframe> ' +
      '<img src=x onerror="alert(2)"> [clic](javascript:alert(3)) <svg onload=alert(4)></svg>';
    const clean = sanitizeMarkdown(dirty);
    expect(clean).not.toMatch(/<script/i);
    expect(clean).not.toMatch(/<iframe/i);
    expect(clean).not.toMatch(/<svg/i);
    expect(clean).not.toMatch(/onerror\s*=/i);
    expect(clean).not.toMatch(/javascript:/i);
    expect(clean).toContain("Texte normal");
    expect(normalizeMarkdown("**Gras** et [doc](https://example.com)")).toBe(
      "**Gras** et [doc](https://example.com)",
    );
  });
});

describe("Durcissement upload & téléchargement pièces jointes (OWASP A03)", () => {
  const pngBytes = new Uint8Array(Buffer.from("89504e470d0a1a0a0000000d49484452", "hex"));

  it("refuse SVG, HTML, JS et extension mensongère avec magic bytes PNG", () => {
    expect(
      validateAttachment(
        { name: "xss.svg", type: "image/svg+xml" },
        new TextEncoder().encode("<svg onload=alert(1)></svg>"),
      ),
    ).toBeNull();
    expect(
      validateAttachment({ name: "xss.svg", type: "image/png" }, pngBytes),
    ).toBeNull();
    expect(
      validateAttachment(
        { name: "page.html", type: "text/html" },
        new TextEncoder().encode("<html><script>alert(1)</script></html>"),
      ),
    ).toBeNull();
    expect(
      validateAttachment({ name: "photo.jpg", type: "image/png" }, pngBytes),
    ).toBeNull();
    expect(
      validateAttachment({ name: "photo.png", type: "image/png" }, pngBytes)?.ext,
    ).toBe("png");
  });

  it("force Content-Disposition: attachment + nosniff + sandbox sur types non matriciels et encode UTF-8", () => {
    const svgHeaders = attachmentHeaders("image/svg+xml", "danger.svg", true);
    expect(svgHeaders["Content-Disposition"]).toMatch(/^attachment;/);
    expect(svgHeaders["X-Content-Type-Options"]).toBe("nosniff");
    expect(svgHeaders["Content-Security-Policy"]).toContain("sandbox");

    const pdfHeaders = attachmentHeaders("application/pdf", "Contrat été € 2026.pdf", true);
    expect(pdfHeaders["Content-Disposition"]).toMatch(/^attachment;/);
    expect(pdfHeaders["Content-Disposition"]).toContain("filename*=UTF-8''");

    const pngHeaders = attachmentHeaders("image/png", "aperçu.png", true);
    expect(pngHeaders["Content-Disposition"]).toMatch(/^inline;/);
  });
});
