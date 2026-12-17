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
const viewerEmail = `lot5-viewer-${stamp}@test.local`;
const memberEmail = `lot5-member-${stamp}@test.local`;
const outsiderEmail = `lot5-out-${stamp}@test.local`;

let spaceId = "";
let projectId = "";
let clonedProjectId = "";
let viewerId = "";
let memberId = "";
let outsiderId = "";

try {
  const admin = await login(
    process.env.ADMIN_EMAIL || "admin@example.com",
    process.env.ADMIN_PASSWORD || "ChangeMe123!",
  );
  assert(Boolean(admin), "connexion administrateur");

  // Créer 3 utilisateurs : viewer, member, outsider.
  let r = await api("/api/admin/users", "POST", admin, { name: "Victor Lecteur", email: viewerEmail, password: "Motdepasse1!", role: "USER" });
  assert(r.status === 200 && r.json.id, "viewer créé");
  viewerId = r.json.id;

  r = await api("/api/admin/users", "POST", admin, { name: "Marie Membre", email: memberEmail, password: "Motdepasse1!", role: "USER" });
  assert(r.status === 200 && r.json.id, "member créé");
  memberId = r.json.id;

  r = await api("/api/admin/users", "POST", admin, { name: "Oscar Externe", email: outsiderEmail, password: "Motdepasse1!", role: "USER" });
  assert(r.status === 200 && r.json.id, "outsider créé");
  outsiderId = r.json.id;

  const viewer = await login(viewerEmail, "Motdepasse1!");
  const member = await login(memberEmail, "Motdepasse1!");
  const outsider = await login(outsiderEmail, "Motdepasse1!");
  assert(Boolean(viewer && member && outsider), "connexions viewer/member/outsider réussies");

  // Créer un espace et un projet privé.
  r = await api("/api/spaces", "POST", admin, { name: `Espace Lot5 ${stamp}` });
  assert(r.status === 200 && r.json.id, "espace créé");
  spaceId = r.json.id;

  r = await api("/api/projects", "POST", admin, { name: `Projet Lot5 ${stamp}`, spaceId, visibility: "PRIVATE" });
  assert(r.status === 200 && r.json.id, "projet créé");
  projectId = r.json.id;

  // Attribuer les rôles VIEWER et MEMBER.
  assert((await api(`/api/projects/${projectId}/members`, "POST", admin, { email: viewerEmail, role: "VIEWER" })).status === 200, "viewer rattaché");
  assert((await api(`/api/projects/${projectId}/members`, "POST", admin, { email: memberEmail, role: "MEMBER" })).status === 200, "member rattaché");

  // 1. Module Jalons désactivé par défaut.
  r = await api(`/api/projects/${projectId}/milestones`, "POST", member, { title: "Doit échouer", dueDate: "2026-12-25" });
  assert(r.status === 400, "création de jalon refusée lorsque milestonesEnabled=false");

  // Activer milestonesEnabled + timeEnabled + isTemplate (pour tester la copie de modèle ensuite).
  r = await api(`/api/projects/${projectId}/settings`, "PATCH", admin, {
    milestonesEnabled: true,
    timeEnabled: true,
    isTemplate: true,
    description: "## Objectifs\n\nLivrer le **Lot 5** avec jalons et exports CSV.",
  });
  assert(r.status === 200, "modules Jalons + Temps activés et description enregistrée");

  // Un MEMBER ne peut pas modifier la description projet (réservé MANAGER/ADMIN).
  r = await api(`/api/projects/${projectId}/settings`, "PATCH", member, { description: "Pirate" });
  assert(r.status === 403, "édition description projet refusée pour MEMBER (403)");

  // 2. CRUD Jalons + contrôle RBAC.
  r = await api(`/api/projects/${projectId}/milestones`, "POST", viewer, { title: "Refusé viewer", dueDate: "2026-12-25" });
  assert(r.status === 403, "création de jalon refusée pour VIEWER (403)");

  r = await api(`/api/projects/${projectId}/milestones`, "POST", outsider, { title: "Refusé outsider", dueDate: "2026-12-25" });
  assert(r.status === 403, "création de jalon refusée pour non-membre (403)");

  r = await api(`/api/projects/${projectId}/milestones`, "POST", member, {
    title: "Livraison Beta",
    description: "Validation recette interne",
    dueDate: "2026-12-28",
    color: "#3b82f6",
  });
  assert(r.status === 200 && r.json.milestone?.id, "MEMBER peut créer un jalon");
  const milestoneId = r.json.milestone.id;

  // PATCH statut REACHED puis déplacement date (comme sur Gantt) par MEMBER.
  r = await api(`/api/projects/${projectId}/milestones/${milestoneId}`, "PATCH", member, {
    status: "REACHED",
    dueDate: "2026-12-30T00:00:00.000Z",
  });
  assert(r.status === 200 && r.json.milestone?.status === "REACHED", "MEMBER peut modifier et marquer un jalon Atteint");

  // PATCH refusé pour VIEWER.
  r = await api(`/api/projects/${projectId}/milestones/${milestoneId}`, "PATCH", viewer, { status: "OPEN" });
  assert(r.status === 403, "PATCH jalon refusé pour VIEWER (403)");

  // Réouvrir le jalon.
  r = await api(`/api/projects/${projectId}/milestones/${milestoneId}`, "PATCH", admin, { status: "OPEN" });
  assert(r.status === 200 && r.json.milestone?.status === "OPEN", "jalon réouvert");

  // 3. Liaison tâche <-> jalon + tâches variées pour statistiques Aperçu (y compris isTemplate: true).
  const boardRes = await api(`/api/projects/${projectId}`, "GET", admin);
  const statuses = boardRes.json.statuses;
  const todoStatus = statuses.find((s) => s.category === "UNSTARTED" || s.category === "BACKLOG") ?? statuses[0];
  const startedStatus = statuses.find((s) => s.category === "STARTED") ?? statuses[0];
  const doneStatus = statuses.find((s) => s.category === "COMPLETED") ?? statuses[statuses.length - 1];

  // Tâche 1 : À faire + en retard + rattachée au jalon.
  r = await api(`/api/projects/${projectId}`, "POST", member, {
    title: "Tâche liée au jalon",
    statusId: todoStatus.id,
    dueDate: "2020-01-10T00:00:00.000Z",
    milestoneId,
  });
  assert(r.status === 200, "tâche 1 créée avec milestoneId");

  // Tâche 2 : En cours + estimation.
  r = await api(`/api/projects/${projectId}`, "POST", member, {
    title: "Tâche en cours",
    statusId: startedStatus.id,
  });
  assert(r.status === 200, "tâche 2 créée");

  // Tâche 3 : Terminée.
  r = await api(`/api/projects/${projectId}`, "POST", member, {
    title: "Tâche terminée",
    statusId: doneStatus.id,
  });
  assert(r.status === 200, "tâche 3 créée");

  // Tâche 4 : Modèle (isTemplate: true, en retard) — doit être STRICTEMENT exclue des stats et du CSV !
  r = await api(`/api/projects/${projectId}`, "POST", admin, {
    title: "Modèle de tâche à exclure",
    statusId: todoStatus.id,
    dueDate: "2020-01-01T00:00:00.000Z",
  });
  assert(r.status === 200, "tâche 4 créée");

  const tasksRes = await api(`/api/projects/${projectId}/tasks`, "GET", admin);
  const t1 = tasksRes.json.tasks.find((t) => t.title === "Tâche liée au jalon");
  const t2 = tasksRes.json.tasks.find((t) => t.title === "Tâche en cours");
  const t3 = tasksRes.json.tasks.find((t) => t.title === "Tâche terminée");
  const tTpl = tasksRes.json.tasks.find((t) => t.title === "Modèle de tâche à exclure");
  assert(t1 && t1.milestoneId === milestoneId, "tâche 1 bien rattachée au jalon");

  // Marquer tTpl comme isTemplate: true et rattacher t3 au jalon via PATCH /api/tasks/[taskId].
  assert((await api(`/api/tasks/${tTpl.id}`, "PATCH", admin, { isTemplate: true, milestoneId })).status === 200, "tTpl marquée modèle");
  assert((await api(`/api/tasks/${t3.id}`, "PATCH", member, { milestoneId })).status === 200, "t3 rattachée au jalon via PATCH");
  assert((await api(`/api/tasks/${t2.id}`, "PATCH", member, { estimateMin: 120 })).status === 200, "estimation 2h posée sur t2");

  // Saisir du temps (dont une formule malveillante dans le commentaire) sur t2 et sur la tâche modèle tTpl.
  assert(
    (await api(`/api/tasks/${t2.id}/time`, "POST", member, {
      duration: "1h30",
      date: "2026-12-15",
      comment: "=CMD|'/C calc'!A0",
    })).status === 200,
    "temps saisi sur t2 avec commentaire piège CSV",
  );
  assert(
    (await api(`/api/tasks/${tTpl.id}/time`, "POST", admin, {
      duration: "45min",
      date: "2026-12-15",
      comment: "Temps sur modèle à exclure",
    })).status === 200,
    "temps saisi sur tâche modèle",
  );

  // 4. Vérifier GET /api/projects/[id]/overview.
  const ov = await api(`/api/projects/${projectId}/overview`, "GET", viewer);
  assert(ov.status === 200, "VIEWER peut lire /overview");
  assert(ov.json.project.description.includes("Lot 5"), "description projet retournée dans /overview");
  assert(ov.json.stats.total === 3, `stats.total === 3 (isTemplate exclu, obtenu ${ov.json.stats.total})`);
  assert(ov.json.stats.todo === 1, `stats.todo === 1 (obtenu ${ov.json.stats.todo})`);
  assert(ov.json.stats.inProgress === 1, `stats.inProgress === 1 (obtenu ${ov.json.stats.inProgress})`);
  assert(ov.json.stats.completed === 1, `stats.completed === 1 (obtenu ${ov.json.stats.completed})`);
  assert(ov.json.stats.overdue === 1, `stats.overdue === 1 (modèle en retard exclu, obtenu ${ov.json.stats.overdue})`);
  const ovMs = ov.json.milestones.find((m) => m.id === milestoneId);
  assert(ovMs && ovMs.totalTasks === 2 && ovMs.completedTasks === 1 && ovMs.percent === 50, "progression jalon exacte (2 tâches réelles, 1 terminée = 50 %)");
  assert(ov.json.recentActivities.length > 0 && ov.json.recentActivities.length <= 15, "activité récente présente (<= 15 entrées)");
  assert(ov.json.team.managers.length >= 1, "chefs de projet listés dans /overview");
  assert(ov.json.timeSummary && ov.json.timeSummary.totalLoggedMin === 90 && ov.json.timeSummary.totalEstimateMin === 120, "synthèse du temps exacte (90min passé / 120min estimé, modèle exclu)");

  // 5. Export CSV temps + sécurité + RBAC.
  const csvOutsider = await fetch(`${BASE}/api/projects/${projectId}/time-report.csv`, { headers: { Cookie: outsider } });
  assert(csvOutsider.status === 403, "export CSV temps refusé au non-membre (403)");

  const csvRes = await fetch(`${BASE}/api/projects/${projectId}/time-report.csv`, { headers: { Cookie: viewer } });
  assert(csvRes.status === 200, "export CSV temps autorisé pour VIEWER (200)");
  assert(csvRes.headers.get("content-type")?.includes("text/csv") && csvRes.headers.get("content-type")?.includes("utf-8"), "Content-Type text/csv; charset=utf-8");
  assert(csvRes.headers.get("content-disposition")?.startsWith('attachment; filename="'), "Content-Disposition attachment");
  assert(csvRes.headers.get("cache-control") === "private, no-store", "Cache-Control private, no-store");

  const csvBuf = Buffer.from(await csvRes.arrayBuffer());
  assert(csvBuf[0] === 0xef && csvBuf[1] === 0xbb && csvBuf[2] === 0xbf, "CSV commence par le BOM UTF-8");
  const csvText = csvBuf.toString("utf8").slice(1);
  assert(csvText.includes(";"), "CSV utilise le séparateur point-virgule");
  assert(csvText.includes("'=CMD|'/C calc'!A0"), "formule =CMD neutralisée avec apostrophe");
  assert(!csvText.includes("Temps sur modèle à exclure"), "saisies sur tâches modèles exclues du CSV temps");

  // 6. Suppression jalon : MEMBER refusé (403), MANAGER autorisé (200) + SetNull sur les tâches !
  r = await api(`/api/projects/${projectId}/milestones/${milestoneId}`, "DELETE", member);
  assert(r.status === 403, "suppression jalon refusée pour MEMBER (403)");

  r = await api(`/api/projects/${projectId}/milestones/${milestoneId}`, "DELETE", admin);
  assert(r.status === 200, "suppression jalon autorisée pour MANAGER/ADMIN (200)");

  const t1After = await api(`/api/tasks/${t1.id}`, "GET", admin);
  assert(t1After.status === 200 && t1After.json.task?.milestoneId === null, "tâche conservée avec milestoneId=null après suppression du jalon (SetNull)");

  // 7. Copie de milestonesEnabled depuis un projet modèle.
  r = await api("/api/projects", "POST", admin, {
    name: `Copie Lot5 ${stamp}`,
    spaceId,
    visibility: "PRIVATE",
    templateId: projectId,
    includeTasks: false,
  });
  assert(r.status === 200 && r.json.id, "projet créé depuis modèle");
  clonedProjectId = r.json.id;
  const clonedBoard = await api(`/api/projects/${clonedProjectId}`, "GET", admin);
  assert(clonedBoard.json.project?.milestonesEnabled === true, "milestonesEnabled copié depuis le modèle projet");

  console.log("TOUS LES TESTS LOT 5 (JALONS, APERÇU, CSV) PASSENT");
} finally {
  if (clonedProjectId) sql(`DELETE FROM "Project" WHERE id='${clonedProjectId}';`);
  if (projectId) sql(`DELETE FROM "Project" WHERE id='${projectId}';`);
  if (spaceId) sql(`DELETE FROM "Space" WHERE id='${spaceId}';`);
  const userIds = [viewerId, memberId, outsiderId].filter(Boolean);
  if (userIds.length) {
    const inList = userIds.map((x) => `'${x}'`).join(",");
    sql(`DELETE FROM "Session" WHERE "userId" IN (${inList}); DELETE FROM "User" WHERE id IN (${inList});`);
  }
}
