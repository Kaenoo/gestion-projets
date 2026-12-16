const BASE = process.env.APP_URL || "http://localhost:3000";
const EMAIL = process.env.ADMIN_EMAIL || "admin@example.com";
const PASSWORD = process.env.ADMIN_PASSWORD || "ChangeMe123!";
const { execFileSync } = await import("node:child_process");

function assert(cond, msg) { if (!cond) throw new Error(msg); console.log("OK -", msg); }
function sql(s) {
  const r = execFileSync("docker", ["compose", "exec", "-T", "db", "psql", "-U", "app", "-d", "gestion", "-tAc", s], { encoding: "utf8" });
  return r.trim().split("\n")[0]?.trim() ?? "";
}
function appExec(args) {
  return execFileSync("docker", ["compose", "exec", "-T", "app", ...args], { encoding: "utf8" }).trim();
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
async function upload(path, cookie, bytes, name, mime) {
  const fd = new FormData();
  fd.set("file", new Blob([bytes], { type: mime }), name);
  const r = await fetch(`${BASE}${path}`, { method: "POST", headers: { Origin: BASE, Cookie: cookie }, body: fd });
  return { status: r.status, json: await r.json().catch(() => ({})) };
}

const stamp = Date.now();
const admin = await login(EMAIL, PASSWORD);
assert(!!admin, "administrateur connecté");

// Espace, projet avec modules Epics/Dépendances, statuts.
let r = await api("/api/spaces", "POST", admin, { name: `Espace J2 ${stamp}` });
assert(r.status === 200, "espace créé");
const spaceId = r.json.id;
const projectId = `j2-${stamp}`;
assert(sql(`INSERT INTO "Project"(id,"spaceId",name,visibility,"epicsEnabled","depsEnabled","taskSeq")
  VALUES ('${projectId}','${spaceId}','Projet J2 ${stamp}','PRIVATE',true,true,0) RETURNING id;`) === projectId, "projet créé avec modules actifs");

const statusIds = [];
for (const [name, category] of [["À faire", "UNSTARTED"], ["En cours", "STARTED"], ["Terminé", "COMPLETED"]]) {
  r = await api(`/api/projects/${projectId}/statuses`, "POST", admin, { name, color: "#64748b", category });
  assert(r.status === 200, `statut ${name} créé`);
  statusIds.push(r.json.id);
}
const [todo, doing] = statusIds;

// Collaborateurs : A et B membres, C outsider.
const users = [];
for (const suffix of ["a", "b", "c"]) {
  const email = `j2${suffix}${stamp}@test.local`;
  r = await api("/api/admin/users", "POST", admin, { name: `Utilisateur ${suffix.toUpperCase()}`, email, password: "Motdepasse1!" });
  assert(r.status === 200, `utilisateur ${suffix} créé`);
  users.push({ email, id: r.json.id });
}
for (const [index, u] of users.slice(0, 2).entries()) {
  r = await api(`/api/projects/${projectId}/members`, "POST", admin, { email: u.email, role: index === 0 ? "MEMBER" : "VIEWER" });
  assert(r.status === 200, `membre ${u.email} ajouté`);
}
const memberCookie = await login(users[0].email, "Motdepasse1!");
const viewerCookie = await login(users[1].email, "Motdepasse1!");
assert(!!memberCookie && !!viewerCookie, "membres connectés");

// 1. Création enrichie et lecture du détail.
r = await api(`/api/projects/${projectId}`, "POST", admin, {
  statusId: todo, title: "Tâche mère", priority: "HIGH", startDate: "2026-01-01T00:00:00.000Z",
  dueDate: "2026-01-31T00:00:00.000Z", ownerId: users[0].id,
});
assert(r.status === 200, "tâche créée avec priorité, owner et dates");
const taskId = sql(`SELECT id FROM "Task" WHERE "projectId"='${projectId}' AND number=1;`);
assert(!!taskId, "identifiant de tâche récupéré");
r = await api(`/api/tasks/${taskId}`, "GET", memberCookie);
assert(r.status === 200 && r.json.task.priority === "HIGH" && r.json.task.owner.id === users[0].id, "détail de tâche lisible par membre");

// 2. Description Markdown (titres, tableau, bloc de code, checklist) + historique.
const markdown = "## Contexte\n\n- [ ] première\n- [x] seconde\n\n| A | B |\n| - | - |\n| 1 | 2 |\n\n```js\nconst x = 1;\n```\n";
r = await api(`/api/tasks/${taskId}`, "PATCH", memberCookie, { description: markdown, title: "Tâche mère modifiée" });
assert(r.status === 200, "description Markdown et titre enregistrés");
r = await api(`/api/tasks/${taskId}`, "GET", memberCookie);
assert(r.json.task.description.includes("| A | B |") && r.json.task.description.includes("const x = 1;"), "contenu Markdown conservé");
assert(r.json.task.activities.some((a) => a.field === "description" && a.actor.name === `Utilisateur A`), "historique immuable de la description");
assert(r.json.task.activities.some((a) => a.field === "titre" && a.oldValue === "Tâche mère"), "historique du champ titre");
r = await api(`/api/tasks/${taskId}`, "PATCH", memberCookie, { description: `${markdown}\nRévision rapide` });
assert(r.status === 200, "révision rapide de description enregistrée");
r = await api(`/api/tasks/${taskId}`, "GET", memberCookie);
const descEntries = r.json.task.activities.filter((a) => a.field === "description");
assert(descEntries.length === 1, "révisions successives fusionnées en une seule entrée");
assert(String(descEntries[0].newValue).includes("Révision rapide"), "l'entrée fusionnée contient la dernière valeur");
r = await api(`/api/tasks/${taskId}`, "PATCH", memberCookie, { description: `${markdown}\nRévision rapide\n\n\n` });
assert(r.status === 200, "sauvegarde sans changement de fond acceptée");
r = await api(`/api/tasks/${taskId}`, "GET", memberCookie);
assert(r.json.task.activities.filter((a) => a.field === "description").length === 1, "aucune entrée pour une différence de mise en forme uniquement");

// 3. Dates invalides et module Epics conditionnel.
r = await api(`/api/tasks/${taskId}`, "PATCH", memberCookie, { startDate: "2026-02-01T00:00:00.000Z", dueDate: "2026-01-01T00:00:00.000Z" });
assert(r.status === 400, "échéance antérieure au début refusée");
r = await api(`/api/projects/${projectId}/epics`, "POST", admin, { title: "Epic livraison" });
assert(r.status === 200, "epic créé");
const epicId = r.json.epic.id;
r = await api(`/api/tasks/${taskId}`, "PATCH", memberCookie, { epicId });
assert(r.status === 200, "epic associé à la tâche");
r = await api(`/api/projects/${projectId}/settings`, "PATCH", admin, { epicsEnabled: false });
assert(r.status === 200, "module Epics désactivé");
r = await api(`/api/tasks/${taskId}`, "PATCH", memberCookie, { epicId: null });
assert(r.status === 400, "écriture d'epic refusée quand le module est désactivé");
r = await api(`/api/projects/${projectId}/epics`, "POST", admin, { title: "Epic interdit" });
assert(r.status === 400, "création d'epic refusée quand le module est désactivé");
r = await api(`/api/projects/${projectId}/settings`, "PATCH", admin, { epicsEnabled: true });
assert(r.status === 200, "module Epics réactivé");

// 4. Assignés 0..N + contrôle de collaboration.
r = await api(`/api/tasks/${taskId}/assignees`, "PUT", memberCookie, { userIds: [users[0].id, users[1].id] });
assert(r.status === 200, "deux assignés enregistrés");
r = await api(`/api/tasks/${taskId}`, "GET", memberCookie);
assert(r.json.task.assignees.length === 2, "les deux assignés sont listés");
r = await api(`/api/tasks/${taskId}/assignees`, "PUT", memberCookie, { userIds: [users[2].id] });
assert(r.status === 400, "assignation d'un non-collaborateur refusée");
r = await api(`/api/tasks/${taskId}/assignees`, "PUT", memberCookie, { userIds: [] });
assert(r.status === 200, "zéro assigné autorisé");

// 5. Étiquettes colorées propres au projet.
r = await api(`/api/projects/${projectId}/tags`, "POST", admin, { name: "Urgent", color: "#ef4444" });
assert(r.status === 200, "étiquette créée");
const tagId = r.json.tag.id;
r = await api(`/api/projects/${projectId}/tags`, "POST", memberCookie, { name: "Interdite", color: "#00ff00" });
assert(r.status === 403, "membre ne peut pas configurer les étiquettes du projet");
r = await api(`/api/tasks/${taskId}/tags`, "PUT", memberCookie, { tagIds: [tagId] });
assert(r.status === 200, "étiquette associée à la tâche");
r = await api(`/api/tasks/${taskId}/tags`, "PUT", memberCookie, { tagIds: ["autre-projet"] });
assert(r.status === 400, "étiquette d'un autre projet refusée");

// 6. Checklist et progression.
r = await api(`/api/tasks/${taskId}/checklist`, "POST", memberCookie, { label: "Vérifier le contrat" });
assert(r.status === 200, "élément de checklist ajouté");
const itemId = r.json.id;
r = await api(`/api/tasks/${taskId}/checklist/${itemId}`, "PATCH", memberCookie, { done: true });
assert(r.status === 200, "élément de checklist coché");
r = await api(`/api/tasks/${taskId}`, "GET", memberCookie);
assert(r.json.task.checklist.some((i) => i.id === itemId && i.done), "progression de checklist lisible");

// 7. Sous-tâches et anti-cycle parent.
r = await api(`/api/tasks/${taskId}/subtasks`, "POST", memberCookie, { title: "Sous-tâche A" });
assert(r.status === 200, "sous-tâche créée");
const childId = r.json.id;
r = await api(`/api/tasks/${taskId}`, "PATCH", memberCookie, { parentId: childId });
assert(r.status === 400, "cycle parent/enfant refusé par le serveur");
r = await api(`/api/tasks/${childId}`, "GET", memberCookie);
assert(r.json.task.parentId === taskId, "relation parent/enfant correcte");

// 8. Dépendances Bloque / Bloqué par et anti-cycle.
r = await api(`/api/projects/${projectId}`, "POST", admin, { statusId: doing, title: "Tâche bloquée" });
assert(r.status === 200, "deuxième tâche créée");
const otherId = sql(`SELECT id FROM "Task" WHERE "projectId"='${projectId}' AND number=2;`);
r = await api(`/api/tasks/${taskId}/dependencies`, "POST", memberCookie, { blockerId: taskId, blockedId: otherId });
assert(r.status === 200, "dépendance créée");
r = await api(`/api/tasks/${taskId}/dependencies`, "POST", memberCookie, { blockerId: otherId, blockedId: taskId });
assert(r.status === 409, "dépendance cyclique refusée (409)");
r = await api(`/api/tasks/${taskId}`, "GET", memberCookie);
assert(r.json.task.blocking.some((e) => e.blocked.id === otherId), "relation Bloque lisible");

// 9. Pièces jointes : signatures, limite, chemin, RBAC de téléchargement.
const png = Buffer.from("89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000a49444154789c6360000002000100ffff030000060005578c8b0000000049454e44ae426082", "hex");
r = await upload(`/api/tasks/${taskId}/attachments`, memberCookie, png, "capture.png", "image/png");
assert(r.status === 200, "PNG uploadé");
const pngId = r.json.id;
r = await upload(`/api/tasks/${taskId}/attachments`, memberCookie, Buffer.from("hello"), "faux.png", "image/png");
assert(r.status === 400, "texte déclaré PNG refusé");
r = await upload(`/api/tasks/${taskId}/attachments`, memberCookie, Buffer.concat([Buffer.from("504b0304", "hex"), Buffer.alloc(8)]), "rapport.docx", "application/vnd.openxmlformats-officedocument.wordprocessingml.document");
assert(r.status === 200, "document bureautique accepté");
r = await upload(`/api/tasks/${taskId}/attachments`, memberCookie, png, "../../evil.png", "image/png");
assert(r.status === 200, "nom avec traversée nettoyé à l'upload");
const keys = sql(`SELECT string_agg("storageKey", ',') FROM "Attachment" WHERE "taskId"='${taskId}';`).split(",");
assert(keys.every((k) => /^[0-9a-f-]{36}\.(png|docx)$/.test(k)), "clés de stockage UUID sans chemin relatif");
r = await fetch(`${BASE}/api/attachments/${pngId}`);
assert(r.status === 401, "téléchargement anonyme refusé");
r = await fetch(`${BASE}/api/attachments/${pngId}?inline=1`, { headers: { Cookie: memberCookie } });
assert(r.status === 200 && r.headers.get("content-type") === "image/png" && r.headers.get("x-content-type-options") === "nosniff", "aperçu authentifié avec MIME et nosniff");

// 10. Commentaires avec mention + historique.
r = await api(`/api/tasks/${taskId}/comments`, "POST", memberCookie, { body: `@Utilisateur B merci de vérifier` });
assert(r.status === 200, "commentaire avec mention ajouté");
r = await api(`/api/tasks/${taskId}`, "GET", memberCookie);
assert(r.json.task.comments.some((c) => c.body.includes("@Utilisateur B")), "mention conservée");
assert(r.json.task.activities.some((a) => a.field === "commentaire"), "commentaire tracé dans l'historique");

// 11. Lecteur : lecture autorisée, écritures refusées.
r = await api(`/api/tasks/${taskId}`, "GET", viewerCookie);
assert(r.status === 200, "lecteur peut lire la tâche");
r = await api(`/api/tasks/${taskId}`, "PATCH", viewerCookie, { title: "Interdit" });
assert(r.status === 403, "lecteur ne peut pas modifier");
r = await api(`/api/tasks/${taskId}/comments`, "POST", viewerCookie, { body: "interdit" });
assert(r.status === 403, "lecteur ne peut pas commenter");
const dl = await fetch(`${BASE}/api/attachments/${pngId}`, { headers: { Cookie: viewerCookie } });
assert(dl.status === 200, "lecteur peut télécharger une pièce jointe");

// 12. SSE : une mutation de tâche émet bien un événement aux abonnés du projet.
const controller = new AbortController();
const es = await fetch(`${BASE}/api/projects/${projectId}/events`, { headers: { Cookie: memberCookie }, signal: controller.signal });
assert(es.status === 200 && es.headers.get("content-type") === "text/event-stream", "flux SSE ouvert");
const reader = es.body.getReader();
const decoder = new TextDecoder();
let buffer = "";
const deadline = Date.now() + 5000;
await api(`/api/tasks/${taskId}`, "PATCH", memberCookie, { priority: "URGENT" });
while (!buffer.includes("data: change") && Date.now() < deadline) {
  const { value, done } = await Promise.race([
    reader.read(),
    new Promise((resolve) => setTimeout(() => resolve({ value: new TextEncoder().encode(""), done: false }), 1000)),
  ]);
  if (done) break;
  buffer += decoder.decode(value ?? new Uint8Array(), { stream: true });
}
controller.abort();
assert(buffer.includes("data: change"), "mutation de tâche diffusée en SSE");

// Nettoyage : lignes, fichiers sur le volume Docker, comptes et espace.
const stored = sql(`SELECT string_agg("storageKey", ',') FROM "Attachment" WHERE "taskId" IN (SELECT id FROM "Task" WHERE "projectId"='${projectId}');`);
for (const key of (stored || "").split(",").filter(Boolean)) {
  if (/^[0-9a-f-]{36}\.[a-z0-9]+$/.test(key)) appExec(["rm", "-f", `/app/uploads/tasks/${key}`]);
}
sql(`DELETE FROM "Project" WHERE id='${projectId}'; DELETE FROM "User" WHERE email IN ('${users.map((u) => u.email).join("','")}'); DELETE FROM "Space" WHERE id='${spaceId}';`);
assert(sql(`SELECT count(*) FROM "Project" WHERE id='${projectId}';`) === "0", "projet de test supprimé");
assert(sql(`SELECT count(*) FROM "User" WHERE email LIKE 'j2a${stamp}%@test.local' OR email LIKE 'j2b${stamp}%@test.local' OR email LIKE 'j2c${stamp}%@test.local';`) === "0", "comptes de test supprimés");
console.log("TOUS LES TESTS JALON 2 PASSENT");
