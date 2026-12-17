# Runbook d'Exploitation & Maintenance — Gestion de projets

Ce guide opérationnel est destiné aux équipes IT / exploitation en charge de la mise en production, des sauvegardes, des mises à jour, de la supervision et de la rotation des secrets.

---

## 1. Sauvegardes quotidiennes automatisées (`cron`)

Les sauvegardes couvrent de manière cohérente :
1. La base PostgreSQL (`pg_dump --format=custom --compress=9 --no-owner --no-acl`) avec test d'intégrité immédiat (`pg_restore --list`).
2. Le volume des pièces jointes et avatars (`/app/uploads`) archivé en `tar.gz` avec contrôle d'intégrité (`tar -tzf`).
3. Un fichier d'empreintes `SHA256SUMS`.
4. Une rotation automatique supprimant les sauvegardes de plus de **14 jours** par défaut (`RETENTION_DAYS`).

### Test à blanc avant mise en production
```bash
cd /opt/gestion-projets
./scripts/backup.sh --dry-run
```

### Exécution manuelle
```bash
cd /opt/gestion-projets
./scripts/backup.sh --backup-dir /var/backups/gestion-projets --retention-days 14
```

### Planification `cron` quotidienne (tous les jours à 02h30)
Créez `/etc/cron.d/gestion-projets-backup` (ou éditez `crontab -e` sous l'utilisateur autorisé sur Docker) :
```cron
SHELL=/bin/bash
PATH=/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin

30 2 * * * deploy /opt/gestion-projets/scripts/backup.sh --backup-dir /var/backups/gestion-projets --retention-days 14 >> /var/log/gestion-projets-backup.log 2>&1
```

> **Bonne pratique 3-2-1 :** répliquez `/var/backups/gestion-projets` vers un stockage distant chiffré (NAS, serveur de sauvegarde interne ou stockage objet interne) après l'exécution du cron (ex. `rsync --archive --delete` à 03h00).

---

## 2. Test de restauration périodique (PRA)

Un plan de sauvegarde non testé n'est pas garanti. Il est recommandé d'exécuter un exercice de restauration **au moins une fois par trimestre** (sur une machine de préproduction ou un environnement isolé).

### Procédure avec `scripts/restore.sh`
```bash
cd /opt/gestion-projets
./scripts/restore.sh /var/backups/gestion-projets/20261217-023000
```

Le script exécute automatiquement dans cet ordre :
1. Vérification des empreintes `SHA256SUMS`, de l'archive `uploads.tar.gz` (`tar -tzf`) et du dump PostgreSQL (`pg_restore --list`) **avant toute modification**.
2. Demande de confirmation explicite (`RESTAURER`).
3. Arrêt du conteneur `app`.
4. Déconnexion des sessions SQL résiduelles et restauration atomique (`pg_restore --clean --if-exists --single-transaction`).
5. Restauration du volume `/app/uploads` sous l'utilisateur non-root `nextjs`.
6. Redémarrage de `app` et vérification de la sonde `GET /api/health` (`200 OK`).

---

## 3. Mise à jour sans perte de données & Rollback

### Procédure de mise à jour (Zero Data Loss)
Les données persistent dans les volumes Docker nommés (`pgdata` et `uploads`), et les migrations Prisma (`prisma migrate deploy`) s'exécutent automatiquement au démarrage du conteneur `app`.

```bash
cd /opt/gestion-projets

# 1. Toujours prendre une sauvegarde avant toute montée de version
./scripts/backup.sh --backup-dir /var/backups/gestion-projets

# 2. Noter l'image actuellement déployée (pour rollback rapide)
docker compose images app

# 3. Récupérer la nouvelle image validée (ou fixer un tag précis ex. :v1.4.0 dans docker-compose.yml)
docker compose pull app

# 4. Redéployer le conteneur applicatif (les migrations Prisma s'appliquent automatiquement)
docker compose up -d app

# 5. Vérifier le démarrage sain et les logs
docker compose ps
curl -fsS http://127.0.0.1:3000/api/health
docker compose logs --tail=50 app
```

### Procédure de rollback
- **Cas 1 — Aucune migration destructive (rollback binaire rapide) :**
  1. Remettre le tag d'image précédent dans `docker-compose.yml` (ex. `ghcr.io/kaenoo/gestion-projets:v1.3.0`).
  2. Exécuter `docker compose up -d app` puis vérifier `/api/health`.
- **Cas 2 — Rollback complet avec retour arrière base de données :**
  1. Remettre le tag d'image précédent dans `docker-compose.yml`.
  2. Exécuter `./scripts/restore.sh /var/backups/gestion-projets/<horodatage_pre_upgrade>`.
  3. Vérifier l'accès applicatif et `GET /api/health`.

---

## 4. Surveillance & Collecte des logs sécurité

### Sonde de santé (`/api/health`)
- **Endpoint :** `GET /api/health` (public, léger, `Cache-Control: no-store`).
- **Contrôles effectués :** réactivité Node.js, connexion PostgreSQL (`SELECT 1`), écriture/suppression d'une sonde sur le volume `/app/uploads`.
- **Réponses :**
  - `200 OK` : `{ "status": "ok" }`
  - `503 Service Unavailable` : `{ "status": "degraded" }` (alerte immédiate à déclencher dans Nagios / Zabbix / Prometheus Blackbox / Uptime Kuma).
- **Contrôle rapide CLI :**
  ```bash
  curl -i http://127.0.0.1:3000/api/health
  docker compose ps
  ```

### Logs d'audit sécurité (JSON sur `stdout`)
L'application écrit chaque événement de sécurité sous forme d'objet JSON mono-ligne sur `stdout` (`"channel":"security_audit"`), automatiquement géré par le driver Docker `json-file` (rotation `10 Mo × 5 fichiers`) et directement ingérable par **Promtail/Loki, Filebeat/ELK, Fluent Bit ou Splunk**.

Exemples de consultation rapide :
```bash
# Filtrer uniquement les événements d'audit sécurité
docker compose logs -f --no-log-prefix app | grep '"channel":"security_audit"'

# Repérer les tentatives de force brute ou blocages CSRF
docker compose logs --since 24h --no-log-prefix app | grep -E '"auth\.(login\.failure|rate_limited)"|"security\.csrf_blocked"'
```

Événements tracés :
- `auth.login.success`, `auth.login.failure`, `auth.logout`, `auth.rate_limited`
- `auth.password.changed`, `auth.password.reset`
- `user.created`, `user.disabled`, `user.enabled`, `user.role_changed`, `user.invited`, `user.invitation_accepted`
- `group.created`, `group.updated`, `group.deleted`, `group.member_changed`, `group.assignment_changed`
- `project.member_changed`, `project.group_changed`, `space.member_changed`, `space.group_changed`
- `smtp.config_updated`, `smtp.test_sent`
- `project.deleted`, `tasks.bulk_deleted`, `export.csv`, `export.json`
- `security.csrf_blocked`, `security.startup_error`

---

## 5. Rotation des secrets

### A. Rotation de `APP_ENCRYPTION_KEY` (chiffrement SMTP AES-256-GCM)
`APP_ENCRYPTION_KEY` chiffre uniquement `SmtpConfig.passwordEnc` en base.
1. Effectuer une sauvegarde préalable (`./scripts/backup.sh`).
2. Générer une nouvelle clé :
   ```bash
   openssl rand -hex 32
   ```
3. Mettre à jour `APP_ENCRYPTION_KEY` dans `.env` (`chmod 600 .env`).
4. Redémarrer le conteneur applicatif :
   ```bash
   docker compose up -d --force-recreate app
   ```
5. Si le SMTP authentifié est activé : se connecter en **Administrateur**, ouvrir **Administration → Notifications SMTP**, ressaisir le mot de passe SMTP et cliquer sur **Enregistrer** puis **Envoyer un e-mail de test** (le mot de passe est immédiatement rechiffré avec la nouvelle clé).

### B. Rotation de `POSTGRES_PASSWORD`
1. Effectuer une sauvegarde préalable (`./scripts/backup.sh`).
2. Générer un nouveau mot de passe alphanumérique robuste :
   ```bash
   openssl rand -hex 24
   ```
3. Modifier le mot de passe dans PostgreSQL en cours d'exécution (en utilisant `scram-sha-256`) :
   ```bash
   docker compose exec -T db psql -U app -d gestion -c "ALTER USER app WITH PASSWORD '<NOUVEAU_MOT_DE_PASSE>';"
   ```
4. Mettre à jour `POSTGRES_PASSWORD` (et `DATABASE_URL` si renseignée) dans `.env` (`chmod 600 .env`).
5. Recréer le conteneur `app` (qui relira la nouvelle variable `DATABASE_URL`) :
   ```bash
   docker compose up -d --force-recreate app
   ```
6. Vérifier `GET /api/health` (`200 OK`) et effectuer une sauvegarde de contrôle (`./scripts/backup.sh --dry-run`).

### C. Révocation d'urgence de toutes les sessions actives
En cas d'incident de sécurité nécessitant la déconnexion immédiate de tous les utilisateurs :
```bash
docker compose exec -T db psql -U app -d gestion -c 'DELETE FROM "Session";'
```
