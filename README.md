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

## Jalon 1 livré

- Administration (`/admin`) : création, désactivation/réactivation et réinitialisation du mot de
  passe des comptes.
- Purge immédiate des sessions à la désactivation, au changement de mot de passe et à la
  réinitialisation admin ; protection du dernier administrateur actif.
- Invitations à usage unique et expirantes (`/admin/invitations`), liens invalidés lorsqu’une
  nouvelle invitation est émise pour la même adresse.
- Mon compte (`/mon-compte`) : changement du mot de passe avec vérification de l’ancien, avatar
  local (PNG/JPEG/WebP/GIF, 2 Mo max) stocké dans `uploads/avatars`, servi par une route
  authentifiée avec `nosniff`.
- Espaces et rôles `MANAGER` / `MEMBER` / `VIEWER` (`/admin/spaces`), visibilité
  `PUBLIC_INTERNAL` / `PRIVATE`.
- Réglages projet (`/projects/[id]/settings`) : nom, visibilité, modules activables, statuts
  (nom, couleur, ordre, catégorie système), membres et suppression du projet.
- Matrice RBAC appliquée côté serveur sur chaque page et chaque route API (`src/lib/permissions.ts`).
- Authentification isolée derrière `AuthProvider` (`src/lib/auth-provider.ts`) ; seul le provider
  `local` est actif, un provider OIDC pourra être ajouté sans modifier les écrans.
- Règle de suppression d’un statut : interdite si des tâches y sont rattachées, sauf
  `targetStatusId` de réaffectation vers un autre statut du même projet, dans la même transaction.

## Jalon 2 livré

- **Panneau de tâche** ouvert directement depuis une carte du Kanban (slide-over), sans changer de
  vue ; fermeture par le bouton, le fond ou Échap. Thèmes clair et sombre.
- ** Collaboration** : 0..N assignés + un `Owner` (créateur par défaut, transférable, pouvant être
  assigné), limités aux collaborateurs effectifs du projet.
- **Description** Tiptap Markdown WYSIWYG embarqué (`@tiptap/markdown`) : titres, listes, tableaux,
  blocs de code, checklists, gras/italique/citation. Aucun CDN ni appel réseau externe.
- **Structure** : sous-tâches parent/enfant avec anti-cycle serveur, checklists avec progression,
  priorités, étiquettes colorées configurables par projet.
- **Planning** : dates de début/échéance validées, dépendances `Bloque` / `Bloqué par` avec
  détection de cycles, module activable par projet.
- **Epics** conditionnels (`epicsEnabled`) : création, association et refus d’écriture si le module
  est désactivé.
- **Pièces jointes** : glisser-déposer, images avec aperçu, PDF et documents bureautiques, signatures
  binaires vérifiées, 10 Mo maximum, noms UUID, anti path traversal, téléchargement soumis au RBAC
  du projet et en-tête `nosniff`. Volume Docker local `uploads`.
- **Commentaires** avec `@mention` des collaborateurs et historique d’activité immuable
  (auteur, champ, avant/après, horodatage).
- **Temps réel** : flux SSE par projet pour les mutations de tâches, commentaires, déplacements,
  pièces jointes et réglages ; invalidations TanStack Query optimistes côté client.

## Patch UX 2.5

- Overlay du panneau semi-transparent (`bg-black/50 backdrop-blur-[1px]`) laissant le Kanban visible ;
  aucun bouton n’a de fond primaire par défaut, les actions discrètes sont en style ghost.
- Barre d’outils Tiptap compacte en icônes avec tooltips français et état actif ; grille 8×8 pour
  insérer un tableau et barre contextuelle pour lignes/colonnes/suppression.
- CSS ProseMirror corrigée : listes alignées, checklists en `flex` sans puce, titres, citations,
  blocs de code et tableaux propres (clair/sombre).
- Description enregistrée après 2,5 s d’inactivité ou au changement de focus, sans écriture si le
  Markdown normalisé est identique ; historique fusionné par fenêtre de 2 minutes et affiché en
  phrases françaises lisibles (détail de description replié).
- Kanban : `DragOverlay`, aperçu direct dans la colonne cible sur `onDragOver`, colonne survolée
  mise en évidence, roll back du cache en cas d’erreur API.

## Patch 2.6 — Finition UX, stack, réglages & archivage

- Grille d’insertion de tableau corrigée (`w-max`, 8 colonnes, cases carrées, libellé sans retour) ;
  champs d’ajout rapide Checklist/Sous-tâches en pleine largeur avec bouton aligné à droite.
- **Stack** : toute tâche changeant de colonne arrive en tête de la colonne cible ; les colonnes
  `Terminé`/`Annulé` sont en stack pur (aucun réordonnancement manuel), les colonnes actives restent
  réordonnables par glisser-déposer. Limite de 20 cartes récentes par colonne terminale avec bouton
  « Afficher les X autres ».
- **Archivage doux** : `completedAt`/`archivedAt` sur `Task`, auto-archivage paresseux configurable
  (Jamais / 7 / 14 / 30 / 90 j), tiroir « Archives » avec restauration en 1 clic, archivage depuis le
  panneau et action « Archiver les terminées ». Aucune suppression de tâche.
- **Réglages projet** repensés (navigation latérale, cartes sobres, switches avec sauvegarde
  immédiate, statuts réordonnables au clavier via `@dnd-kit`, libellés 100 % français, palette de
  couleurs, modale de suppression sécurisée, combobox de membres avec rôles modifiables en direct).

## Jalon 3 — Vues projet, Mon Espace & ergonomie

- **Shell desktop** : barre latérale repliable (Mon Espace, arborescence Espaces & Projets filtrée
  par RBAC, Administration si `ADMIN`, Mon compte, déconnexion), en-tête avec recherche globale et
  basculeur de thème persistant (`localStorage` + script bloquant anti-flash).
