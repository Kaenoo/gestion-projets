/**
 * Limitation de débit anti-bruteforce (OWASP A07) :
 * fenêtre glissante (sliding window) avec verrouillage temporaire progressif
 * (backoff exponentiel plafonné) et nettoyage automatique borné en mémoire.
 */

export type RateLimitConfig = {
  /** Fenêtre glissante en millisecondes. */
  windowMs: number;
  /** Nombre maximal de tentatives autorisées dans la fenêtre avant verrouillage. */
  maxAttempts: number;
  /** Durée du premier verrouillage en millisecondes. */
  baseLockoutMs: number;
  /** Durée maximale du verrouillage progressif en millisecondes. */
  maxLockoutMs: number;
};

export type RateLimitDecision =
  | { allowed: true; remaining: number; retryAfterSec: 0 }
  | { allowed: false; remaining: 0; retryAfterSec: number };

type Bucket = {
  timestamps: number[];
  lockedUntil: number;
  strikes: number;
  lastSeen: number;
};

const MAX_BUCKETS = 10_000;

export class SlidingWindowLimiter {
  private readonly store = new Map<string, Bucket>();

  private prune(now: number, windowMs: number): void {
    if (this.store.size < MAX_BUCKETS) return;
    for (const [key, bucket] of this.store) {
      const inactive = now - bucket.lastSeen > Math.max(windowMs * 2, 3_600_000);
      if (inactive && bucket.lockedUntil <= now) {
        this.store.delete(key);
      }
    }
    // Éviction LRU simple si le store reste saturé (protection anti-DoS mémoire).
    if (this.store.size >= MAX_BUCKETS) {
      const oldest = [...this.store.entries()]
        .sort((a, b) => a[1].lastSeen - b[1].lastSeen)
        .slice(0, Math.ceil(MAX_BUCKETS * 0.2));
      for (const [key] of oldest) this.store.delete(key);
    }
  }

  private getBucket(key: string, now: number, windowMs: number): Bucket {
    let bucket = this.store.get(key);
    if (!bucket) {
      this.prune(now, windowMs);
      bucket = { timestamps: [], lockedUntil: 0, strikes: 0, lastSeen: now };
      this.store.set(key, bucket);
    }
    const cutoff = now - windowMs;
    if (bucket.timestamps.length > 0) {
      bucket.timestamps = bucket.timestamps.filter((t) => t > cutoff);
    }
    // Réinitialise les strikes après une longue période calme (2× fenêtre après fin de blocage).
    if (bucket.strikes > 0 && bucket.lockedUntil <= now && now - bucket.lastSeen > windowMs * 2) {
      bucket.strikes = 0;
    }
    bucket.lastSeen = now;
    return bucket;
  }

  /** Vérifie si la clé est actuellement bloquée (sans enregistrer de nouvelle tentative). */
  check(key: string, config: RateLimitConfig, now = Date.now()): RateLimitDecision {
    const bucket = this.getBucket(key, now, config.windowMs);
    if (bucket.lockedUntil > now) {
      return {
        allowed: false,
        remaining: 0,
        retryAfterSec: Math.max(1, Math.ceil((bucket.lockedUntil - now) / 1000)),
      };
    }
    const remaining = Math.max(0, config.maxAttempts - bucket.timestamps.length);
    return { allowed: true, remaining, retryAfterSec: 0 };
  }

  /**
   * Enregistre une tentative (ou un échec) et applique le verrouillage progressif
   * dès que le seuil de la fenêtre glissante est atteint.
   */
  record(key: string, config: RateLimitConfig, now = Date.now()): RateLimitDecision {
    const bucket = this.getBucket(key, now, config.windowMs);
    if (bucket.lockedUntil > now) {
      return {
        allowed: false,
        remaining: 0,
        retryAfterSec: Math.max(1, Math.ceil((bucket.lockedUntil - now) / 1000)),
      };
    }

    bucket.timestamps.push(now);
    if (bucket.timestamps.length >= config.maxAttempts) {
      bucket.strikes += 1;
      const lockoutMs = Math.min(
        config.maxLockoutMs,
        config.baseLockoutMs * Math.pow(2, bucket.strikes - 1),
      );
      bucket.lockedUntil = now + lockoutMs;
      bucket.timestamps = [];
      return {
        allowed: false,
        remaining: 0,
        retryAfterSec: Math.max(1, Math.ceil(lockoutMs / 1000)),
      };
    }

    return {
      allowed: true,
      remaining: Math.max(0, config.maxAttempts - bucket.timestamps.length),
      retryAfterSec: 0,
    };
  }

  /** Consomme une tentative immédiatement (check + record atomique pour les endpoints généraux). */
  consume(key: string, config: RateLimitConfig, now = Date.now()): RateLimitDecision {
    const current = this.check(key, config, now);
    if (!current.allowed) return current;
    const bucket = this.getBucket(key, now, config.windowMs);
    bucket.timestamps.push(now);
    if (bucket.timestamps.length > config.maxAttempts) {
      bucket.strikes += 1;
      const lockoutMs = Math.min(
        config.maxLockoutMs,
        config.baseLockoutMs * Math.pow(2, bucket.strikes - 1),
      );
      bucket.lockedUntil = now + lockoutMs;
      bucket.timestamps = [];
      return {
        allowed: false,
        remaining: 0,
        retryAfterSec: Math.max(1, Math.ceil(lockoutMs / 1000)),
      };
    }
    return {
      allowed: true,
      remaining: Math.max(0, config.maxAttempts - bucket.timestamps.length),
      retryAfterSec: 0,
    };
  }

  /** Réinitialise une clé (ex. après une authentification réussie). */
  reset(key: string): void {
    this.store.delete(key);
  }

  /** Réinitialise tout le store (utile pour les tests unitaires). */
  clear(): void {
    this.store.clear();
  }
}

const g = globalThis as unknown as { __rateLimiter?: SlidingWindowLimiter };
export const rateLimiter = (g.__rateLimiter ??= new SlidingWindowLimiter());

/** Politiques de rate-limiting par route critique. */
export const RATE_LIMITS = {
  loginEmail: {
    windowMs: 15 * 60_000,
    maxAttempts: 5,
    baseLockoutMs: 60_000,
    maxLockoutMs: 15 * 60_000,
  },
  loginIp: {
    windowMs: 15 * 60_000,
    maxAttempts: 10,
    baseLockoutMs: 60_000,
    maxLockoutMs: 15 * 60_000,
  },
  invitation: {
    windowMs: 15 * 60_000,
    maxAttempts: 15,
    baseLockoutMs: 60_000,
    maxLockoutMs: 15 * 60_000,
  },
  passwordChange: {
    windowMs: 15 * 60_000,
    maxAttempts: 5,
    baseLockoutMs: 60_000,
    maxLockoutMs: 15 * 60_000,
  },
  smtpTest: {
    windowMs: 15 * 60_000,
    maxAttempts: 5,
    baseLockoutMs: 60_000,
    maxLockoutMs: 15 * 60_000,
  },
} as const satisfies Record<string, RateLimitConfig>;

/** Construit une réponse HTTP 429 standard avec en-tête Retry-After. */
export function rateLimitResponse(retryAfterSec: number): Response {
  return Response.json(
    {
      error: `Trop de tentatives. Veuillez réessayer dans ${retryAfterSec} seconde${retryAfterSec > 1 ? "s" : ""}.`,
      retryAfterSec,
    },
    {
      status: 429,
      headers: {
        "Retry-After": String(retryAfterSec),
        "Cache-Control": "no-store",
      },
    },
  );
}
