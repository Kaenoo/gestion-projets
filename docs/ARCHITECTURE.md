# Architecture

## Organisation
- `src/app` : écrans et routes API (contrôle d’accès côté serveur partout)
- `src/lib` : auth, RBAC, bus SSE, règles métier, validation de fichiers, stockage local
- `src/lib/auth-provider.ts` + `src/lib/auth-providers/local.ts` : contrat d’authentification, provider local actif
- `src/lib/permissions.ts` : matrice RBAC globale et projet, appliquée par `withGuard` sur les API
- `src/lib/task-guard.ts` : résolution tâche → projet puis garde RBAC complète (auth + origine + rôle)
- `src/lib/status-deletion.ts` : règle transactionnelle de suppression des statuts
- `src/lib/dependencies.ts` : détection de cycles dans le graphe `Bloque` / `Bloqué par`
- `src/lib/task-fields.ts` : diff des champs de tâche et écriture de l’historique Json
- `src/lib/task-detail.ts` : chargement complet d’une tâche pour le panneau latéral
- `src/lib/activity.ts` + `activity-format.ts` : coalescence des rafales de description et phrases d’historique
- `src/lib/markdown.ts` : normalisation Markdown avant comparaison (anti-écriture inutile)
- `src/lib/archive.ts` : stack à l’arrivée, catégories terminales et règles d’auto-archivage
- `src/lib/settings-labels.ts` : libellés français des réglages (statuts, rôles, visibilité)
- `src/lib/labels.ts` : libellés courtes priorités, dates et retards pour les vues
- `src/lib/shell-data.ts` : espaces/projets accessibles pour le shell (filtrage RBAC)
- `src/lib/project-users.ts` : collaborateurs effectifs (rôles projet/espace + visibilité)
- `src/lib/file-validation.ts` + `src/lib/attachment-storage.ts` : signatures binaires et stockage UUID
- `src/lib/task-deletion.ts` : collecte des clés de pièces jointes puis nettoyage disque after commit
- `src/lib/duration.ts` : parsing/formatage des durées (minutes) et calcul Estimé vs Réalisé
- `src/lib/custom-fields.ts` : validation typée stricte des 6 types de champs personnalisés
- `src/lib/templates.ts` : duplication profonde transactionnelle de projet modèle et de tâche
- `src/lib/crypto.ts` + `src/lib/smtp.ts` + `src/lib/notifications.ts` : chiffrement AES-256-GCM,
  envoi SMTP non bloquant avec bascule silencieuse, Inbox temps réel et détection des `@mentions`

Prisma est retenu plutôt que Drizzle : schéma lisible en un seul fichier et migrations intégrées.

## Permissions
| Action | Admin | Chef de projet | Membre | Lecteur |
|---|---|---|---|---|
| Utilisateurs, espaces | oui | non | non | non |
| Réglages, membres, étiquettes, epics, workflow, suppression du projet | oui | oui | non | non |
| Tâches, assignation, checklist, sous-tâches, dépendances, commentaires, fichiers | oui | oui | oui | non |
| Consultation des tâches et téléchargement des pièces jointes | oui | oui | oui | oui |

Un ADMIN global est traité comme MANAGER sur tous les projets. Un projet `PUBLIC_INTERNAL`
donne au moins le rôle VIEWER à tout utilisateur authentifié ; un projet `PRIVATE` exige un
membre explicite (du projet ou de l’espace). Les modules Epics et Dépendances sont conditionnels
côté serveur : désactivés, toute écriture correspondante est refusée.

## Écrans
- Connexion, administration des comptes et invitations, espace personnel, réglages projet.
- Shell authentifié (`src/components/layout/AppShell.tsx`) : barre latérale repliable, arborescence
  des espaces/projets filtrée par RBAC, palette de commandes `Ctrl/Cmd+K`, bascule de thème.
- Mon Espace (`/`) : échéances à 7 jours et retards, tâches assignées regroupables, tâches owner,
  alimentées par `GET /api/me/tasks` (projets accessibles, hors archives).
- Projet : trois vues commutables sans rechargement (`ProjectWorkspace`) — Kanban, Liste, Gantt.
- Kanban dnd-kit avec tri par rangs fractionnaires (aucun index envoyé au serveur) ; en-têtes de
  colonne (compteur/WIP, description, menu, ajout rapide), filtres et regroupements locaux.
- Liste : tri multi-colonnes, filtres combinables, édition inline optimiste, filtres sauvegardés
  (`SavedFilter`, routes `/api/projects/[id]/saved-filters`).
- Gantt : frise maison en SVG/HTML, zooms jour→trimestre, déplacement/redimensionnement à la
  souris avec snap quotidien, dépendances SVG et section des tâches non planifiées.
- Tâche : panneau latéral ouvert depuis n'importe quelle vue, sans navigation ; fermeture par
  bouton, fond ou Échap ; édition optimiste via TanStack Query, rafraîchie par SSE.
