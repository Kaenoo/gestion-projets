# Gestion de projets

## Démarrage (machine connectée)
Aucun code source requis : l'application utilise l'image publiée `ghcr.io/kaenoo/gestion-projets:latest`.

```bash
cp .env.example .env        # changer les mots de passe
docker compose up -d        # télécharge l'image automatiquement
```
Ouvrir http://localhost:3000

Si l’application est servie via une IP ou un nom d’hôte LAN, définir `APP_URL` dans `.env`
(ex. `APP_URL=http://192.168.1.42:3000`) pour la protection CSRF. Sans proxy, l’en-tête `Host`
suffit ; derrière un proxy local, renseigner `X-Forwarded-Host`.

Voici une proposition de structure pour le `README.md` de votre dépôt GitHub, réorganisée par **domaines fonctionnels** et **choix techniques** plutôt que par chronologie de développement.

## ✨ Fonctionnalités principales

### 📊 Vues Projet & Navigation rapide

* **Tableau Kanban (façon GitHub Projects)** :
* Colonnes personnalisables (nom, couleur, description, catégorie système, limite WIP avec alerte de dépassement).
* Glisser-déposer fluide (`@dnd-kit`) avec aperçu en direct, mode *stack* automatique (toute tâche déplacée arrive en tête de colonne) et limitation d'affichage sur les colonnes terminales (`Terminé` / `Annulé`).
* Filtres rapides combinables (texte, assigné, priorité, étiquette, Epic), regroupement dynamique et masquage local de colonnes.


* **Vue Liste dense** :
* Tableau haute densité avec tri multi-colonnes (`Maj + Clic`), édition *inline* optimiste (statut, priorité, assignés, échéances) et sauvegarde de vues filtrées personnalisées.


* **Vue Gantt interactive** :
* Zooms multiples (Jour, Semaine, Mois, Trimestre), hiérarchie repliable (`Epics → Tâches → Sous-tâches`), visualisation SVG des dépendances (`Bloque` / `Bloqué par`), déplacement et redimensionnement à la souris avec *snap* quotidien, et bac à sable de planification rapide pour les tâches non datées.


* **Mon Espace (Vue transverse)** :
* Tableau de bord personnel centralisant les retards, les échéances à 7 jours, les tâches assignées et celles sous votre responsabilité sur l'ensemble des projets accessibles.


* **Productivité & Raccourcis clavier** :
* Palette de commandes globale (`Ctrl/Cmd + K`) pour rechercher instantanément un projet ou une tâche, changer de vue ou basculer le thème (Clair / Sombre).
* Raccourcis natifs : `C` pour créer une tâche rapidement, `Ctrl/Cmd + B` pour replier la navigation latérale, `Échap` pour fermer les panneaux.



---

### 📝 Gestion avancée des tâches

