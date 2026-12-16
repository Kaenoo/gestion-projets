const BASE = process.env.APP_URL || "http://localhost:3000";
const EMAIL = process.env.ADMIN_EMAIL || "admin@example.com";
const PASSWORD = process.env.ADMIN_PASSWORD || "ChangeMe123!";
const { execFileSync } = await import("node:child_process");

function assert(cond, msg) { if (!cond) throw new Error(msg); console.log("OK -", msg); }
function arrayMove(list, from, to) {
  const next = [...list];
  const [item] = next.splice(from, 1);
  next.splice(to, 0, item);
  return next;
}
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
  return { status: r.status, json: await r.json().catch(() => ({})) };
}

const stamp = Date.now();
const admin = await login(EMAIL, PASSWORD);
assert(!!admin, "administrateur connecté");
let r = await api("/api/spaces", "POST", admin, { name: `Espace P26 ${stamp}` });
assert(r.status === 200, "espace créé");
const spaceId = r.json.id;
const projectId = `p26-${stamp}`;
assert(sql(`INSERT INTO "Project"(id,"spaceId",name,visibility,"autoArchiveDays","taskSeq")
  VALUES ('${projectId}','${spaceId}','Projet P26 ${stamp}','PRIVATE',30,0) RETURNING id;`) === projectId, "projet créé avec auto-archivage 30 j");
const ids = [];
for (const [name, category] of [["À faire", "UNSTARTED"], ["En cours", "STARTED"], ["Terminé", "COMPLETED"], ["Annulé", "CANCELED"]]) {
  r = await api(`/api/projects/${projectId}/statuses`, "POST", admin, { name, color: "#64748b", category });
  assert(r.status === 200, `statut ${name} créé`);
  ids.push(r.json.id);
}
const [todo, doing, done, canceled] = ids;

// Ordre des statuts : déplacer « Annulé » avant « À faire » via l'API de réordonnancement.
r = await api(`/api/projects/${projectId}/statuses/${canceled}`, "PATCH", admin, { beforeId: null, afterId: todo });
assert(r.status === 200, "réordonnancement des statuts accepté");
const order = sql(`SELECT string_agg(id, ',') FROM (SELECT id FROM "Status" WHERE "projectId"='${projectId}' ORDER BY position) s;`);
assert(order.startsWith(canceled), "nouvel ordre des statuts persisté");

// Trois tâches : les deux premières en Attente, la troisième déplacée en Terminé (stack).
for (const title of ["A", "B"]) {
  r = await api(`/api/projects/${projectId}`, "POST", admin, { statusId: todo, title });
  assert(r.status === 200, `tâche ${title} créée`);
}
r = await api(`/api/projects/${projectId}`, "GET", admin);
assert(r.json.tasks[0]?.title === "B", "nouvelle tâche créée en tête (stack)");
const firstId = r.json.tasks[0].id;
const firstRank = r.json.tasks[0].rank;
r = await api(`/api/projects/${projectId}`, "PATCH", admin, { taskId: firstId, statusId: done, beforeId: null, afterId: null });
assert(r.status === 200, "déplacement vers une colonne terminale accepté");
r = await api(`/api/projects/${projectId}`, "GET", admin);
const moved = r.json.tasks.find((t) => t.id === firstId);
assert(moved?.statusId === done, "tâche déplacée dans la colonne cible");
const doneColumn = r.json.tasks.filter((t) => t.statusId === done);
assert(doneColumn[0]?.id === firstId, "tâche déplacée placée en tête de la colonne cible");
assert(!!sql(`SELECT "completedAt" FROM "Task" WHERE id='${firstId}';`), "completedAt renseigné à la complétion");
r = await api(`/api/tasks/${firstId}`, "PATCH", admin, { statusId: doing });
assert(r.status === 200, "retour vers une colonne active accepté");
assert(sql(`SELECT "completedAt" FROM "Task" WHERE id='${firstId}';`) === "", "completedAt effacé au retour en colonne active");
r = await api(`/api/tasks/${firstId}`, "PATCH", admin, { statusId: done });
assert(r.status === 200, "tâche terminée à nouveau");

// Réordonnancement manuel interdit en colonne terminale, autorisé en colonne active.
r = await api(`/api/projects/${projectId}`, "GET", admin);
const otherId = r.json.tasks.find((t) => t.statusId === todo)?.id;
r = await api(`/api/projects/${projectId}`, "PATCH", admin, { taskId: firstId, statusId: done, beforeId: null, afterId: otherId });
assert(r.status === 400, "réordonnancement manuel refusé en colonne terminale");
r = await api(`/api/projects/${projectId}`, "POST", admin, { statusId: doing, title: "C" });
assert(r.status === 200, "troisième tâche créée dans la colonne active");
r = await api(`/api/projects/${projectId}`, "GET", admin);
const doingFirst = r.json.tasks.find((t) => t.statusId === doing && t.id !== otherId)?.id;
r = await api(`/api/projects/${projectId}`, "PATCH", admin, { taskId: otherId, statusId: doing, beforeId: null, afterId: doingFirst });
assert(r.status === 200, "réordonnancement manuel accepté en colonne active");

