const BASE = process.env.APP_URL || "http://localhost:3000";
const EMAIL = process.env.ADMIN_EMAIL || "admin@example.com";
const PASSWORD = process.env.ADMIN_PASSWORD || "ChangeMe123!";
const { execFileSync } = await import("node:child_process");

function assert(cond, msg) { if (!cond) throw new Error(msg); console.log("OK -", msg); }
function sql(s) {
  const r = execFileSync("docker", ["compose", "exec", "-T", "db", "psql", "-U", "app", "-d", "gestion", "-tAc", s], { encoding: "utf8" });
  return r.trim().split("\n")[0]?.trim() ?? "";
}
async function login(email, password) {
  const html = await (await fetch(`${BASE}/login`)).text();
  const action = html.match(/\$ACTION_ID_([a-f0-9]+)/)?.[1];
  const fd = new FormData();
  fd.set(`$ACTION_ID_${action}`, "");
  fd.set("email", email);
  fd.set("password", password);
  const r = await fetch(`${BASE}/login`, { method: "POST", headers: { Origin: BASE }, body: fd, redirect: "manual" });
  return r.headers.get("set-cookie")?.split(";")[0];
}
async function api(path, method, cookie, body) {
  const r = await fetch(`${BASE}${path}`, {
    method,
    headers: { "Content-Type": "application/json", Origin: BASE, ...(cookie ? { Cookie: cookie } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
    redirect: "manual",
  });
  return { status: r.status, json: await r.json().catch(() => ({})), headers: r.headers };
}

const stamp = Date.now();
const spaceIds = [];
const projectIds = [];
const userEmails = [];

try {
  const admin = await login(EMAIL, PASSWORD);
  assert(!!admin, "administrateur connecté");

  // 0. Cookie sidebarCollapsed : zéro flash côté serveur.
  let html = await (await fetch(`${BASE}/`, { headers: { Cookie: `${admin}; sidebarCollapsed=1` } })).text();
  assert(html.includes("w-14"), "rendu SSR sidebar repliée (w-14) quand cookie sidebarCollapsed=1");
  html = await (await fetch(`${BASE}/`, { headers: { Cookie: `${admin}; sidebarCollapsed=0` } })).text();
  assert(html.includes("w-60"), "rendu SSR sidebar ouverte (w-60) quand cookie sidebarCollapsed=0");

  // Espace, comptes, projet de test.
  let r = await api("/api/spaces", "POST", admin, { name: `Espace J4 ${stamp}` });
  assert(r.status === 200, "espace J4 créé");
  const spaceId = r.json.id;
  spaceIds.push(spaceId);

  const memberAEmail = `membrea.j4.${stamp}@test.local`;
  const memberBEmail = `membreb.j4.${stamp}@test.local`;
  const viewerEmail = `lecteur.j4.${stamp}@test.local`;
  const outsiderEmail = `exterieur.j4.${stamp}@test.local`;
  for (const [email, name] of [
    [memberAEmail, "Alice J4"],
    [memberBEmail, "Bob J4"],
    [viewerEmail, "Claire J4"],
    [outsiderEmail, "David J4"],
  ]) {
    userEmails.push(email);
    r = await api("/api/admin/users", "POST", admin, { name, email, password: "MotDePasseJ4!2026", role: "USER" });
    assert(r.status === 200, `compte ${name} créé`);
  }
  const memberA = await login(memberAEmail, "MotDePasseJ4!2026");
  const memberB = await login(memberBEmail, "MotDePasseJ4!2026");
  const viewer = await login(viewerEmail, "MotDePasseJ4!2026");
  const outsider = await login(outsiderEmail, "MotDePasseJ4!2026");
  const memberAId = sql(`SELECT id FROM "User" WHERE email='${memberAEmail}';`);
  const outsiderId = sql(`SELECT id FROM "User" WHERE email='${outsiderEmail}';`);

  // Création projet via la nouvelle API POST /api/projects (réservée ADMIN).
  r = await api("/api/projects", "POST", memberA, { name: "Refusé", spaceId, visibility: "PRIVATE" });
  assert(r.status === 403, "création projet API refusée à un non-admin");
  r = await api("/api/projects", "POST", admin, { name: `Projet J4 ${stamp}`, spaceId, visibility: "PRIVATE" });
  assert(r.status === 200 && r.json.id, "projet créé via API POST /api/projects");
  const projectId = r.json.id;
  projectIds.push(projectId);

  await api(`/api/projects/${projectId}/members`, "POST", admin, { email: memberAEmail, role: "MEMBER" });
  await api(`/api/projects/${projectId}/members`, "POST", admin, { email: memberBEmail, role: "MEMBER" });
  await api(`/api/projects/${projectId}/members`, "POST", admin, { email: viewerEmail, role: "VIEWER" });

  r = await api(`/api/projects/${projectId}`, "GET", admin);
  const todoId = r.json.statuses[0].id;
  const doingId = r.json.statuses[1].id;

  r = await api(`/api/projects/${projectId}`, "POST", memberA, { statusId: todoId, title: "Tâche J4" });
  assert(r.status === 200, "tâche J4 créée");
  const taskId = sql(`SELECT id FROM "Task" WHERE "projectId"='${projectId}' AND title='Tâche J4';`);

  // 1. Suivi du temps (Time tracking).
  r = await api(`/api/tasks/${taskId}/time`, "POST", memberA, { duration: "1h30" });
  assert(r.status === 400, "saisie de temps refusée tant que le module est désactivé");
  r = await api(`/api/tasks/${taskId}`, "PATCH", memberA, { estimateMin: 120 });
  assert(r.status === 400, "estimation refusée tant que le module est désactivé");

  r = await api(`/api/projects/${projectId}/settings`, "PATCH", admin, { timeEnabled: true });
  assert(r.status === 200, "module Suivi du temps activé");

  r = await api(`/api/tasks/${taskId}`, "PATCH", memberA, { estimateMin: 120 });
  assert(r.status === 200, "estimation initiale (2h) enregistrée");

  r = await api(`/api/tasks/${taskId}/time`, "POST", viewer, { duration: "30m" });
  assert(r.status === 403, "saisie de temps refusée au lecteur");
  r = await api(`/api/tasks/${taskId}/time`, "POST", memberA, { duration: "0m" });
  assert(r.status === 400, "durée nulle refusée");

  r = await api(`/api/tasks/${taskId}/time`, "POST", memberA, { duration: "1h30", date: "2026-12-10", comment: "Développement" });
  assert(r.status === 200 && r.json.entry?.minutes === 90, "entrée temps 1h30 enregistrée");
  const entryAId = r.json.entry.id;
  r = await api(`/api/tasks/${taskId}/time`, "POST", memberB, { duration: "45m", comment: "Revue" });
  assert(r.status === 200 && r.json.entry?.minutes === 45, "entrée temps 45m enregistrée");
  const entryBId = r.json.entry.id;

  r = await api(`/api/projects/${projectId}/tasks`, "GET", memberA);
  const listed = r.json.tasks.find((t) => t.id === taskId);
  assert(listed?.estimateMin === 120 && listed?.loggedMin === 135, "vue Liste expose estimé (120) et réalisé (135)");

  r = await api(`/api/tasks/${taskId}/time/${entryAId}`, "DELETE", memberB);
  assert(r.status === 403, "un membre ne peut pas supprimer la saisie d'un autre membre");
  r = await api(`/api/tasks/${taskId}/time/${entryAId}`, "DELETE", memberA);
  assert(r.status === 200, "un membre peut supprimer sa propre saisie");
  r = await api(`/api/tasks/${taskId}/time/${entryBId}`, "DELETE", admin);
  assert(r.status === 200, "un chef de projet / admin peut supprimer toute saisie");

  // 2. Champs personnalisés typés (6 types + validation stricte + réordonnancement).
  r = await api(`/api/projects/${projectId}/fields`, "POST", admin, { name: "Client", type: "TEXT" });
  assert(r.status === 400, "création champ personnalisé refusée si module désactivé");

  r = await api(`/api/projects/${projectId}/settings`, "PATCH", admin, { fieldsEnabled: true });
  assert(r.status === 200, "module Champs personnalisés activé");

  r = await api(`/api/projects/${projectId}/fields`, "POST", memberA, { name: "Interdit", type: "TEXT" });
  assert(r.status === 403, "création de champ refusée à un simple membre");

  const fieldDefs = {};
  for (const [key, payload] of [
    ["text", { name: "Client", type: "TEXT" }],
    ["number", { name: "Budget", type: "NUMBER" }],
    ["date", { name: "Livraison", type: "DATE" }],
    ["select", { name: "Taille", type: "SELECT", options: ["Petit", "Moyen", "Grand"] }],
    ["bool", { name: "Validé", type: "BOOLEAN" }],
    ["user", { name: "Référent", type: "USER" }],
  ]) {
    r = await api(`/api/projects/${projectId}/fields`, "POST", admin, payload);
    assert(r.status === 200 && r.json.field?.id, `champ ${payload.type} créé`);
    fieldDefs[key] = r.json.field.id;
  }

  // Réordonnancement : déplacer Référent avant Client.
  r = await api(`/api/projects/${projectId}/fields/${fieldDefs.user}`, "PATCH", admin, {
    name: "Référent métier",
    beforeId: null,
    afterId: fieldDefs.text,
  });
  assert(r.status === 200, "champ renommé et réordonné");
  r = await api(`/api/projects/${projectId}/fields`, "GET", memberA);
  assert(r.json.fields[0]?.id === fieldDefs.user && r.json.fields[0]?.name === "Référent métier", "ordre et renommage persistés");

  // Validations strictes côté serveur.
  assert((await api(`/api/tasks/${taskId}/fields/${fieldDefs.number}`, "PUT", memberA, { value: "abc" })).status === 400, "NUMBER non numérique refusé");
  assert((await api(`/api/tasks/${taskId}/fields/${fieldDefs.date}`, "PUT", memberA, { value: "pas-une-date" })).status === 400, "DATE invalide refusée");
  assert((await api(`/api/tasks/${taskId}/fields/${fieldDefs.select}`, "PUT", memberA, { value: "XL" })).status === 400, "SELECT hors options refusé");
  assert((await api(`/api/tasks/${taskId}/fields/${fieldDefs.bool}`, "PUT", memberA, { value: "oui" })).status === 400, "BOOLEAN non booléen refusé");
  assert((await api(`/api/tasks/${taskId}/fields/${fieldDefs.user}`, "PUT", memberA, { value: outsiderId })).status === 400, "USER hors projet refusé");

  // Valeurs valides pour les 6 types.
  assert((await api(`/api/tasks/${taskId}/fields/${fieldDefs.text}`, "PUT", memberA, { value: "Direction IT" })).status === 200, "valeur TEXT enregistrée");
  assert((await api(`/api/tasks/${taskId}/fields/${fieldDefs.number}`, "PUT", memberA, { value: 42.5 })).status === 200, "valeur NUMBER enregistrée");
  assert((await api(`/api/tasks/${taskId}/fields/${fieldDefs.date}`, "PUT", memberA, { value: "2026-12-24" })).status === 200, "valeur DATE enregistrée");
  assert((await api(`/api/tasks/${taskId}/fields/${fieldDefs.select}`, "PUT", memberA, { value: "Moyen" })).status === 200, "valeur SELECT enregistrée");
  assert((await api(`/api/tasks/${taskId}/fields/${fieldDefs.bool}`, "PUT", memberA, { value: true })).status === 200, "valeur BOOLEAN enregistrée");
  assert((await api(`/api/tasks/${taskId}/fields/${fieldDefs.user}`, "PUT", memberA, { value: memberAId })).status === 200, "valeur USER enregistrée");

  r = await api(`/api/tasks/${taskId}`, "GET", memberA);
  assert(r.json.task.fieldValues.length === 6, "6 valeurs personnalisées présentes sur le détail tâche");
  assert(r.json.task.activities.some((a) => a.field === "Client"), "modification de champ personnalisé tracée dans l'historique");

  // SavedFilter compatible avec champs personnalisés.
  r = await api(`/api/projects/${projectId}/saved-filters`, "POST", memberA, {
    name: "Taille Moyenne",
    query: { cf: { [fieldDefs.select]: "Moyen" } },
  });
  assert(r.status === 200 && r.json.filter?.query?.cf?.[fieldDefs.select] === "Moyen", "SavedFilter persiste les filtres sur champs personnalisés");

  // 3. Modèles & Duplication profonde (tâche et projet).
  r = await api(`/api/projects/${projectId}/tags`, "POST", admin, { name: "UrgentJ4", color: "#ef4444" });
  const tagId = r.json.tag.id;
  await api(`/api/tasks/${taskId}/tags`, "PUT", memberA, { tagIds: [tagId] });
  await api(`/api/tasks/${taskId}`, "PATCH", memberA, { description: "Description modèle", priority: "HIGH", isTemplate: true });
  r = await api(`/api/tasks/${taskId}/checklist`, "POST", memberA, { label: "Étape 1" });
  const chkId = r.json.id;
  await api(`/api/tasks/${taskId}/checklist/${chkId}`, "PATCH", memberA, { done: true });
  r = await api(`/api/tasks/${taskId}/subtasks`, "POST", memberA, { title: "Sous-tâche modèle" });
  const subId = r.json.id;
  r = await api(`/api/tasks/${subId}/checklist`, "POST", memberA, { label: "Sous-étape" });
  await api(`/api/tasks/${subId}/checklist/${r.json.id}`, "PATCH", memberA, { done: true });

  r = await api(`/api/projects/${projectId}/task-templates`, "GET", memberA);
  assert(r.json.templates.some((t) => t.id === taskId), "tâche modèle listée par task-templates");

  r = await api(`/api/tasks/${taskId}/duplicate`, "POST", memberB, {});
  assert(r.status === 200 && r.json.id, "duplication profonde de tâche réussie");
  const dupTaskId = r.json.id;
  r = await api(`/api/tasks/${dupTaskId}`, "GET", memberB);
  assert(r.json.task.description === "Description modèle" && r.json.task.priority === "HIGH", "description et priorité copiées");
  assert(r.json.task.estimateMin === 120 && r.json.task.isTemplate === false, "estimation copiée et isTemplate remis à false");
  assert(r.json.task.tags.some((t) => t.id === tagId), "étiquettes copiées");
  assert(r.json.task.checklist.length === 1 && r.json.task.checklist[0].done === false, "checklist copiée et réinitialisée (done=false)");
  assert(r.json.task.subtasks.length === 1, "sous-tâche copiée");
  const dupSub = await api(`/api/tasks/${r.json.task.subtasks[0].id}`, "GET", memberB);
  assert(dupSub.json.task.checklist.length === 1 && dupSub.json.task.checklist[0].done === false, "checklist de la sous-tâche réinitialisée");

  // Modèle de projet -> duplication profonde transactionnelle.
  await api(`/api/tasks/${taskId}/comments`, "POST", admin, { body: "Commentaire qui ne doit pas être copié" });
  r = await api(`/api/projects/${projectId}/settings`, "PATCH", admin, { isTemplate: true });
  assert(r.status === 200, "projet marqué comme modèle");
  r = await api("/api/projects/templates", "GET", admin);
  assert(r.json.templates.some((p) => p.id === projectId), "projet modèle listé par /api/projects/templates");

  r = await api("/api/projects", "POST", admin, {
    name: `Copie J4 ${stamp}`,
    spaceId,
    visibility: "PRIVATE",
    templateId: projectId,
    includeTasks: true,
  });
  assert(r.status === 200 && r.json.id, "nouveau projet créé depuis le modèle");
  const clonedProjectId = r.json.id;
  projectIds.push(clonedProjectId);

  const clonedBoard = await api(`/api/projects/${clonedProjectId}`, "GET", admin);
  assert(clonedBoard.json.project.timeEnabled === true && clonedBoard.json.project.fieldsEnabled === true && clonedBoard.json.project.isTemplate === false, "modules copiés et isTemplate=false sur le clone");
  assert(clonedBoard.json.statuses.length === 4, "statuts de workflow copiés");
  const clonedFields = await api(`/api/projects/${clonedProjectId}/fields`, "GET", admin);
  assert(clonedFields.json.fields.length === 6, "définitions des champs personnalisés copiées");
  const clonedTags = await api(`/api/projects/${clonedProjectId}/tags`, "GET", admin);
  assert(clonedTags.json.tags.some((t) => t.name === "UrgentJ4"), "étiquettes copiées");
  assert(clonedBoard.json.tasks.some((t) => t.title === "Tâche J4"), "tâche modèle copiée dans le nouveau projet");
  assert(sql(`SELECT count(*) FROM "Comment" c JOIN "Task" t ON t.id=c."taskId" WHERE t."projectId"='${clonedProjectId}';`) === "0", "aucun commentaire copié depuis le modèle");
  assert(sql(`SELECT count(*) FROM "Activity" WHERE "projectId"='${clonedProjectId}';`) === "0", "aucun historique copié depuis le modèle");

  // 4. Notifications Inbox, Préférences & Bascule silencieuse sans SMTP.
  // Vérifie RBAC admin SMTP + chiffrement mot de passe au repos + désactivation silencieuse.
  r = await api("/api/admin/smtp", "GET", memberA);
  assert(r.status === 403, "configuration SMTP refusée aux non-admins");
  r = await api("/api/admin/smtp", "PUT", admin, {
    enabled: false,
    host: "smtp.interne.local",
    port: 587,
    encryption: "STARTTLS",
    username: "relay",
    password: "SuperSecretSmtpPassword!2026",
    fromEmail: "projets@interne.local",
  });
  assert(r.status === 200, "configuration SMTP enregistrée (désactivée pour bascule silencieuse)");
  const storedEnc = sql(`SELECT "passwordEnc" FROM "SmtpConfig" WHERE id=1;`);
  assert(storedEnc.startsWith("v1:") && !storedEnc.includes("SuperSecretSmtpPassword"), "mot de passe SMTP chiffré au repos (AES-256-GCM)");
  r = await api("/api/admin/smtp", "GET", admin);
  assert(r.json.config.hasPassword === true && !("password" in r.json.config), "GET /api/admin/smtp ne renvoie jamais le mot de passe");

  // Événements de notifications (sans SMTP actif -> aucune erreur, bascule Inbox seule).
  r = await api(`/api/tasks/${taskId}/assignees`, "PUT", admin, { userIds: [memberAId] });
  assert(r.status === 200, "assignation réussie sans SMTP");
  r = await api(`/api/tasks/${taskId}/comments`, "POST", admin, { body: "Salut @Alice et @David, merci de vérifier !" });
  assert(r.status === 200, "commentaire avec mention réussi sans SMTP");
  r = await api(`/api/projects/${projectId}`, "PATCH", admin, { taskId, statusId: doingId, beforeId: null, afterId: null });
  assert(r.status === 200, "déplacement statut réussi sans SMTP");

  const inboxA = await api("/api/me/notifications?filter=all", "GET", memberA);
  assert(inboxA.status === 200 && inboxA.json.unreadCount >= 3, "Alice reçoit ses notifications (assignation, mention, statut)");
  const typesA = new Set(inboxA.json.notifications.map((n) => n.type));
  assert(typesA.has("ASSIGNED") && typesA.has("MENTION") && typesA.has("STATUS_CHANGED"), "types ASSIGNED, MENTION et STATUS_CHANGED bien générés");
  const inboxMentions = await api("/api/me/notifications?filter=mentions", "GET", memberA);
  assert(inboxMentions.json.notifications.length >= 1 && inboxMentions.json.notifications.every((n) => n.type === "MENTION"), "filtre Mentions de l'Inbox opérationnel");

  const inboxAdmin = await api("/api/me/notifications?filter=all", "GET", admin);
  assert(!inboxAdmin.json.notifications.some((n) => n.taskId === taskId), "l'auteur de l'action ne reçoit jamais ses propres notifications");

  const inboxOutsider = await api("/api/me/notifications?filter=all", "GET", outsider);
  assert(!inboxOutsider.json.notifications.some((n) => n.taskId === taskId), "l'extérieur sans accès projet ne reçoit aucune notification même mentionné");

  // Préférences : désactiver In-app sur COMMENT pour Alice.
  r = await api("/api/me/notification-prefs", "PUT", memberA, {
    prefs: [{ type: "COMMENT", inApp: false, email: false }],
  });
  assert(r.status === 200, "préférences de notification enregistrées");
  const beforeCommentCount = (await api("/api/me/notifications?filter=all", "GET", memberA)).json.notifications.length;
  await api(`/api/tasks/${taskId}/comments`, "POST", admin, { body: "Un commentaire sans mention" });
  const afterCommentCount = (await api("/api/me/notifications?filter=all", "GET", memberA)).json.notifications.length;
  assert(afterCommentCount === beforeCommentCount, "préférence In-app désactivée respectée pour COMMENT");

  // Marquer lu (unitaire puis tout marquer comme lu).
  const firstNotifId = inboxA.json.notifications[0].id;
  r = await api("/api/me/notifications", "PATCH", memberA, { id: firstNotifId });
  assert(r.status === 200, "notification marquée comme lue");
  r = await api("/api/me/notifications", "PATCH", memberA, { all: true });
  assert(r.status === 200, "toutes les notifications marquées comme lues");
  const afterReadAll = await api("/api/me/notifications?filter=unread", "GET", memberA);
  assert(afterReadAll.json.unreadCount === 0 && afterReadAll.json.notifications.length === 0, "compteur non-lus à 0 après Tout marquer comme lu");

  // 5. Patch 4.1 — Modules ON/OFF, drag hors colonne Terminé, suppression tâche complète.
  // 5a. Basculement ON puis OFF des 4 modules via PATCH /api/projects/[id]/settings.
  for (const mod of ["epicsEnabled", "timeEnabled", "fieldsEnabled", "depsEnabled"]) {
    r = await api(`/api/projects/${projectId}/settings`, "PATCH", admin, { [mod]: true });
    assert(r.status === 200, `module ${mod} activé (ON)`);
    let getSettings = await api(`/api/projects/${projectId}/settings`, "GET", admin);
    assert(getSettings.status === 200 && getSettings.json.project?.[mod] === true, `GET settings confirme ${mod}=true`);
    assert(sql(`SELECT "${mod}" FROM "Project" WHERE id='${projectId}';`) === "t", `BDD confirme ${mod}=true`);

    r = await api(`/api/projects/${projectId}/settings`, "PATCH", admin, { [mod]: false });
    assert(r.status === 200, `module ${mod} désactivé (OFF)`);
    getSettings = await api(`/api/projects/${projectId}/settings`, "GET", admin);
    assert(getSettings.status === 200 && getSettings.json.project?.[mod] === false, `GET settings confirme ${mod}=false`);
    assert(sql(`SELECT "${mod}" FROM "Project" WHERE id='${projectId}';`) === "f", `BDD confirme ${mod}=false`);
  }

  // 5b. Déplacement d'une tâche depuis COMPLETED vers un statut actif (stack en tête + completedAt=null).
  const boardBefore = await api(`/api/projects/${projectId}`, "GET", admin);
  const doneStatus = boardBefore.json.statuses.find((s) => s.category === "COMPLETED");
  assert(!!doneStatus, "statut COMPLETED présent sur le projet");

  // Créer une tâche de référence déjà en haut de À faire, puis déplacer dupTaskId (tâche réelle, isTemplate=false) vers Terminé puis retour en tête de À faire.
  r = await api(`/api/projects/${projectId}`, "POST", memberA, { statusId: todoId, title: "Tâche déjà dans À faire" });
  assert(r.status === 200, "tâche témoin créée dans À faire");
  const todoTasksBefore = (await api(`/api/projects/${projectId}`, "GET", memberA)).json.tasks.filter((t) => t.statusId === todoId);
  const firstTodoBefore = todoTasksBefore[0];
  assert(!!firstTodoBefore, "première tâche de À faire identifiée");

  // Aller vers Terminé -> completedAt renseigné.
  r = await api(`/api/projects/${projectId}`, "PATCH", memberA, { taskId: dupTaskId, statusId: doneStatus.id, beforeId: null, afterId: null });
  assert(r.status === 200, "tâche déplacée vers Terminé");
  let movedDetail = await api(`/api/tasks/${dupTaskId}`, "GET", memberA);
  assert(!!movedDetail.json.task.completedAt, "completedAt renseigné en colonne Terminé");

  // Sortie de Terminé vers À faire (mode stack : beforeId=null, afterId=firstTodoBefore.id).
  r = await api(`/api/projects/${projectId}`, "PATCH", memberA, {
    taskId: dupTaskId,
    statusId: todoId,
    beforeId: null,
    afterId: firstTodoBefore.id,
  });
  assert(r.status === 200, "tâche déplacée hors de Terminé vers À faire");
  movedDetail = await api(`/api/tasks/${dupTaskId}`, "GET", memberA);
  assert(movedDetail.json.task.completedAt === null, "completedAt remis à null après sortie de Terminé");
  const todoTasksAfter = (await api(`/api/projects/${projectId}`, "GET", memberA)).json.tasks.filter((t) => t.statusId === todoId);
  assert(todoTasksAfter[0]?.id === dupTaskId, "tâche sortie de Terminé placée en tête de la colonne cible (mode stack)");

  // 5c. Suppression complète d'une tâche depuis TaskPanel (RBAC + pièce jointe disque + nettoyage board).
  const detailAsMember = await api(`/api/tasks/${dupTaskId}`, "GET", memberA);
  assert(detailAsMember.json.canDelete === false, "canDelete=false pour un simple membre");
  const detailAsAdmin = await api(`/api/tasks/${dupTaskId}`, "GET", admin);
  assert(detailAsAdmin.json.canDelete === true, "canDelete=true pour un chef de projet / admin");

  // Upload d'une pièce jointe (PDF valide) sur la tâche avant suppression.
  const attForm = new FormData();
  attForm.set("file", new Blob(["%PDF-1.4\n% patch 4.1 test\n"], { type: "application/pdf" }), "note-p41.pdf");
  const upRes = await fetch(`${BASE}/api/tasks/${dupTaskId}/attachments`, {
    method: "POST",
    headers: { Origin: BASE, Cookie: memberA },
    body: attForm,
  });
  assert(upRes.status === 200, "pièce jointe téléversée sur la tâche à supprimer");
  const attKey = sql(`SELECT "storageKey" FROM "Attachment" WHERE "taskId"='${dupTaskId}' LIMIT 1;`);
  assert(!!attKey, "clé de stockage de la pièce jointe présente en base");

  // Refus 403 pour un simple membre.
  r = await api(`/api/tasks/${dupTaskId}`, "DELETE", memberA);
  assert(r.status === 403, "DELETE /api/tasks/[taskId] refusé à un simple membre");

  // Suppression autorisée pour admin / MANAGER.
  r = await api(`/api/tasks/${dupTaskId}`, "DELETE", admin);
  assert(r.status === 200, "tâche supprimée via DELETE /api/tasks/[taskId]");
  assert((await api(`/api/tasks/${dupTaskId}`, "GET", admin)).status === 404, "tâche introuvable (404) après suppression");
  const boardAfterDel = await api(`/api/projects/${projectId}`, "GET", admin);
  assert(!boardAfterDel.json.tasks.some((t) => t.id === dupTaskId), "tâche retirée du tableau après suppression");
  assert(sql(`SELECT count(*) FROM "Attachment" WHERE "taskId"='${dupTaskId}';`) === "0", "pièce jointe supprimée en base");
  const fileExists = execFileSync(
    "docker",
    ["compose", "exec", "-T", "app", "sh", "-c", `test -f "/app/uploads/tasks/${attKey}" && echo YES || echo NO`],
    { encoding: "utf8" },
  ).trim();
  assert(fileExists === "NO", "fichier pièce jointe nettoyé du disque après suppression de la tâche");

  // 6. Patch 4.2 — Epics CRUD (avec completedCount) & Étiquettes CRUD (PATCH + DELETE).
  r = await api(`/api/projects/${projectId}/settings`, "PATCH", admin, { epicsEnabled: true });
  assert(r.status === 200, "module Epics réactivé pour test 4.2");
  r = await api(`/api/projects/${projectId}/epics`, "POST", admin, { title: "Epic P42" });
  assert(r.status === 200 && r.json.epic?.id, "Epic P42 créé");
  const epicId = r.json.epic.id;
  const remainingTaskId = firstTodoBefore.id;
  await api(`/api/tasks/${remainingTaskId}`, "PATCH", memberA, { epicId });
  let epicsList = await api(`/api/projects/${projectId}/epics`, "GET", memberA);
  const epicEntry = epicsList.json.epics.find((e) => e.id === epicId);
  assert(epicEntry?._count?.tasks === 1 && epicEntry?.completedCount === 0, "GET epics expose _count.tasks et completedCount");
  r = await api(`/api/projects/${projectId}/epics/${epicId}`, "PATCH", admin, { title: "Epic P42 Renommé" });
  assert(r.status === 200, "Epic renommé");
  r = await api(`/api/projects/${projectId}/epics/${epicId}`, "DELETE", admin);
  assert(r.status === 200, "Epic supprimé");
  const afterEpicDel = await api(`/api/tasks/${remainingTaskId}`, "GET", memberA);
  assert(afterEpicDel.status === 200 && afterEpicDel.json.task.epicId === null, "suppression Epic détache la tâche sans la supprimer");

  // Étiquettes PATCH + DELETE.
  r = await api(`/api/projects/${projectId}/tags`, "POST", admin, { name: "TagP42", color: "#3b82f6" });
  assert(r.status === 200 && r.json.tag?.id, "étiquette TagP42 créée");
  const p42TagId = r.json.tag.id;
  assert((await api(`/api/projects/${projectId}/tags/${p42TagId}`, "DELETE", memberA)).status === 403, "suppression étiquette refusée à un simple membre");
  r = await api(`/api/projects/${projectId}/tags/${p42TagId}`, "PATCH", admin, { name: "TagP42Mod", color: "#22c55e" });
  assert(r.status === 200 && r.json.tag?.name === "TagP42Mod" && r.json.tag?.color === "#22c55e", "étiquette renommée et recolorée");
  r = await api(`/api/projects/${projectId}/tags/${p42TagId}`, "DELETE", admin);
  assert(r.status === 200, "étiquette supprimée");
  const tagsAfter = await api(`/api/projects/${projectId}/tags`, "GET", memberA);
  assert(!tagsAfter.json.tags.some((t) => t.id === p42TagId), "étiquette absente après suppression");

  // 7. Patch 4.2b — Contrats JSON exacts consommés par TaskPanel avec les 4 modules activés + Epics + Étiquettes.
  r = await api(`/api/projects/${projectId}/settings`, "PATCH", admin, {
    epicsEnabled: true, timeEnabled: true, fieldsEnabled: true, depsEnabled: true,
  });
  assert(r.status === 200, "4 modules activés simultanément pour audit contrat TaskPanel");
  const cEpic = await api(`/api/projects/${projectId}/epics`, "POST", admin, { title: "Epic Contrat" });
  const cTag = await api(`/api/projects/${projectId}/tags`, "POST", admin, { name: "TagContrat", color: "#8b5cf6" });
  assert(cEpic.status === 200 && cTag.status === 200, "Epic et Étiquette de contrat créés");

  const [tDetail, tEpics, tTags, tUsers, tBoard] = await Promise.all([
    api(`/api/tasks/${remainingTaskId}`, "GET", memberA),
    api(`/api/projects/${projectId}/epics`, "GET", memberA),
    api(`/api/projects/${projectId}/tags`, "GET", memberA),
    api(`/api/projects/${projectId}/collaborators`, "GET", memberA),
    api(`/api/projects/${projectId}`, "GET", memberA),
  ]);
  assert(
    tDetail.status === 200
    && Array.isArray(tDetail.json.task?.assignees)
    && Array.isArray(tDetail.json.task?.tags)
    && Array.isArray(tDetail.json.task?.checklist)
    && Array.isArray(tDetail.json.task?.subtasks)
    && Array.isArray(tDetail.json.task?.comments)
    && Array.isArray(tDetail.json.task?.attachments)
    && Array.isArray(tDetail.json.task?.timeEntries)
    && Array.isArray(tDetail.json.task?.fieldValues)
    && Array.isArray(tDetail.json.task?.activities)
    && Array.isArray(tDetail.json.task?.blocking)
    && Array.isArray(tDetail.json.task?.blockedBy)
    && Array.isArray(tDetail.json.task?.project?.fields),
    "contrat GET /api/tasks/[taskId] : toutes les collections TaskPanel sont des tableaux",
  );
  assert(Array.isArray(tEpics.json.epics) && tEpics.json.epics.length >= 1, "contrat GET /api/projects/[id]/epics renvoie un tableau epics");
  assert(Array.isArray(tTags.json.tags) && tTags.json.tags.length >= 1, "contrat GET /api/projects/[id]/tags renvoie un tableau tags");
  assert(Array.isArray(tUsers.json.users) && tUsers.json.users.length >= 1, "contrat GET /api/projects/[id]/collaborators renvoie un tableau users");
  assert(Array.isArray(tBoard.json.statuses) && Array.isArray(tBoard.json.tasks), "contrat GET /api/projects/[id] renvoie statuses et tasks en tableaux");

  console.log("TOUS LES TESTS JALON 4 PASSENT");
} finally {
  for (const pid of projectIds) {
    sql(`DELETE FROM "Project" WHERE id='${pid}';`);
  }
  for (const sid of spaceIds) {
    sql(`DELETE FROM "Space" WHERE id='${sid}';`);
  }
  if (userEmails.length) {
    sql(`DELETE FROM "User" WHERE email IN (${userEmails.map((e) => `'${e}'`).join(",")});`);
  }
  sql(`DELETE FROM "SmtpConfig" WHERE id=1;`);
  console.log("OK - données Jalon 4 nettoyées");
}
