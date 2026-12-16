const BASE = process.env.APP_URL || "http://localhost:3000";
const EMAIL = process.env.ADMIN_EMAIL || "admin@example.com";
const PASSWORD = process.env.ADMIN_PASSWORD || "ChangeMe123!";
const { execFileSync } = await import("node:child_process");

function assert(cond, msg) { if (!cond) throw new Error(msg); console.log("OK -", msg); }
function sql(s) {
  const r = execFileSync("docker", ["compose", "exec", "-T", "db", "psql", "-U", "app", "-d", "gestion", "-tAc", s], { encoding: "utf8" });
  return r.trim().split("\n")[0]?.trim() ?? "";
}
function fileExists(key) {
  const r = execFileSync("docker", ["compose", "exec", "-T", "app", "sh", "-c", `test -f /app/uploads/tasks/${key} && echo present || echo gone`], { encoding: "utf8" });
  return r.trim() === "present";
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
async function upload(path, cookie, bytes, name, mime) {
  const fd = new FormData();
  fd.set("file", new Blob([bytes], { type: mime }), name);
  const r = await fetch(`${BASE}${path}`, { method: "POST", headers: { Origin: BASE, Cookie: cookie }, body: fd });
  return { status: r.status, json: await r.json().catch(() => ({})) };
}

const stamp = Date.now();
const png = Buffer.from("89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000a49444154789c6360000002000100ffff030000060005578c8b0000000049454e44ae426082", "hex");
const pdf = Buffer.from("%PDF-1.4\n1 0 obj\n<<>>\nendobj\n", "binary");

const admin = await login(EMAIL, PASSWORD);
assert(!!admin, "administrateur connecté");

// Espace, projet privé, statuts.
let r = await api("/api/spaces", "POST", admin, { name: `Espace J3 ${stamp}` });
assert(r.status === 200, "espace créé");
const spaceId = r.json.id;
const projectId = `j3-${stamp}`;
assert(sql(`INSERT INTO "Project"(id,"spaceId",name,visibility,"autoArchiveDays","taskSeq")
  VALUES ('${projectId}','${spaceId}','Projet J3 ${stamp}','PRIVATE',null,0) RETURNING id;`) === projectId, "projet privé créé");
const statusIds = {};
for (const [key, name, category] of [["todo", "À faire", "UNSTARTED"], ["doing", "En cours", "STARTED"], ["done", "Terminé", "COMPLETED"], ["temp", "Temporaire", "STARTED"]]) {
  r = await api(`/api/projects/${projectId}/statuses`, "POST", admin, { name, color: "#64748b", category });
  assert(r.status === 200, `statut ${name} créé`);
  statusIds[key] = r.json.id;
}
const { todo, doing, done, temp } = statusIds;

// Comptes membre / lecteur / extérieur.
const memberEmail = `membre.j3.${stamp}@test.local`;
const viewerEmail = `lecteur.j3.${stamp}@test.local`;
const outsiderEmail = `exterieur.j3.${stamp}@test.local`;
for (const [email, name] of [[memberEmail, "Membre J3"], [viewerEmail, "Lecteur J3"], [outsiderEmail, "Extérieur J3"]]) {
  r = await api("/api/admin/users", "POST", admin, { name, email, password: "MotDePasseJ3!2026", role: "USER" });
  assert(r.status === 200, `compte ${name} créé`);
}
r = await api(`/api/projects/${projectId}/members`, "POST", admin, { email: memberEmail, role: "MEMBER" });
assert(r.status === 200, "membre ajouté au projet");
r = await api(`/api/projects/${projectId}/members`, "POST", admin, { email: viewerEmail, role: "VIEWER" });
assert(r.status === 200, "lecteur ajouté au projet");
const member = await login(memberEmail, "MotDePasseJ3!2026");
const viewer = await login(viewerEmail, "MotDePasseJ3!2026");
const outsider = await login(outsiderEmail, "MotDePasseJ3!2026");
assert(!!member && !!viewer && !!outsider, "les trois comptes se connectent");

// 1. Détails de colonne : description et limite WIP exposées au Kanban.
r = await api(`/api/projects/${projectId}/statuses/${doing}`, "PATCH", admin, { description: "Travail en cours", wipLimit: 2 });
assert(r.status === 200, "détails de colonne enregistrés");
r = await api(`/api/projects/${projectId}`, "GET", admin);
const inProgress = r.json.statuses.find((s) => s.id === doing);
assert(inProgress?.description === "Travail en cours" && inProgress?.wipLimit === 2, "description et limite WIP lues par le Kanban");
assert(r.json.project && r.json.project.epicsEnabled === false, "module Epics exposé au client");
assert(r.status === 200, "board accessible au chef");

// 2. Archivage de masse d'une colonne (MEMBER autorisé, VIEWER refusé).
for (const title of ["Archive A", "Archive B"]) {
  r = await api(`/api/projects/${projectId}`, "POST", member, { statusId: temp, title });
  assert(r.status === 200, `tâche ${title} créée`);
}
r = await api(`/api/projects/${projectId}/statuses/${temp}/archive`, "POST", viewer);
assert(r.status === 403, "archivage de colonne refusé au lecteur");
r = await api(`/api/projects/${projectId}/statuses/${temp}/archive`, "POST", member);
assert(r.status === 200 && r.json.count === 2, "archivage de masse de la colonne accepté au membre");
assert(sql(`SELECT count(*) FROM "Task" WHERE "statusId"='${temp}' AND "archivedAt" IS NOT NULL;`) === "2", "deux tâches archivées en base");
r = await api(`/api/projects/${projectId}`, "GET", member);
assert(!r.json.tasks.some((t) => t.statusId === temp), "colonne archivée masquée du Kanban");

// 3. Filtres sauvegardables.
r = await api(`/api/projects/${projectId}/saved-filters`, "POST", member, { name: "Priorité haute", query: { priority: "HIGH" } });
assert(r.status === 200 && r.json.filter?.name === "Priorité haute", "filtre sauvegardé côté membre");
const filterId = r.json.filter.id;
r = await api(`/api/projects/${projectId}/saved-filters`, "GET", member);
assert(r.json.filters.some((f) => f.id === filterId), "filtre relu");
r = await api(`/api/projects/${projectId}/saved-filters`, "POST", viewer, { name: "Refusé", query: {} });
assert(r.status === 403, "lecteur interdit de sauvegarder un filtre");
r = await api(`/api/projects/${projectId}/saved-filters/${filterId}`, "DELETE", member);
assert(r.status === 200, "filtre supprimé");
r = await api(`/api/projects/${projectId}/saved-filters`, "GET", member);
assert(!r.json.filters.some((f) => f.id === filterId), "filtre absent après suppression");

// 4. Gantt : validation startDate <= dueDate sur modification partielle.
r = await api(`/api/projects/${projectId}`, "POST", member, { statusId: doing, title: "Tâche Gantt", startDate: "2026-01-10T00:00:00.000Z", dueDate: "2026-01-15T00:00:00.000Z" });
assert(r.status === 200, "tâche planifiée créée");
const ganttId = sql(`SELECT id FROM "Task" WHERE "projectId"='${projectId}' AND title='Tâche Gantt';`);
r = await api(`/api/tasks/${ganttId}`, "PATCH", member, { dueDate: "2026-01-01T00:00:00.000Z" });
assert(r.status === 400, "échéance antérieure au début refusée (borne unique)");
r = await api(`/api/tasks/${ganttId}`, "PATCH", member, { startDate: "2026-01-20T00:00:00.000Z" });
assert(r.status === 400, "début postérieur à l'échéance refusé (borne unique)");
r = await api(`/api/tasks/${ganttId}`, "PATCH", member, { dueDate: "2026-01-20T00:00:00.000Z" });
assert(r.status === 200, "redimensionnement valide accepté");
assert(sql(`SELECT to_char("dueDate",'YYYY-MM-DD') FROM "Task" WHERE id='${ganttId}';`) === "2026-01-20", "échéance persistée après redimensionnement");
assert(sql(`SELECT count(*) FROM "Activity" WHERE "taskId"='${ganttId}' AND field IN ('date de début','échéance');`) !== "0", "déplacement Gantt tracé dans l'historique");

// 5. Changement de statut hors board : stack en tête et completedAt.
r = await api(`/api/projects/${projectId}`, "POST", member, { statusId: doing, title: "Déjà en cours" });
assert(r.status === 200, "tâche de référence créée");
r = await api(`/api/tasks/${ganttId}`, "PATCH", member, { statusId: done });
assert(r.status === 200, "complétion hors board acceptée");
assert(sql(`SELECT "completedAt" IS NOT NULL FROM "Task" WHERE id='${ganttId}';`) === "t", "completedAt renseigné hors board");
r = await api(`/api/projects/${projectId}`, "GET", member);
const doneColumn = r.json.tasks.filter((t) => t.statusId === done).sort((a, b) => a.rank.localeCompare(b.rank));
assert(doneColumn[0]?.id === ganttId, "tâche complétée placée en tête de colonne (stack)");
r = await api(`/api/tasks/${ganttId}`, "PATCH", member, { statusId: doing });
assert(r.status === 200 && sql(`SELECT "completedAt" FROM "Task" WHERE id='${ganttId}';`) === "", "retour en cours : completedAt effacé");
r = await api(`/api/projects/${projectId}`, "GET", member);
const doingColumn = r.json.tasks.filter((t) => t.statusId === doing).sort((a, b) => a.rank.localeCompare(b.rank));
assert(doingColumn[0]?.id === ganttId, "retour dans une colonne active en tête (stack)");

// 6. Vue Liste : jeu de données riche + archives.
r = await api(`/api/projects/${projectId}/tasks`, "GET", member);
assert(r.status === 200 && Array.isArray(r.json.tasks), "liste des tâches accessible");
const rich = r.json.tasks.find((t) => t.id === ganttId);
assert(rich?.status?.name === "En cours" && Array.isArray(rich?.assignees) && Array.isArray(rich?.tags), "champs riches présents pour la liste");
r = await api(`/api/projects/${projectId}/tasks?archived=1`, "GET", member);
assert(r.json.tasks.some((t) => t.archivedAt), "vue archives de la liste disponible");

// 7. Suppression de masse par statut : RBAC + nombre exact + nettoyage disque.
for (const title of ["Suppr A", "Suppr B"]) {
  r = await api(`/api/projects/${projectId}`, "POST", member, { statusId: temp, title });
  assert(r.status === 200, `tâche ${title} recréée`);
}
const deleteIds = sql(`SELECT string_agg(id, ',') FROM "Task" WHERE "statusId"='${temp}';`).split(",");
// Le compteur des réglages inclut les tâches archivées : la confirmation doit correspondre.
const expectedCount = Number(sql(`SELECT count(*) FROM "Task" WHERE "statusId"='${temp}';`));
assert(expectedCount === 4, "compteur du statut incluant les tâches archivées");
r = await upload(`/api/tasks/${deleteIds[0]}/attachments`, member, png, "piece.png", "image/png");
assert(r.status === 200, "pièce jointe déposée sur la future tâche supprimée");
const storageKey = sql(`SELECT "storageKey" FROM "Attachment" WHERE "taskId"='${deleteIds[0]}';`);
assert(fileExists(storageKey), "fichier présent sur le volume avant suppression");
r = await api(`/api/projects/${projectId}/statuses/${temp}/tasks`, "DELETE", viewer, { expectedCount });
assert(r.status === 403, "suppression de masse refusée au lecteur");
r = await api(`/api/projects/${projectId}/statuses/${temp}/tasks`, "DELETE", member, { expectedCount });
assert(r.status === 403, "suppression de masse refusée au membre simple");
r = await api(`/api/projects/${projectId}/statuses/${temp}/tasks`, "DELETE", admin, { expectedCount: 99 });
assert(r.status === 409, "nombre de tâches incohérent refusé");
r = await api(`/api/projects/${projectId}/statuses/${temp}/tasks`, "DELETE", admin, { expectedCount });
assert(r.status === 200 && r.json.count === expectedCount, "suppression de masse acceptée au chef");
assert(sql(`SELECT count(*) FROM "Task" WHERE "statusId"='${temp}';`) === "0", "tâches supprimées en base");
assert(sql(`SELECT count(*) FROM "Attachment" WHERE "taskId" IN ('${deleteIds.join("','")}');`) === "0", "pièces jointes supprimées en base");
assert(!fileExists(storageKey), "fichier supprimé du volume uploads");
r = await api(`/api/projects/${projectId}/statuses/${temp}`, "DELETE", admin, { targetStatusId: null });
assert(r.status === 200, "statut vidé supprimé sans réaffectation");

// 8. Pièce jointe : en-têtes de cache et suppression unitaire.
r = await api(`/api/projects/${projectId}`, "POST", member, { statusId: todo, title: "Avec fichier" });
const fileTaskId = sql(`SELECT id FROM "Task" WHERE "projectId"='${projectId}' AND title='Avec fichier';`);
r = await upload(`/api/tasks/${fileTaskId}/attachments`, member, pdf, "compte-rendu.pdf", "application/pdf");
assert(r.status === 200, "PDF déposé");
const pdfId = r.json.id;
const pdfKey = sql(`SELECT "storageKey" FROM "Attachment" WHERE id='${pdfId}';`);
let raw = await fetch(`${BASE}/api/attachments/${pdfId}`, { headers: { Cookie: member } });
assert(raw.headers.get("cache-control") === "private, no-store", "Cache-Control private, no-store sur la pièce jointe");
assert(raw.headers.get("content-disposition")?.startsWith("attachment;"), "Content-Disposition attachment pour un non-image");
r = await api(`/api/attachments/${pdfId}`, "DELETE", viewer);
assert(r.status === 403, "suppression de pièce jointe refusée au lecteur");
r = await api(`/api/attachments/${pdfId}`, "DELETE", member);
assert(r.status === 200, "suppression de pièce jointe acceptée au membre");
assert(!fileExists(pdfKey), "fichier de la pièce jointe supprimé");

// 9. Mon Espace : uniquement les projets accessibles, hors archives, avec droits calculés.
const ownedId = sql(`SELECT id FROM "Task" WHERE "projectId"='${projectId}' AND title='Tâche Gantt';`);
r = await api(`/api/projects/${projectId}`, "POST", admin, { statusId: doing, title: "Assignée au membre" });
const assignedId = sql(`SELECT id FROM "Task" WHERE "projectId"='${projectId}' AND title='Assignée au membre';`);
r = await api(`/api/tasks/${assignedId}/assignees`, "PUT", admin, { userIds: [sql(`SELECT id FROM "User" WHERE email='${memberEmail}';`)] });
assert(r.status === 200, "tâche assignée au membre");
r = await api("/api/me/tasks", "GET", member);
assert(r.status === 200 && r.json.ownerId, "Mon Espace renvoie l'identité");
assert(r.json.tasks.some((t) => t.id === assignedId), "tâche assignée visible dans Mon Espace");
assert(r.json.tasks.some((t) => t.id === ownedId), "tâche possédée visible dans Mon Espace");
assert(r.json.canWrite?.[projectId] === true, "droit d'écriture exposé au membre");
assert(r.json.tasks.every((t) => t.projectId === projectId && t.archivedAt === null), "aucune tâche hors périmètre ou archivée");
r = await api("/api/me/tasks", "GET", viewer);
assert(r.status === 200 && r.json.canWrite?.[projectId] === false, "lecteur sans droit d'écriture dans Mon Espace");
r = await api("/api/me/tasks", "GET", outsider);
assert(r.status === 200 && r.json.tasks.length === 0, "extérieur sans tâche visible dans Mon Espace");
r = await api(`/api/tasks/${assignedId}/archive`, "PATCH", admin, { archived: true });
r = await api("/api/me/tasks", "GET", member);
assert(!r.json.tasks.some((t) => t.id === assignedId), "tâche archivée exclue de Mon Espace");
r = await api(`/api/tasks/${assignedId}/archive`, "PATCH", admin, { archived: false });
assert(r.status === 200, "tâche restaurée pour la recherche");

// 10. Recherche globale : respect strict du RBAC.
r = await api(`/api/search?q=${encodeURIComponent("Assignée au membre")}`, "GET", member);
assert(r.status === 200 && r.json.tasks.some((t) => t.id === assignedId), "recherche trouve la tâche accessible");
assert(r.json.tasks.every((t) => t.projectId === projectId), "recherche limitée aux projets accessibles");
r = await api(`/api/search?q=${encodeURIComponent(`Projet J3 ${stamp}`)}`, "GET", member);
assert(r.json.projects.some((p) => p.id === projectId), "recherche trouve le projet accessible");
r = await api(`/api/search?q=${encodeURIComponent("Assignée au membre")}`, "GET", viewer);
assert(r.status === 200 && r.json.tasks.some((t) => t.id === assignedId), "lecteur autorisé trouve la tâche (lecture)");
r = await api(`/api/search?q=${encodeURIComponent("Assignée au membre")}`, "GET", outsider);
assert(r.status === 200 && r.json.tasks.length === 0 && r.json.projects.length === 0, "extérieur sans résultat de recherche (RBAC)");
r = await api(`/api/search?q=a`, "GET", member);
assert(r.json.tasks.length === 0 && r.json.projects.length === 0, "recherche trop courte ignorée");
r = await api(`/api/search?q=${encodeURIComponent("Assignée au membre")}`, "GET", null);
assert(r.status === 401, "recherche anonyme refusée");

// 11. Shell : l'espace et le projet apparaissent pour le membre, pas pour l'extérieur.
let page = await (await fetch(`${BASE}/`, { headers: { Cookie: member }, redirect: "manual" })).text();
assert(page.includes(`Projet J3 ${stamp}`), "le shell du membre liste le projet accessible");
page = await (await fetch(`${BASE}/`, { headers: { Cookie: outsider }, redirect: "manual" })).text();
assert(!page.includes(`Projet J3 ${stamp}`), "le shell de l'extérieur ne liste pas le projet privé");

// Nettoyage.
sql(`DELETE FROM "Project" WHERE id='${projectId}';`);
sql(`DELETE FROM "Space" WHERE id='${spaceId}';`);
sql(`DELETE FROM "User" WHERE email IN ('${memberEmail}','${viewerEmail}','${outsiderEmail}');`);
console.log("OK - données Jalon 3 nettoyées");