* **Panneau latéral (Slide-over)** : Édition complète sans quitter la vue en cours, synchronisée en **temps réel** via Server-Sent Events (SSE) et mises à jour optimistes (TanStack Query).
* **Éditeur Markdown WYSIWYG embarqué** : Basé sur Tiptap (`@tiptap/markdown`), supportant titres, listes, checklists interactives, blocs de code, citations et tableaux (grille d'insertion 8×8) avec sauvegarde automatique intelligente.
* **Structuration & Collaboration** :
* Attribution multi-assignés (`0..N`) + un responsable unique (`Owner`).
* Sous-tâches hiérarchiques (avec protection anti-cycle), checklists avec barre de progression, priorités et étiquettes colorées par projet.
* Commentaires avec `@mentions` et historique d'activité immuable (regroupé par fenêtre de 2 minutes).


* **Gestion des pièces jointes sécurisée** :
* Glisser-déposer jusqu'à 10 Mo par fichier (aperçu natif pour les images, support PDF et bureautique).
* Stockage local isolé sur volume Docker (`uploads`), renommage UUID, vérification des signatures binaires, protection *anti-path traversal* et téléchargement contrôlé par droits d'accès avec en-tête `nosniff`.


* **Cycle de vie & Archivage doux** :
* Aucune suppression accidentelle : archivage manuel ou automatique configurable par projet (7, 14, 30, 90 jours) avec tiroir d'archives et restauration en un clic.



---

### 🧩 Modules activables par projet

Chaque projet dispose de réglages dédiés permettant d'activer uniquement les outils nécessaires à l'équipe :

* **Epics** : Regroupement macro des tâches et suivi transversal.
* **Dépendances** : Liaison `Bloque` / `Bloqué par` entre tâches avec détection automatique des boucles circulaires.
* **Suivi du temps (`Time Tracking`)** : Estimation initiale (`2h30`, `45m`), journal de saisie des temps passés, jauge *Estimé vs Réalisé* avec alerte de dépassement.
* **Champs personnalisés typés** : Ajout de métadonnées sur mesure (`Texte`, `Nombre`, `Date`, `Liste déroulante`, `Booléen`, `Utilisateur`) éditables dans les tâches et filtrables en vue Liste.
* **Modèles & Duplication profonde** : Conversion de projets ou de tâches en modèles réutilisables (clonage transactionnel de la structure, statuts, étiquettes et champs sans l'historique).

---

### 🔔 Notifications & Communication

* **Inbox temps réel** : Cloche de notification avec compteur instantané (flux SSE) pour les assignations, `@mentions`, nouveaux commentaires, changements de statut et échéances proches.
* **Relais SMTP interne (Optionnel)** : Configuration serveur mail réservée aux administrateurs avec chiffrement des identifiants au repos (**AES-256-GCM**), envoi asynchrone non bloquant et matrice de préférences utilisateur (In-app vs E-mail) par type d'événement.

---

### 🛡️ Administration, Sécurité & Contrôle d'accès

* **Organisation & RBAC strict** :
* Structuration en **Espaces** (`PUBLIC_INTERNAL` ou `PRIVATE`) et **Projets**, régis par des rôles granulaires (`MANAGER`, `MEMBER`, `VIEWER`).
* Matrice de permissions vérifiée côté serveur sur chaque page et chaque point d'accès API.


* **Gestion des comptes & Authentification** :
* Architecture isolée derrière une interface `AuthProvider` (authentification locale active, prête pour l'intégration future d'un fournisseur OIDC).
* Système d'invitations par lien unique à durée limitée, gestion des profils et avatars locaux (`/mon-compte`), révocation immédiate des sessions lors d'une désactivation ou d'un changement de mot de passe.


* **100 % Offline & Confidentialité** :
* Zéro dépendance réseau externe au *runtime* : aucune requête vers des CDN tiers, Google Fonts ou Gravatar. Toutes les polices, icônes, médias et pièces jointes sont servis localement.



---

## 🛠️ Stack Technique

* **Frontend** : Next.js 15 (App Router), React, TypeScript, Tailwind CSS, TanStack Query, `@dnd-kit`, Tiptap.
* **Backend & Temps réel** : Next.js API Routes, Server-Sent Events (SSE), Prisma ORM.
* **Sécurité** : Contrôle d'accès RBAC serveur, chiffrement AES-256-GCM (secrets SMTP), validation stricte des schémas et des fichiers binaires.
* **Déploiement** : Conteneurisation Docker avec persistance locale via volumes (`uploads`).

## Vérifications

```bash
npx tsc --noEmit
npx vitest run
npm run build
node tests/integration/status-deletion.mjs
node tests/integration/jalon1.mjs
node tests/integration/security-checks.mjs
node tests/integration/jalon2.mjs
node tests/integration/patch26.mjs
node tests/integration/jalon3.mjs
node tests/integration/jalon4.mjs
```

Les tests d’intégration nécessitent les containers démarrés (`docker compose up -d`) et
utilisent `ADMIN_EMAIL` / `ADMIN_PASSWORD` définis dans `.env`. Ils nettoient leurs propres
données de test.

## Développement local (hot-reload)
L'override `docker-compose.dev.yml` n'expose que PostgreSQL sur `127.0.0.1:5432` : l'application
tourne via `npm run dev` avec rechargement à chaud, sans reconstruire l'image. Le déploiement
`docker compose up -d` (image publiée) reste la référence pour les validations de jalon.

```bash
npm ci
docker compose -f docker-compose.yml -f docker-compose.dev.yml up -d db
# DATABASE_URL doit pointer vers localhost:5432 (voir .env)
npx prisma migrate deploy
npm run db:seed
npm run dev
```
Ouvrir http://localhost:3000 ; les changements de code sont appliqués immédiatement.

## Installation sur le réseau sans Internet
```bash
docker pull ghcr.io/kaenoo/gestion-projets:latest
docker save ghcr.io/kaenoo/gestion-projets:latest postgres:16-alpine -o images.tar
# copier images.tar, docker-compose.yml et .env sur le serveur
docker load -i images.tar
docker compose up -d --no-build
```

Les dépendances (dont Tiptap et Markdown) sont embarquées dans l’image : aucun téléchargement
au démarrage ni à l’usage.

## Migrations
La migration initiale est versionnée dans `prisma/migrations/`.
Le conteneur applique `prisma migrate deploy` au démarrage (pas de `db push`).

Pour créer une nouvelle migration en développement (PostgreSQL local requis) :
```bash
npx prisma migrate dev --name <nom>
```

Le Jalon 2 n’ajoute aucune migration : les modèles Task, Epic, Tag, ChecklistItem, Dependency,
Comment, Attachment et Activity étaient déjà présents dans le schéma initial. Le Patch 2.6 ajoute
`completedAt`/`archivedAt` et l'auto-archivage ; le Jalon 3 ajoute `Status.description` et
`Status.wipLimit` ; le Jalon 4 ajoute `CustomField.position`, le contexte des notifications
(`projectId`/`actorId`/`message`) et les réglages SMTP (`enabled`/`encryption`/`fromEmail`).

## Déploiement air-gapped, Sauvegarde & Restauration

### Transfert sur serveur sans Internet
```bash
# Sur une machine connectée :
docker pull ghcr.io/kaenoo/gestion-projets:latest
docker save ghcr.io/kaenoo/gestion-projets:latest postgres:16-alpine -o gestion-projets-images.tar
sha256sum gestion-projets-images.tar > gestion-projets-images.tar.sha256

# Copier gestion-projets-images.tar, docker-compose.yml et .env sur le serveur interne, puis :
sha256sum -c gestion-projets-images.tar.sha256
docker load -i gestion-projets-images.tar
docker compose up -d --no-build
```

### Sauvegarde à chaud (PostgreSQL + pièces jointes/avatars)
Planifier une exécution quotidienne (ex. cron système vers stockage externe) :
```bash
STAMP=$(date +%Y%m%d-%H%M)
docker compose exec -T db pg_dump -U app -Fc gestion > "base-${STAMP}.dump"
docker compose exec -T app tar czf - -C /app uploads > "uploads-${STAMP}.tar.gz"
```

### Restauration
```bash
docker compose stop app
docker compose exec -T db pg_restore -U app -d gestion --clean --if-exists < base.dump
docker compose start app
docker compose exec -T app tar xzf - -C /app < uploads.tar.gz
```