// Ordre optimiste du client == ordre renvoyé par le serveur après chaque PATCH.
r = await api(`/api/projects/${projectId}/statuses`, "POST", admin, { name: "Révision", color: "#64748b", category: "STARTED" });
assert(r.status === 200, "statut Révision créé pour le réordonnancement");
const review = r.json.id;
for (const title of ["R1", "R2", "R3", "R4"]) {
  r = await api(`/api/projects/${projectId}`, "POST", admin, { statusId: review, title });
  assert(r.status === 200, `tâche ${title} créée en révision`);
}
const listFor = async (statusId) => {
  const response = await api(`/api/projects/${projectId}`, "GET", admin);
  return response.json.tasks.filter((t) => t.statusId === statusId).map((t) => t.id);
};
const titlesOf = async (statusId) => {
  const response = await api(`/api/projects/${projectId}`, "GET", admin);
  return response.json.tasks.filter((t) => t.statusId === statusId).map((t) => t.title);
};
assert((await titlesOf(review)).join(",") === "R4,R3,R2,R1", "quatre tâches empilées en tête");
const reviewIds = await listFor(review);

async function applyReorder(from, to, label) {
  const expected = arrayMove(reviewIds, from, to);
  const beforeId = expected[to - 1] ?? null;
  const afterId = expected[to + 1] ?? null;
  const response = await api(`/api/projects/${projectId}`, "PATCH", admin, {
    taskId: reviewIds[from], statusId: review, beforeId, afterId,
  });
  assert(response.status === 200, `déplacement ${label} accepté`);
  const actual = await listFor(review);
  assert(actual.join(",") === expected.join(","), `ordre serveur identique à l'ordre optimiste (${label})`);
  reviewIds.length = 0;
  reviewIds.push(...actual);
}
await applyReorder(0, 2, "vers le bas au milieu");
await applyReorder(2, 0, "vers le haut en tête");
await applyReorder(0, 3, "vers le bas en fin de colonne");
r = await api(`/api/projects/${projectId}`, "PATCH", admin, { taskId: reviewIds[3], statusId: todo, beforeId: null, afterId: null });
assert(r.status === 200, "déplacement stack vers une autre colonne accepté");
assert((await listFor(todo))[0] === reviewIds[3], "tâche déposée en tête de la nouvelle colonne");

// Auto-archivage paresseux : une tâche terminée vieille de 40 jours est archivée à la lecture.
sql(`UPDATE "Task" SET "completedAt" = NOW() - INTERVAL '40 days' WHERE id='${firstId}';`);
r = await api(`/api/projects/${projectId}`, "GET", admin);
assert(!r.json.tasks.some((t) => t.id === firstId), "tâche auto-archivée masquée du Kanban");
assert(!!sql(`SELECT "archivedAt" FROM "Task" WHERE id='${firstId}';`), "archivedAt renseigné par l'auto-archivage");
r = await api(`/api/projects/${projectId}/archive`, "GET", admin);
assert(r.json.tasks.some((t) => t.id === firstId), "tâche archivée visible dans le tiroir Archives");
sql(`UPDATE "Task" SET "completedAt" = NOW() WHERE id='${firstId}';`);
r = await api(`/api/projects/${projectId}/archive`, "PATCH", admin, { taskId: firstId });
assert(r.status === 200, "restauration en un clic acceptée");
r = await api(`/api/projects/${projectId}`, "GET", admin);
assert(r.json.tasks.some((t) => t.id === firstId), "tâche restaurée visible dans le Kanban");

// Archivage manuel depuis le panneau et action groupée.
r = await api(`/api/tasks/${firstId}/archive`, "PATCH", admin, { archived: true });
assert(r.status === 200, "archivage manuel depuis le panneau accepté");
r = await api(`/api/projects/${projectId}/tasks/archive-all`, "POST", admin);
assert(r.status === 200, "action « Archiver les terminées » acceptée");
r = await api(`/api/projects/${projectId}/archive`, "GET", admin);
assert(r.json.tasks.length >= 1, "archives consultables après action groupée");

// Le réglage d'auto-archivage n'accepte que les valeurs prévues.
r = await api(`/api/projects/${projectId}/settings`, "PATCH", admin, { autoArchiveDays: 3 });
assert(r.status === 400, "valeur d'auto-archivage non prévue refusée");
r = await api(`/api/projects/${projectId}/settings`, "PATCH", admin, { autoArchiveDays: null });
assert(r.status === 200, "désactivation de l'auto-archivage acceptée");

// Nettoyage.
sql(`DELETE FROM "Project" WHERE id='${projectId}';`);
sql(`DELETE FROM "Space" WHERE id='${spaceId}';`);
console.log("OK - données de test nettoyées");
