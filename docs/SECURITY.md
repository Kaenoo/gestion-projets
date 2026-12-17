# Dossier Sécurité — Gestion de projets (Niveau Entreprise)

Ce document synthétise l'architecture de sécurité, la couverture **OWASP Top 10**, le durcissement de la stack (**Next.js 15 / Node.js 22 / Prisma / PostgreSQL 16 / Docker**), les recommandations de déploiement HTTPS et la politique de gestion des secrets et vulnérabilités.

L'application fonctionne en mode **100 % autonome / offline** : aucune police, script, image, télémétrie ou API externe n'est sollicitée par le client ou le serveur.

---

## 1. Matrice de couverture OWASP Top 10

| Risque OWASP | Mesures concrètes implémentées | Références code |
|---|---|---|
| **A01 — Broken Access Control** | Modèle **Zero-trust côté serveur** : chaque Route Handler et chaque Server Component vérifie la session et le RBAC multi-sources (Admin global, rôle direct projet, rôle espace, groupes projet/espace, visibilité). Contrôle anti-IDOR systématique sur tous les sous-objets (`taskId`, `attachmentId`, `milestoneId`, `epicId`, `statusId`, `fieldId`, `tagId`, `filterId`, `templateId`, `entryId`, `itemId`). Vérification CSRF et authentification **avant** tout accès base de données (pas d'oracle d'existence non authentifié). Protection des modèles de tâche (`isTemplate`) réservée aux Chefs de projet (`MANAGER`). | `src/lib/api-guard.ts`, `src/lib/task-guard.ts`, `src/lib/permissions.ts`, `src/lib/rbac.ts`, `src/app/api/**` |
| **A02 — Cryptographic Failures** | Mots de passe hachés via **Argon2** (`@node-rs/argon2`). Jetons de session aléatoires 256 bits (`randomBytes(32)`) stockés en **SHA-256** uniquement en base. Mot de passe SMTP chiffré au repos en **AES-256-GCM** avec IV aléatoire 96 bits + tag d'authentification. Validation **fail-fast** en production de `APP_ENCRYPTION_KEY` (≥ 32 caractères, entropie minimale, refus des valeurs d'exemple). | `src/lib/auth-providers/local.ts`, `src/lib/crypto.ts`, `src/lib/env.ts`, `src/instrumentation.ts`, `docker/entrypoint.sh` |
| **A03 — Injection (SQL, XSS, CSV, Fichiers)** | **SQL :** requêtes strictement paramétrées via Prisma ORM (seule requête SQL brute : `SELECT 1` statique dans `/api/health`). **XSS :** zéro `dangerouslySetInnerHTML` sur données utilisateur ; éditeur TipTap (schéma ProseMirror strict, liens limités à `http`/`https`/`mailto`, `rel="noopener noreferrer nofollow"`) + assainissement défensif Markdown supprimant `<script>`, `<iframe>`, `<svg>`, `onerror=`, `javascript:`. **Uploads :** validation stricte par **magic bytes** + correspondance extension/MIME + liste d'exclusion explicite des types actifs (`SVG`, `HTML`, `XML`, `JS`), noms de fichiers en UUID pur hors `/public` (anti Path Traversal), limite stricte (10 Mo PJ / 2 Mo avatars), `Content-Disposition: attachment` forcé hors images matricielles sûres (`PNG`/`JPEG`/`WebP`/`GIF`), `X-Content-Type-Options: nosniff` et `CSP: default-src 'none'; sandbox`. **CSV :** neutralisation des formules (`=`, `+`, `-`, `@`, `\t`, `\r`) préfixées par `'`. | `src/lib/markdown.ts`, `src/components/tasks/RichTextEditor.tsx`, `src/lib/file-validation.ts`, `src/lib/attachment-storage.ts`, `src/lib/avatar-storage.ts`, `src/lib/csv.ts` |
| **A04 — Insecure Design** | Transactions `Serializable` pour les invariants critiques (dernier administrateur actif, dernier chef de projet actif, liens d'invitation à usage unique, cycles de dépendances et sous-tâches, rééquilibrage des rangs). Confirmation chiffrée (`expectedCount`) obligatoire sur les suppressions de masse par statut. | `src/lib/admin-guards.ts`, `src/lib/rbac.ts`, `src/lib/dependencies.ts`, `src/app/api/invitation/[token]/route.ts`, `src/app/api/projects/[id]/statuses/[statusId]/tasks/route.ts` |
| **A05 — Security Misconfiguration** | En-têtes HTTP stricts (`Content-Security-Policy` sans `'unsafe-eval'`, `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy: strict-origin-when-cross-origin`, `Permissions-Policy` restrictif, `X-DNS-Prefetch-Control: off`), `poweredByHeader: false`, `Strict-Transport-Security` conditionné à `COOKIE_SECURE=true`. Protection CSRF (`Origin` + `Referer` + `Sec-Fetch-Site`) en défense en profondeur (middleware + chaque handler). Aucune stack trace Prisma/SQL renvoyée en production. Conteneur exécuté sous utilisateur non-root (`nextjs`), `no-new-privileges`, `cap_drop: [ALL]`, limites mémoire/CPU. | `next.config.ts`, `src/middleware.ts`, `src/lib/origin.ts`, `src/lib/smtp.ts`, `Dockerfile`, `docker-compose.yml` |
| **A06 — Vulnerable & Outdated Components** | Pipeline CI GitHub Actions exécutant `npm audit --omit=dev --audit-level=high` et scan d'image Docker **Trivy** (`HIGH`/`CRITICAL`) sur chaque push/PR sur `main`. Veille automatisée hebdomadaire via **Dependabot** (`npm`, `docker`, `github-actions`). | `.github/workflows/ci.yml`, `.github/dependabot.yml` |
| **A07 — Identification & Authentication Failures** | Rate-limiting par **fenêtre glissante** (IP + e-mail/compte) avec **verrouillage temporaire progressif** (backoff exponentiel 60s → 15 min) + filet persistant PostgreSQL (`LoginAttempt`) sur `/api/auth/login`, `/login`, `/api/invitation/[token]`, `/api/me/password` et `/api/admin/smtp/test`. Cookies `HttpOnly`, `SameSite=Lax`, `Secure` (piloté par `COOKIE_SECURE`). **Rotation de session** à chaque connexion, expiration glissante (7j) bornée par expiration absolue (30j), révocation immédiate sur désactivation, changement de rôle ou changement/réinitialisation de mot de passe. | `src/lib/rate-limit.ts`, `src/lib/auth.ts`, `src/lib/auth-providers/local.ts`, `src/app/api/auth/login/route.ts`, `src/app/api/me/password/route.ts`, `src/app/api/invitation/[token]/route.ts` |
| **A08 — Software & Data Integrity Failures** | `npm ci` verrouillé par `package-lock.json`, migrations Prisma versionnées (`prisma migrate deploy`), contrôle d'intégrité des sauvegardes (`pg_restore --list`, `tar -tzf`, `SHA256SUMS`) avant toute restauration. | `Dockerfile`, `docker/entrypoint.sh`, `scripts/backup.sh`, `scripts/restore.sh` |
| **A09 — Security Logging & Monitoring Failures** | Journalisation d'audit structurée **JSON mono-ligne** sur `stdout` (`channel: "security_audit"`), collectable par Docker / SIEM (Loki, ELK, Splunk, Graylog) pour tous les événements sensibles : authentification réussie/échouée, déconnexion, rate-limit, blocage CSRF, gestion utilisateurs/rôles/groupes, changement/réinitialisation mot de passe, configuration/test SMTP, suppression projet, suppression de masse, exports CSV/JSON. Rédaction récursive garantissant qu'aucun mot de passe, token, cookie ou clé n'est jamais journalisé. Sonde publique `/api/health` sans fuite de détails. | `src/lib/audit-log.ts`, `src/app/api/health/route.ts` |
| **A10 — Server-Side Request Forgery (SSRF)** | Aucune requête réseau sortante initiée par les utilisateurs standard. Seule la configuration SMTP (réservée exclusivement aux `ADMIN` globaux) établit une connexion sortante avec timeouts stricts (`5s`/`10s`), validation de l'adresse expéditeur (anti-injection CR/LF) et limitation de débit sur `/api/admin/smtp/test`. | `src/lib/smtp.ts`, `src/app/api/admin/smtp/route.ts`, `src/app/api/admin/smtp/test/route.ts` |

---

## 2. Sécurité PostgreSQL & Conteneurs

### PostgreSQL 16
- **Isolation réseau stricte :** en production (`docker-compose.yml`), le port `5432` n'est **jamais publié** sur la machine hôte ; la base est uniquement joignable sur le réseau interne Docker `internal`. L'exposition locale `127.0.0.1:5432` est strictement cantonnée à `docker-compose.dev.yml`.
- **Authentification :** `scram-sha-256` forcé à l'initialisation (`--auth-host=scram-sha-256 --auth-local=scram-sha-256`) et au runtime (`-c password_encryption=scram-sha-256`).
- **Protection anti-DoS / requêtes lentes :**
  - `statement_timeout = 15000` (15 secondes max par requête SQL)
  - `lock_timeout = 5000` (5 secondes max en attente de verrou)
  - `idle_in_transaction_session_timeout = 30000` (30 secondes max en transaction inactive)
  - `max_connections = 50` côté PostgreSQL et pool Prisma borné (`connection_limit=15&pool_timeout=15`).
- **Intégrité référentielle :** contraintes `ON DELETE CASCADE` / `ON DELETE SET NULL` systématiquement définies dans `prisma/schema.prisma` (et protection `RESTRICT` sur `Task.owner`).

### Conteneurs Docker
- **Exécution non-root :** `Dockerfile` bascule vers l'utilisateur dédié `nextjs` (sans shell interactif `/usr/sbin/nologin`) ; seul `/app/uploads` est accessible en écriture.
- **Privilèges minimaux :** `security_opt: ["no-new-privileges:true"]` sur `app` et `db`, `cap_drop: ["ALL"]` sur `app`.
- **Quotas ressources & logs :** plafonds mémoire (`1024M`) et CPU (`2.0`) sur chaque service ; rotation des logs Docker JSON (`max-size: 10m`, `max-file: 5`).
- **Healthchecks natifs :** `GET /api/health` sur `app` (via Node `fetch`, sans `curl` ni `wget` dans l'image) et `pg_isready` sur `db`.

---

## 3. Chiffrement au repos et en transit (Reverse Proxy HTTPS)

### Chiffrement au repos
- Les identifiants SMTP enregistrés en base (`SmtpConfig.passwordEnc`) sont chiffrés via **AES-256-GCM** avec une clé dérivée par SHA-256 de `APP_ENCRYPTION_KEY`.
- Les volumes Docker (`pgdata`, `uploads`) et le répertoire des sauvegardes doivent reposer sur un disque/partition chiffré au niveau de l'hôte (LUKS / dm-crypt / stockage chiffré d'entreprise) avec permissions strictes (`0700` sur les sauvegardes, garanti par `umask 077` dans `scripts/backup.sh`).

### Chiffrement en transit (HTTPS) — Configurations Reverse Proxy prêtes à l'emploi

En production, déployez l'application derrière un reverse proxy TLS (Caddy ou Nginx), puis configurez dans `.env` :
```env
COOKIE_SECURE=true
APP_URL=https://projets.entreprise.local
```
Activez uniquement la publication locale du conteneur (`127.0.0.1:3000:3000` dans un override Compose) afin que tout le trafic passe par le reverse proxy HTTPS.

#### Option A — Caddy (TLS automatique ou certificat interne)
```caddyfile
projets.entreprise.local {
    # Pour un certificat PKI interne d'entreprise, décommenter :
    # tls /etc/caddy/certs/projets.crt /etc/caddy/certs/projets.key

    encode zstd gzip

    header {
        Strict-Transport-Security "max-age=31536000; includeSubDomains"
        -Server
    }

    reverse_proxy 127.0.0.1:3000 {
        # Flux temps réel SSE (flush immédiat sans mise en tampon)
        flush_interval -1
        header_up Host {host}
        header_up X-Real-IP {remote_host}
        header_up X-Forwarded-For {remote_host}
        header_up X-Forwarded-Proto {scheme}
        header_up X-Forwarded-Host {host}
    }
}
```

#### Option B — Nginx (compatible SSE + HSTS + upload 12 Mo)
```nginx
server {
    listen 80;
    server_name projets.entreprise.local;
    return 301 https://$host$request_uri;
}

