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
  return { status: res.status, json };
}

const stamp = Date.now();
const u1Email = `ga-u1-${stamp}@test.local`;
const u2Email = `ga-u2-${stamp}@test.local`;
const u3Email = `ga-u3-${stamp}@test.local`;
const expInvEmail = `ga-exp-${stamp}@test.local`;

let spaceId = "";
let projectId = "";
let groupAId = "";
let groupBId = "";
let u1Id = "";
let u2Id = "";
let u3Id = "";
let expInvId = "";

try {
  const admin = await login(
    process.env.ADMIN_EMAIL || "admin@example.com",
    process.env.ADMIN_PASSWORD || "ChangeMe123!",
  );
  assert(Boolean(admin), "connexion administrateur");

  // Créer 3 utilisateurs actifs.
  let r = await api("/api/admin/users", "POST", admin, { name: "Alice Groupe", email: u1Email, password: "Motdepasse1!", role: "USER" });
  assert(r.status === 200 && r.json.id, "utilisateur u1 créé");
  u1Id = r.json.id;

  r = await api("/api/admin/users", "POST", admin, { name: "Bob Chef", email: u2Email, password: "Motdepasse1!", role: "USER" });
  assert(r.status === 200 && r.json.id, "utilisateur u2 créé");
  u2Id = r.json.id;

  r = await api("/api/admin/users", "POST", admin, { name: "Chloé Chef2", email: u3Email, password: "Motdepasse1!", role: "USER" });
  assert(r.status === 200 && r.json.id, "utilisateur u3 créé");
  u3Id = r.json.id;

  const u1 = await login(u1Email, "Motdepasse1!");
  const u2 = await login(u2Email, "Motdepasse1!");
  const u3 = await login(u3Email, "Motdepasse1!");
  assert(Boolean(u1 && u2 && u3), "connexions u1/u2/u3 réussies");

  // Créer un espace et un projet privé.
  r = await api("/api/spaces", "POST", admin, { name: `Espace GA ${stamp}` });
  assert(r.status === 200 && r.json.id, "espace créé");
  spaceId = r.json.id;

  r = await api("/api/projects", "POST", admin, { name: `Projet GA ${stamp}`, spaceId, visibility: "PRIVATE" });
  assert(r.status === 200 && r.json.id, "projet privé créé");
  projectId = r.json.id;

  // u1 n'a pas accès au projet privé initialement.
  r = await api(`/api/projects/${projectId}`, "GET", u1);
  assert(r.status === 403, "u1 refusé sur projet privé sans appartenance");

  // 1. CRUD Groupes + ajout/retrait de membres + affectation projet/espace.
  r = await api("/api/admin/groups", "POST", admin, { name: `Groupe Alpha ${stamp}`, description: "Équipe produit" });
  assert(r.status === 200 && r.json.id, "groupe Alpha créé");
  groupAId = r.json.id;

  r = await api("/api/admin/groups", "POST", admin, { name: `Groupe Alpha ${stamp}` });
  assert(r.status === 409, "nom de groupe en doublon refusé");

  r = await api(`/api/admin/groups/${groupAId}`, "PATCH", admin, { name: `Groupe Alpha Mod ${stamp}`, description: "Desc modifiée" });
  assert(r.status === 200 && r.json.group.name === `Groupe Alpha Mod ${stamp}`, "groupe renommé");

  r = await api("/api/admin/groups", "POST", admin, { name: `Groupe Beta ${stamp}`, description: "Équipe infra" });
  assert(r.status === 200 && r.json.id, "groupe Beta créé");
  groupBId = r.json.id;

  r = await api(`/api/admin/groups/${groupAId}/members`, "POST", admin, { userId: u1Id });
  assert(r.status === 200, "u1 ajouté au groupe Alpha");

  r = await api(`/api/admin/groups/${groupBId}/members`, "POST", admin, { userId: u1Id });
  assert(r.status === 200, "u1 ajouté au groupe Beta");

  // Affecter Alpha en VIEWER sur le projet, Beta en MEMBER sur l'espace parent.
  r = await api(`/api/projects/${projectId}/groups`, "POST", admin, { groupId: groupAId, role: "VIEWER" });
  assert(r.status === 200, "groupe Alpha rattaché au projet en VIEWER");

  // u1 peut maintenant lire le projet mais pas créer de tâche.
  const boardAsU1 = await api(`/api/projects/${projectId}`, "GET", u1);
  assert(boardAsU1.status === 200 && Array.isArray(boardAsU1.json.statuses), "u1 voit le projet via groupe Alpha (VIEWER)");
  const statusId = boardAsU1.json.statuses[0].id;

  r = await api(`/api/projects/${projectId}`, "POST", u1, { title: "Doit être refusé", statusId });
  assert(r.status === 403, "u1 en VIEWER ne peut pas créer de tâche");

  // 2. Résolution RBAC combinée (direct + groupe + espace = rôle le plus élevé) & éligibilité assignations.
  r = await api(`/api/spaces/${spaceId}/groups`, "POST", admin, { groupId: groupBId, role: "MEMBER" });
  assert(r.status === 200, "groupe Beta rattaché à l'espace en MEMBER");

  // u1 hérite désormais de MEMBER (max entre VIEWER projet et MEMBER espace) -> peut créer une tâche !
  r = await api(`/api/projects/${projectId}`, "POST", u1, { title: "Tâche via RBAC multi-sources", statusId });
  assert(r.status === 200, "u1 peut créer une tâche grâce au rôle le plus élevé (MEMBER via groupe espace)");

  // Vérifier que u1 est éligible dans /collaborators et comme assigné.
  const collabs = await api(`/api/projects/${projectId}/collaborators`, "GET", admin);
  assert(collabs.status === 200 && collabs.json.users.some((u) => u.id === u1Id), "u1 (membre via groupe) présent dans collaborators");

  const tasksList = await api(`/api/projects/${projectId}/tasks`, "GET", u1);
  const taskId = tasksList.json.tasks[0]?.id;
  assert(Boolean(taskId), "tâche créée visible dans /tasks");

  r = await api(`/api/tasks/${taskId}`, "PATCH", admin, { assigneeIds: [u1Id] });
  assert(r.status === 200, "u1 (membre via groupe) assignable sur une tâche");

  // Visibilité dans la recherche globale.
  const searchRes = await api(`/api/search?q=${encodeURIComponent(`Projet GA ${stamp}`)}`, "GET", u1);
  assert(searchRes.status === 200 && searchRes.json.projects.some((p) => p.id === projectId), "projet visible dans /api/search pour membre de groupe");

  // 3. Plusieurs Chefs de projet (MANAGER) simultanés + protection du dernier uniquement.
  // Retirer l'admin de l'espace (qui était le MANAGER initial de l'espace) après avoir ajouté u2 et u3 comme MANAGER du projet.
  r = await api(`/api/projects/${projectId}/members`, "POST", admin, { email: u2Email, role: "MANAGER" });
  assert(r.status === 200, "u2 nommé Chef de projet");
  r = await api(`/api/projects/${projectId}/members`, "POST", admin, { email: u3Email, role: "MANAGER" });
  assert(r.status === 200, "u3 nommé second Chef de projet simultanément");

  // Les deux peuvent accéder aux membres/réglages du projet.
  assert((await api(`/api/projects/${projectId}/members`, "GET", u2)).status === 200, "u2 a les droits MANAGER");
  assert((await api(`/api/projects/${projectId}/members`, "GET", u3)).status === 200, "u3 a les droits MANAGER simultanément");

  // Rétrograder u3 en MEMBER réussit car u2 reste MANAGER.
  r = await api(`/api/projects/${projectId}/members`, "POST", admin, { email: u3Email, role: "MEMBER" });
  assert(r.status === 200, "rétrogradation d'un des 2 Chefs de projet autorisée");

  // Retirer le MANAGER direct de l'espace (admin) n'est possible que si un autre manager existe sur l'espace :
  // ajoutons u2 en MANAGER sur l'espace puis testons la protection du dernier manager sur un espace dédié.
  const spaceManagersTest = await api("/api/spaces", "POST", admin, { name: `Espace Guard ${stamp}` });
  const guardSpaceId = spaceManagersTest.json.id;
  const adminEmail = process.env.ADMIN_EMAIL || "admin@example.com";
  const adminId = sql(`SELECT id FROM "User" WHERE email='${adminEmail}';`);
  r = await api(`/api/spaces/${guardSpaceId}/members?userId=${adminId}`, "DELETE", admin);
  assert(r.status === 409, "impossible de retirer le dernier Chef de projet actif d'un espace");
  r = await api(`/api/spaces/${guardSpaceId}`, "DELETE", admin);
  assert(r.status === 200, "suppression d'un espace vide autorisée");

  // Sur notre projet privé, retirons l'admin de l'espace (après avoir nommé u2 manager espace puis retiré u2 espace? non, vérifions sur projet :
  // si on ajoute u3 en MANAGER espace puis retire admin de l'espace, puis retire u3 de l'espace => seul u2 est MANAGER projet).
  await api(`/api/spaces/${spaceId}/members`, "POST", admin, { email: u2Email, role: "MANAGER" });
  await api(`/api/spaces/${spaceId}/members?userId=${adminId}`, "DELETE", admin);
  // u2 est maintenant seul MANAGER (direct projet + direct espace). Rétrograder u2 sur l'espace doit échouer (409).
  r = await api(`/api/spaces/${spaceId}/members`, "PATCH", admin, { userId: u2Id, role: "MEMBER" });
  assert(r.status === 409, "rétrogradation du dernier Chef de projet actif de l'espace bloquée (409)");

  // 4. Statut EXPIRED d'une invitation dépassée + fiche utilisateur complète côté API admin.
  expInvId = `invexp-${stamp}`;
  sql(`INSERT INTO "Invitation"(id, email, "tokenHash", role, "expiresAt") VALUES ('${expInvId}', '${expInvEmail}', 'hash-${stamp}', 'USER', now() - interval '2 days');`);
  const invs = await api("/api/admin/invitations", "GET", admin);
  const foundExp = invs.json.invitations?.find((i) => i.id === expInvId);
  assert(foundExp && foundExp.status === "EXPIRED", "invitation dépassée renvoyée avec statut EXPIRED");

  r = await api(`/api/admin/invitations?id=${expInvId}`, "DELETE", admin);
  assert(r.status === 200, "révocation/suppression d'invitation fonctionnelle");

  // Fiche utilisateur complète GET /api/admin/users/[id].
  const detail = await api(`/api/admin/users/${u1Id}`, "GET", admin);
  assert(detail.status === 200, "GET /api/admin/users/[id] répond 200");
  assert(detail.json.groups.length === 2, "fiche utilisateur liste les 2 groupes de u1");
  const projAcc = detail.json.projectAccesses.find((p) => p.projectId === projectId);
  assert(
    projAcc && projAcc.effectiveRole === "MEMBER" && projAcc.sources.some((s) => s.type === "GROUP") && projAcc.sources.some((s) => s.type === "SPACE_GROUP"),
    "fiche utilisateur expose rôle effectif MEMBER et sources GROUP + SPACE_GROUP",
  );

  // Mise à jour du profil (PATCH /api/me/profile).
  r = await api("/api/me/profile", "PATCH", u1, { name: "Alice Renommée" });
  assert(r.status === 200 && r.json.name === "Alice Renommée", "PATCH /api/me/profile met à jour le nom affiché");

  // Suppression d'un espace non vide refusée (409).
  r = await api(`/api/spaces/${spaceId}`, "DELETE", admin);
  assert(r.status === 409, "suppression d'un espace contenant des projets refusée (409)");

  // Retrait d'un membre d'un groupe + suppression de groupe.
  r = await api(`/api/admin/groups/${groupAId}/members?userId=${u1Id}`, "DELETE", admin);
  assert(r.status === 200, "retrait d'un membre d'un groupe fonctionnel");
  r = await api(`/api/admin/groups/${groupAId}`, "DELETE", admin);
  assert(r.status === 200, "suppression du groupe Alpha fonctionnelle");
  groupAId = "";

  console.log("TOUS LES TESTS GROUPES & ADMIN PASSENT");
} finally {
  // Nettoyage complet garanti.
  if (projectId) {
    sql(`DELETE FROM "Project" WHERE id='${projectId}';`);
  }
  if (spaceId) {
    sql(`DELETE FROM "Space" WHERE id='${spaceId}';`);
  }
  if (groupAId) sql(`DELETE FROM "Group" WHERE id='${groupAId}';`);
  if (groupBId) sql(`DELETE FROM "Group" WHERE id='${groupBId}';`);
  const userIds = [u1Id, u2Id, u3Id].filter(Boolean);
  if (userIds.length) {
    const inList = userIds.map((x) => `'${x}'`).join(",");
    sql(`DELETE FROM "Session" WHERE "userId" IN (${inList}); DELETE FROM "User" WHERE id IN (${inList});`);
  }
  sql(`DELETE FROM "Invitation" WHERE email LIKE '%@test.local';`);
  const leftoverInv = sql(`SELECT count(*) FROM "Invitation" WHERE email LIKE '%@test.local';`);
  if (leftoverInv !== "0") {
    throw new Error(`Invitations @test.local résiduelles: ${leftoverInv}`);
  }
}