- Thème clair/sombre piloté par la classe `.dark` (variante Tailwind `@custom-variant`), persisté
  dans `localStorage` et posé par un script bloquant dans `<head>` (aucun flash).
- Aucun style global ne cible plus les `<button>` : chaque composant/variante porte ses classes.

## Données et cohérence
- Les rangs sont calculés avec `fractional-indexing` ; rééquilibrage sur doublons et retry sur
  `P2034` / `P2002` dans une transaction `Serializable`.
- Sous-tâches et dépendances : les cycles sont refusés avant écriture, dans la même transaction
  que la mutation (isolation `Serializable` pour les déplacements).
- L’historique d’activité est append-only, sauf les rafales de description du même auteur dans une
  fenêtre de 2 minutes : la ligne existante est mise à jour et son horodatage rafraîchi. Chaque
  entrée garde acteur, champ, ancienne valeur, nouvelle valeur et horodatage.
- Les dates sont normalisées en UTC et l’échéance ne peut pas précéder le début.
- Le Kanban rend la carte dans un `DragOverlay` sans animation de retour et ne persiste qu’au
  `onDragEnd` ; `onDragOver` ne touche qu’à un état `overColumnId` de surbrillance, jamais aux listes.
- `collisionDetection` a deux modes : sur une autre colonne, seule la colonne est `over` (ses cartes
  ne bougent pas) ; dans la colonne d’origine, `closestCenter` est limité à ses cartes (aucune cible
  en colonne terminale).
- Un changement de colonne place toujours la tâche en tête (`rankForNeighbors(null, firstRank)`) ;
  les colonnes terminales interdisent le réordonnancement explicite, les colonnes actives l’autorisent.
  Le plan `arrayMove` fournit `beforeId`/`afterId` et le même rang est appliqué au cache optimiste,
  si bien que l’ordre local et l’ordre renvoyés par le `PATCH` coïncident.
- `completedAt` est positionné à l’entrée dans `COMPLETED`/`CANCELED` et effacé au retour en colonne
  active. L’auto-archivage est paresseux : `GET /api/projects/[id]` applique le seuil
  `autoArchiveDays` avant de filtrer les archivées du Kanban. Aucune tâche n’est supprimée par les
  actions courantes : l’archivage est doux et restauration en un clic.
- Un changement de statut hors board (`PATCH /api/tasks/[id]`) applique aussi le stack : rang
  recalculé en tête de la colonne cible, dans la même transaction que `completedAt`.
- La validation des dates compare l’intervalle effectif : modifier une seule borne suffit à refuser
  une échéance antérieure au début (déplacement/redimensionnement Gantt).
- La suppression de masse par statut (réglages, MANAGER uniquement) exige le nombre exact attendu
  (`expectedCount`) pour éviter les courses, collecte les clés d’attachement avant la transaction
  puis supprime les fichiers du volume après le commit. Les tâches archivées du statut comptent.

## Fichiers et hors ligne
Clé de stockage aléatoire UUID (jamais le nom d’origine), chemin vérifié sous `/app/uploads/tasks`,
liste blanche de signatures binaires (images, PDF, OOXML, OLE), 10 Mo maximum, téléchargement après
contrôle du rôle sur le projet parent, en-têtes `nosniff`, `Cache-Control: private, no-store` et
`Content-Disposition: attachment` hors images inline. `DELETE /api/attachments/[attachmentId]`,
la suppression de tâche et celle du projet nettoient base et fichiers. Les avatars suivent le même
modèle dans `/app/uploads/avatars`. Aucune police, script, image ou API externe : Tiptap et son
convertisseur Markdown sont compilés dans le bundle ; le Gantt est entièrement maison.

## Temps réel
`src/lib/bus.ts` est un `EventEmitter` global par processus. Les routes qui mutent une tâche,
un commentaire, un fichier ou un réglage émettent sur le canal du projet ;
`GET /api/projects/[id]/events` diffuse `data: change` en SSE avec un ping toutes les 25 s.
Les clients invalident leurs requêtes TanStack Query à réception.

## Feuille de route
1. Socle : auth, RBAC, projets, Kanban, SSE — livré et validé
2. Utilisateurs, invitations, avatars, espaces, réglages projet, matrice RBAC, abstraction auth — livré et validé
3. Panneau de tâche, Tiptap Markdown, assignation, sous-tâches, checklists, tags, planning,
   dépendances, Epics, pièces jointes, commentaires, historique — livré dans ce jalon
4. Patch 2.6 : stack Kanban, archivage doux, réglages projet repensés — livré et validé
5. Jalon 3 : shell/thème, Kanban enrichi, Liste, Gantt, Mon Espace, filtres sauvegardés,
   palette de commandes — livré et validé
6. Jalon 4 : suivi du temps, champs personnalisés typés, modèles & duplication profonde,
   notifications Inbox + SMTP chiffré, shell persistant sans flash, durcissement offline — livré
7. Évolution ultérieure optionnelle : provider OIDC (contrat `AuthProvider` déjà isolé)