server {
    listen 443 ssl http2;
    server_name projets.entreprise.local;

    ssl_certificate     /etc/nginx/certs/projets.crt;
    ssl_certificate_key /etc/nginx/certs/projets.key;
    ssl_protocols       TLSv1.2 TLSv1.3;
    ssl_prefer_server_ciphers on;
    ssl_session_cache   shared:SSL:10m;
    ssl_session_timeout 1d;

    server_tokens off;
    client_max_body_size 12m;

    add_header Strict-Transport-Security "max-age=31536000; includeSubDomains" always;

    # Flux temps réel Server-Sent Events (SSE) : désactivation stricte du buffering
    location ~ ^/api/(projects/[^/]+/events|me/events|me/notifications/events)$ {
        proxy_pass http://127.0.0.1:3000;
        proxy_http_version 1.1;
        proxy_set_header Connection "";
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
        proxy_set_header X-Forwarded-Host $host;
        proxy_buffering off;
        proxy_cache off;
        proxy_read_timeout 3600s;
        chunked_transfer_encoding off;
    }

    location / {
        proxy_pass http://127.0.0.1:3000;
        proxy_http_version 1.1;
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
        proxy_set_header X-Forwarded-Host $host;
        proxy_read_timeout 60s;
    }
}
```

---

## 4. Politique de gestion des secrets et des vulnérabilités

### Gestion des secrets
1. **Zéro secret dans Git :** `.env` est exclu par `.gitignore` et `.dockerignore`. Seul `.env.example` (sans secret valide) est versionné.
2. **Génération robuste :**
   - `APP_ENCRYPTION_KEY` : `openssl rand -hex 32` (64 caractères hexadécimaux / 256 bits).
   - `POSTGRES_PASSWORD` : `openssl rand -hex 24` (alphanumérique, sans caractères spéciaux posant problème dans les URI).
3. **Fail-fast au démarrage :** en `NODE_ENV=production`, `docker/entrypoint.sh`, `src/instrumentation.ts` et `src/lib/crypto.ts` refusent le démarrage si `APP_ENCRYPTION_KEY` est absente, inférieure à 32 caractères, manque d'entropie ou contient une valeur d'exemple.
4. **Permissions fichier :** `chmod 600 .env` sur le serveur de production (lisible uniquement par le compte de déploiement).
5. **Rotation :** voir la procédure détaillée dans [`docs/OPERATIONS.md`](./OPERATIONS.md).

### Gestion des vulnérabilités
- **Prévention continue (CI) :** chaque push/PR sur `main` déclenche `.github/workflows/ci.yml` (`tsc --noEmit`, `vitest run`, `prisma validate`, `npm audit --omit=dev --audit-level=high`, build Docker + scan **Trivy** bloquant sur `HIGH`/`CRITICAL` corrigibles).
- **Mises à jour automatisées :** `.github/dependabot.yml` ouvre chaque lundi des Pull Requests isolées pour `npm`, `docker` et `github-actions`.
- **Délais de remédiation cibles :**
  - Vulnérabilité **CRITICAL** exploitable : correctif sous **24–48 h**.
  - Vulnérabilité **HIGH** : correctif sous **7 jours**.
  - Vulnérabilité **MEDIUM/LOW** : intégration dans le cycle mensuel de maintenance.