- **Kanban façon GitHub Projects** : en-têtes de colonne (icône de catégorie, compteur `n` ou
  `n / limite` avec alerte de dépassement, description courte, menu `...`, ajout rapide `+`),
  menu en trois sections (colonne, tâches, position), masquage local des colonnes, archivage de
  colonne, réordonnancement des colonnes. Cartes compactes : numéro, avatars empilés, titre 3
  lignes, étiquettes/priorité/échéance (retard en rouge) et Epic si activé. Filtres rapides
  (texte, assigné, priorité, étiquette, Epic) et regroupement par assigné/priorité/Epic. Le mode
  stack et le réordonnancement intra-colonne du patch 2.6 sont préservés.
- **Vue Liste** : tableau dense, tri multi-colonnes (Maj + clic), filtres combinables, édition
  inline optimiste (statut avec `completedAt` et stack, priorité, assignés, échéance), toggle des
  archivées, filtres sauvegardables (`SavedFilter`) et ouverture du panneau de tâche.
- **Vue Gantt** : zooms Jour/Semaine/Mois/Trimestre, repère « Aujourd'hui », centrage, hiérarchie
  repliable Epics → tâches → sous-tâches, flèches SVG `Bloque` si le module dépendances est actif,
  déplacement et redimensionnement à la souris avec snap quotidien et rollback serveur, section
  des tâches non planifiées avec planification rapide.
- **Mon Espace** : page d'accueil transverse (retards et échéances à 7 jours, tâches assignées
  regroupables, tâches dont je suis responsable) limitée aux projets accessibles et hors archives,
  ouverture du panneau de tâche sans changer de page.
- **Palette de commandes** `Ctrl/Cmd+K` : recherche instantanée de tâches et projets via l'API
  (RBAC strict), changement de vue/thème et création rapide de tâche ; `C` ouvre la création
  rapide (ignoré dans les champs et l'éditeur) ; `Échap` ferme palette, modales et panneau.
- **Suppression de masse par statut** cantonnée aux Réglages, réservée aux chefs de projet, avec
  confirmation du nombre exact de tâches et nettoyage des pièces jointes sur le volume `uploads`.
- **Pièces jointes** : `Cache-Control: private, no-store`, `Content-Disposition: attachment` pour
  les non-images, suppression unitaire et nettoyage disque à la suppression de tâche ou de projet.

## Jalon 4 — Modules avancés, Notifications (Inbox + SMTP) & Durcissement

- **Shell persistant & polish desktop-first** : layout Next.js persistant `src/app/(app)/layout.tsx`
  empêchant tout démontage de la barre latérale lors des navigations ; état `sidebarCollapsed`
  persisté par cookie lu côté serveur (zéro flash), transition uniquement au clic explicite ou
  `Ctrl/Cmd+B`, infobulles en mode replié. Topbar avec barre de recherche élargie, raccourci
  `+ Nouvelle tâche` (`C`) et cloche Inbox temps réel. « Mon Espace » en 2 colonnes avec onglets
  dédupliqués (`Assignées` / `Responsable` / `Toutes`), masquage des terminées par défaut, lignes
  compactes façon Linear, bandeau échéances compact et modale `+ Nouveau projet`.
- **Suivi du temps** (`timeEnabled`) : estimation initiale ergonomique (`2h30`, `45m`), journal des
  saisies (durée, date, commentaire, suppression auteur ou `MANAGER`), barre Estimé vs Réalisé avec
  détection de dépassement, indicateur de temps dans la vue Liste.
- **Champs personnalisés typés** (`fieldsEnabled`) : configuration dans les Réglages (`TEXT`,
  `NUMBER`, `DATE`, `SELECT`, `BOOLEAN`, `USER`), renommage, réordonnancement et suppression ;
  édition dans `TaskPanel` avec validation serveur stricte et historique ; affichage et filtrage
  dans la vue Liste (compatible `SavedFilter`).
- **Modèles & Duplication profonde** : marquage modèle projet/tâche (`isTemplate`), création de
  projet depuis un modèle (copie transactionnelle des modules, statuts, étiquettes, champs
  personnalisés et tâches modèles sans commentaires ni historique), duplication profonde de tâche
  (copie description, priorité, étiquettes, estimation, sous-tâches et checklists réinitialisées).
- **Notifications Inbox + SMTP interne** : événements `ASSIGNED`, `MENTION`, `COMMENT`,
  `STATUS_CHANGED`, `DUE_SOON` (exclusion systématique de l'auteur, vérification RBAC). Cloche
  Inbox avec badge temps réel (SSE `/api/me/notifications/events`), filtres et marquage lu. Matrice
  de préférences In-app / E-mail dans `/mon-compte`. Configuration SMTP réservée `ADMIN` dans
  `/admin/smtp` (mot de passe chiffré AES-256-GCM au repos via `APP_ENCRYPTION_KEY`, bouton de
  test, envoi asynchrone non bloquant avec bascule silencieuse en Inbox seule si désactivé).
- **Durcissement & Audit 100 % Offline** : vulnérabilités `critical` (Vitest/tinypool) et `high`
  (`prisma`/`deepmerge-ts`/`effect`, `zod`) corrigées. Seule alerte résiduelle connue dans `npm audit` :
  `postcss <=8.5.22` embarqué en dépendance interne de `next@15.5.x` (strictement utilisé au
  *build-time* pour compiler le CSS interne, jamais exposé à du CSS utilisateur au runtime ; sa
  correction imposerait une migration majeure vers `next@16`). Zéro requête réseau externe vérifiée
  dans le bundle compilé (aucune Google Font, CDN ni Gravatar).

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
