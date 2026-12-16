import { execFileSync } from "node:child_process";

const BASE = "http://localhost:3000";

function assert(cond, msg) {
  if (!cond) throw new Error(msg);
  console.log("OK -", msg);
}

function sql(query) {
  return execFileSync(
    "docker",
    ["compose", "exec", "-T", "db", "psql", "-U", "app", "-d", "gestion", "-tAc", query],
    { encoding: "utf8" },
  ).trim();
}

async function login(email, password) {
  const html = await (await fetch(`${BASE}/login`)).text();
  const action = html.match(/\$ACTION_ID_([a-f0-9]+)/)?.[1];
  const fd = new FormData();
  fd.set(`$ACTION_ID_${action}`, "");
  fd.set("email", email);
  fd.set("password", password);
  const res = await fetch(`${BASE}/login`, {
    method: "POST",
    headers: { Origin: BASE },
    body: fd,
    redirect: "manual",
  });
  return res.headers.get("set-cookie")?.split(";")[0] ?? "";
}

async function api(path, method, cookie, body) {
  const res = await fetch(`${BASE}${path}`, {
    method,
    headers: {
      Origin: BASE,
      Cookie: cookie,
      ...(body !== undefined ? { "Content-Type": "application/json" } : {}),
    },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  const json = await res.json().catch(() => ({}));
  return { status: res.status, json, headers: res.headers };
}

const stamp = Date.now();
const viewerEmail = `uxp-viewer-${stamp}@test.local`;
const memberEmail = `uxp-member-${stamp}@test.local`;
const outsiderEmail = `uxp-out-${stamp}@test.local`;

let spaceId = "";
let projectId = "";
let viewerId = "";
let memberId = "";
let outsiderId = "";

try {
  const admin = await login(
    process.env.ADMIN_EMAIL || "admin@example.com",
    process.env.ADMIN_PASSWORD || "ChangeMe123!",
  );
  assert(Boolean(admin), "connexion administrateur");

  let r = await api("/api/admin/users", "POST", admin, { name: "Valérie Lectrice", email: viewerEmail, password: "Motdepasse1!", role: "USER" });
  viewerId = r.json.id;
  r = await api("/api/admin/users", "POST", admin, { name: "Marc Membre", email: memberEmail, password: "Motdepasse1!", role: "USER" });
  memberId = r.json.id;
  r = await api("/api/admin/users", "POST", admin, { name: "Olivier Externe", email: outsiderEmail, password: "Motdepasse1!", role: "USER" });
  outsiderId = r.json.id;

  const viewer = await login(viewerEmail, "Motdepasse1!");
  const member = await login(memberEmail, "Motdepasse1!");
  const outsider = await login(outsiderEmail, "Motdepasse1!");
  assert(Boolean(viewer && member && outsider), "connexions utilisateurs réussies");

  r = await api("/api/spaces", "POST", admin, { name: `Espace UXP ${stamp}` });
  spaceId = r.json.id;
  r = await api("/api/projects", "POST", admin, { name: `Projet UXP ${stamp}`, spaceId, visibility: "PRIVATE" });
  projectId = r.json.id;

  await api(`/api/projects/${projectId}/members`, "POST", admin, { email: viewerEmail, role: "VIEWER" });
  await api(`/api/projects/${projectId}/members`, "POST", admin, { email: memberEmail, role: "MEMBER" });

  // Activer Epics, Jalons, Temps.
  r = await api(`/api/projects/${projectId}/settings`, "PATCH", admin, {
    epicsEnabled: true,
    milestonesEnabled: true,
    timeEnabled: true,
  });
  assert(r.status === 200, "modules Epics + Jalons + Temps activés");

  const boardInit = await api(`/api/projects/${projectId}`, "GET", admin);
  const statuses = boardInit.json.statuses;
  const todoStatus = statuses.find((s) => s.category === "UNSTARTED" || s.category === "BACKLOG") ?? statuses[0];
  const startedStatus = statuses.find((s) => s.category === "STARTED") ?? statuses[1] ?? statuses[0];
  const doneStatus = statuses.find((s) => s.category === "COMPLETED") ?? statuses[statuses.length - 1];

  // Créer un Epic, un Jalon et une Étiquette.
  const epicId = (await api(`/api/projects/${projectId}/epics`, "POST", admin, { title: "Epic Centralisé" })).json.epic.id;
  const milestoneId = (await api(`/api/projects/${projectId}/milestones`, "POST", admin, { title: "Jalon Export", dueDate: "2026-12-28" })).json.milestone.id;
  const tagId = (await api(`/api/projects/${projectId}/tags`, "POST", admin, { name: "Release", color: "#3b82f6" })).json.tag.id;

  // =========================================================================
  // 1. CRUD complet des Modèles de tâches autonomes + invisibilité totale
  // =========================================================================
  const uniqueTplKeyword = `ModeleAutonome${stamp}`;

  // RBAC : MEMBER et VIEWER refusés pour POST.
  r = await api(`/api/projects/${projectId}/task-templates`, "POST", member, { title: "Refusé membre" });
  assert(r.status === 403, "POST task-templates refusé à MEMBER (403)");
  r = await api(`/api/projects/${projectId}/task-templates`, "POST", viewer, { title: "Refusé viewer" });
  assert(r.status === 403, "POST task-templates refusé à VIEWER (403)");

  // Création d'un modèle complet de zéro par MANAGER/ADMIN.
  r = await api(`/api/projects/${projectId}/task-templates`, "POST", admin, {
    title: uniqueTplKeyword,
    description: "## Procédure\n\nVérifier les sauvegardes.",
    priority: "HIGH",
    statusId: startedStatus.id,
    estimateMin: 90,
    tagIds: [tagId],
    checklist: ["Sauvegarder la base", "Vérifier les logs"],
    subtasks: ["Sous-tâche QA", "Sous-tâche Doc"],
  });
  assert(r.status === 200 && r.json.template?.id, "modèle de tâche créé de zéro");
  const tplId = r.json.template.id;
  assert(r.json.template._count.checklist === 2 && r.json.template._count.subtasks === 2, "modèle inclut 2 checklists et 2 sous-tâches");

  // Modification du modèle (PATCH) + RBAC.
  assert((await api(`/api/projects/${projectId}/task-templates/${tplId}`, "PATCH", member, { title: "Refusé" })).status === 403, "PATCH task-templates refusé à MEMBER (403)");
  r = await api(`/api/projects/${projectId}/task-templates/${tplId}`, "PATCH", admin, {
    title: `${uniqueTplKeyword} v2`,
    checklist: ["Sauvegarder la base", "Vérifier les logs", "Notifier l'équipe"],
    subtasks: ["Sous-tâche QA"],
  });
  assert(r.status === 200 && r.json.template._count.checklist === 3 && r.json.template._count.subtasks === 1, "modèle mis à jour via PATCH");

  // Vérification d'INVISIBILITÉ TOTALE du modèle (et de ses sous-tâches modèles) dans toutes les vues/APIs !
  const boardCheck = await api(`/api/projects/${projectId}`, "GET", admin);
  assert(boardCheck.json.tasks.length === 0, "modèle et sous-tâches modèles invisibles dans Kanban (GET /api/projects/[id])");

  const listCheck = await api(`/api/projects/${projectId}/tasks`, "GET", admin);
  assert(listCheck.json.tasks.length === 0, "modèle invisible dans Liste/Gantt (GET /api/projects/[id]/tasks)");

  const archCheck = await api(`/api/projects/${projectId}/archive`, "GET", admin);
  assert(archCheck.json.tasks.length === 0, "modèle invisible dans Archives");

  const meCheck = await api("/api/me/tasks", "GET", admin);
  assert(!meCheck.json.tasks.some((t) => t.id === tplId || t.title.includes(uniqueTplKeyword)), "modèle invisible dans Mon Espace (/api/me/tasks)");

  const searchCheck = await api(`/api/search?q=${encodeURIComponent(uniqueTplKeyword)}`, "GET", admin);
  assert(searchCheck.json.tasks.length === 0, "modèle invisible dans la recherche globale Ctrl+K (/api/search)");

  const tagsCheck = await api(`/api/projects/${projectId}/tags`, "GET", admin);
  const relTag = tagsCheck.json.tags.find((t) => t.id === tagId);
  assert(relTag && relTag._count.tasks === 0, "modèle exclu du compteur d'étiquettes");

  const ovCheck = await api(`/api/projects/${projectId}/overview`, "GET", admin);
  assert(ovCheck.json.stats.total === 0, "modèle exclu des statistiques Aperçu");
  assert(Array.isArray(ovCheck.json.epics) && ovCheck.json.epics.some((e) => e.id === epicId), "Aperçu expose la carte Epics lorsque epicsEnabled=true");

  // Instanciation du modèle par un MEMBER dans todoStatus (mode stack, sans altérer le modèle).
  r = await api(`/api/projects/${projectId}`, "POST", member, { title: "Tâche existante en colonne", statusId: todoStatus.id, epicId, milestoneId });
  assert(r.status === 200, "tâche existante créée");

  r = await api(`/api/tasks/${tplId}/duplicate`, "POST", member, { statusId: todoStatus.id });
  assert(r.status === 200 && r.json.id, "instanciation du modèle réussie");
  const instId = r.json.id;

  const instDetail = await api(`/api/tasks/${instId}`, "GET", member);
  assert(instDetail.json.task.isTemplate === false, "instance créée a isTemplate=false");
  assert(instDetail.json.task.title === `${uniqueTplKeyword} v2`, "instance hérite du titre du modèle");
  assert(instDetail.json.task.checklist.length === 3 && instDetail.json.task.checklist.every((c) => c.done === false), "checklist instanciée avec done=false");
  assert(instDetail.json.task.subtasks.length === 1, "sous-tâche instanciée");

  // Vérifier que l'instance est en tête de la colonne cible (mode stack).
  const boardAfterInst = await api(`/api/projects/${projectId}`, "GET", member);
  const todoCol = boardAfterInst.json.tasks.filter((t) => t.statusId === todoStatus.id);
  assert(todoCol[0]?.id === instId, "instance placée en tête de colonne (mode stack)");

  // Vérifier l'action « Enregistrer comme modèle » (copie détachée sans toucher la tâche réelle).
  const realTask = boardAfterInst.json.tasks.find((t) => t.title === "Tâche existante en colonne");
  r = await api(`/api/projects/${projectId}/task-templates`, "POST", admin, { sourceTaskId: realTask.id });
  assert(r.status === 200 && r.json.template?.id && r.json.template.id !== realTask.id, "Enregistrer comme modèle crée une copie détachée");
  const savedTplId = r.json.template.id;
  const realAfterSave = await api(`/api/tasks/${realTask.id}`, "GET", admin);
  assert(realAfterSave.status === 200 && realAfterSave.json.task.isTemplate === false, "tâche source conservée intacte (isTemplate=false)");

  // Garde anti-doublon : 409 sur doublon de titre normalisé (casse/espaces), création directe et depuis tâche.
  r = await api(`/api/projects/${projectId}/task-templates`, "POST", admin, {
    title: `  ${uniqueTplKeyword.toUpperCase()}   V2  `,
  });
  assert(r.status === 409 && r.json.existingTemplateId === tplId, "POST task-templates doublon (création directe) refusé avec 409 et existingTemplateId");

  r = await api(`/api/projects/${projectId}/task-templates`, "POST", admin, {
    sourceTaskId: realTask.id,
    title: "  tâche   existante en colonne ",
  });
  assert(r.status === 409 && r.json.existingTemplateId === savedTplId, "POST task-templates doublon (depuis tâche) refusé avec 409 et existingTemplateId");

  // Remplacement explicite avec overwriteTemplateId : met à jour le modèle existant sans créer de doublon.
  const tplCountBeforeOverwrite = (await api(`/api/projects/${projectId}/task-templates`, "GET", admin)).json.templates.length;
  r = await api(`/api/projects/${projectId}/task-templates`, "POST", admin, {
    sourceTaskId: realTask.id,
    title: "Tâche existante en colonne",
    overwriteTemplateId: savedTplId,
  });
  assert(r.status === 200 && r.json.updated === true && r.json.template?.id === savedTplId, "remplacement explicite (overwriteTemplateId) met à jour le modèle existant");
  const tplCountAfterOverwrite = (await api(`/api/projects/${projectId}/task-templates`, "GET", admin)).json.templates.length;
  assert(tplCountAfterOverwrite === tplCountBeforeOverwrite, "aucun modèle en doublon créé après remplacement");

  // Suppression d'un modèle : MEMBER refusé (403), ADMIN autorisé (200), tâches déjà instanciées intactes !
  assert((await api(`/api/projects/${projectId}/task-templates/${tplId}`, "DELETE", member)).status === 403, "DELETE task-templates refusé à MEMBER (403)");
  assert((await api(`/api/projects/${projectId}/task-templates/${tplId}`, "DELETE", admin)).status === 200, "DELETE task-templates réussi par ADMIN");
  assert((await api(`/api/tasks/${instId}`, "GET", member)).status === 200, "tâche instanciée intacte après suppression du modèle");

  // =========================================================================
  // 2. Exports enrichis (tasks-export.csv, time-report.csv, export.json)
  // =========================================================================
  // Préparer : 1 tâche avec formule malveillante dans todoStatus, 1 tâche archivée dans doneStatus, et 2 saisies temps (dates & users différents).
  await api(`/api/projects/${projectId}`, "POST", member, { title: "=CMD|'/C calc'!A0", statusId: todoStatus.id, epicId, milestoneId });
  await api(`/api/projects/${projectId}`, "POST", member, { title: "Tâche archivée export", statusId: doneStatus.id });

  const allTasks = (await api(`/api/projects/${projectId}/tasks`, "GET", admin)).json.tasks;
  const evilTask = allTasks.find((t) => t.title === "=CMD|'/C calc'!A0");
  const archTask = allTasks.find((t) => t.title === "Tâche archivée export");
  await api(`/api/tasks/${archTask.id}/archive`, "PATCH", admin, { archived: true });

  await api(`/api/tasks/${evilTask.id}/time`, "POST", member, { duration: "1h", date: "2026-12-05", comment: "+SUM(A1:A5)" });
  await api(`/api/tasks/${realTask.id}/time`, "POST", admin, { duration: "30m", date: "2026-12-15", comment: "Revue finale" });

  // Export tâches CSV : contrôle RBAC.
  assert((await fetch(`${BASE}/api/projects/${projectId}/tasks-export.csv`, { headers: { Cookie: outsider } })).status === 403, "tasks-export.csv refusé à non-membre (403)");

  // Export par défaut (hors archivées, colonnes avancées incluses).
  const expDefault = await fetch(`${BASE}/api/projects/${projectId}/tasks-export.csv`, { headers: { Cookie: viewer } });
  assert(expDefault.status === 200, "tasks-export.csv autorisé dès VIEWER (200)");
  assert(expDefault.headers.get("cache-control") === "private, no-store", "tasks-export.csv Cache-Control private, no-store");
  const expDefaultBuf = Buffer.from(await expDefault.arrayBuffer());
  assert(expDefaultBuf[0] === 0xef && expDefaultBuf[1] === 0xbb && expDefaultBuf[2] === 0xbf, "tasks-export.csv commence par BOM UTF-8");
  const expDefaultTxt = expDefaultBuf.toString("utf8").slice(1);
  assert(expDefaultTxt.includes(";Epic;Jalon;"), "tasks-export.csv inclut colonnes avancées par défaut");
  assert(expDefaultTxt.includes("'=CMD|'/C calc'!A0"), "tasks-export.csv neutralise =CMD(...)");
  assert(!expDefaultTxt.includes("Tâche archivée export"), "tasks-export.csv exclut les archivées par défaut");
  assert(!expDefaultTxt.includes(savedTplId), "tasks-export.csv exclut les modèles");

  // Export avec includeArchived=1 & statusId=doneStatus.id & advanced=0.
  const expArch = await fetch(
    `${BASE}/api/projects/${projectId}/tasks-export.csv?includeArchived=1&statusId=${doneStatus.id}&advanced=0`,
    { headers: { Cookie: viewer } },
  );
  const expArchTxt = (await expArch.text()).slice(1);
  assert(expArch.status === 200, "tasks-export.csv avec options répond 200");
  assert(expArchTxt.includes("Tâche archivée export"), "includeArchived=1 inclut la tâche archivée");
  assert(!expArchTxt.includes("Tâche existante en colonne"), "statusId filtre uniquement sur le statut demandé");
  assert(!expArchTxt.includes(";Epic;"), "advanced=0 omet les colonnes avancées");

  // Export rapport de temps CSV avec filtres période + collaborateur.
  const badRange = await fetch(`${BASE}/api/projects/${projectId}/time-report.csv?from=2026-12-20&to=2026-12-10`, { headers: { Cookie: viewer } });
  assert(badRange.status === 400, "time-report.csv refuse from > to (400)");

  const timeFiltered = await fetch(
    `${BASE}/api/projects/${projectId}/time-report.csv?from=2026-12-01&to=2026-12-10&userId=${memberId}`,
    { headers: { Cookie: viewer } },
  );
  const timeFilteredTxt = (await timeFiltered.text()).slice(1);
  assert(timeFiltered.status === 200, "time-report.csv filtré par période et collaborateur répond 200");
  assert(timeFilteredTxt.includes("'+SUM(A1:A5)"), "time-report.csv neutralise +SUM(...)");
  assert(!timeFilteredTxt.includes("Revue finale"), "time-report.csv exclut les entrées hors période / autre utilisateur");

  // Export JSON complet du projet.
  assert((await fetch(`${BASE}/api/projects/${projectId}/export.json`, { headers: { Cookie: outsider } })).status === 403, "export.json refusé à non-membre (403)");
  const jsonExp = await fetch(`${BASE}/api/projects/${projectId}/export.json`, { headers: { Cookie: viewer } });
  assert(jsonExp.status === 200 && jsonExp.headers.get("cache-control") === "private, no-store", "export.json répond 200 avec Cache-Control strict");
  const jsonData = await jsonExp.json();
  assert(Array.isArray(jsonData.tasks) && !jsonData.tasks.some((t) => t.id === savedTplId), "export.json exclut strictement les tâches modèles");
  assert(Array.isArray(jsonData.epics) && Array.isArray(jsonData.milestones), "export.json contient epics et milestones");

  console.log("TOUS LES TESTS PATCH UX, MODÈLES & EXPORTS PASSENT");
} finally {
  if (projectId) sql(`DELETE FROM "Project" WHERE id='${projectId}';`);
  if (spaceId) sql(`DELETE FROM "Space" WHERE id='${spaceId}';`);
  const userIds = [viewerId, memberId, outsiderId].filter(Boolean);
  if (userIds.length) {
    const inList = userIds.map((x) => `'${x}'`).join(",");
    sql(`DELETE FROM "Session" WHERE "userId" IN (${inList}); DELETE FROM "User" WHERE id IN (${inList});`);
  }
}
