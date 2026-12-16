const BASE = process.env.APP_URL || "http://localhost:3000";
const EMAIL = process.env.ADMIN_EMAIL || "admin@example.com";
const PASSWORD = process.env.ADMIN_PASSWORD || "ChangeMe123!";
const { execFileSync } = await import("node:child_process");
const { randomBytes } = await import("node:crypto");

function assert(cond, msg) { if (!cond) throw new Error(msg); console.log("OK -", msg); }
function sql(s) {
  const args = ["compose", "exec", "-T", "db", "psql", "-U", "app", "-d", "gestion", "-tAc", s];
  // psql -c ajoute le tag "INSERT 0 1" après un RETURNING : seule la première ligne compte.
  return execFileSync("docker", args, { encoding: "utf8" }).trim().split("\n")[0]?.trim() ?? "";
}
async function login(email, password) {
  const html = await (await fetch(`${BASE}/login`)).text();
  const action = html.match(/\$ACTION_ID_([a-f0-9]+)/)?.[1];
  const fd = new FormData();
  fd.set(`$ACTION_ID_${action}`, "");
  fd.set("email", email); fd.set("password", password);
  const r = await fetch(`${BASE}/login`, { method: "POST", headers: { Origin: BASE }, body: fd, redirect: "manual" });
  return r.headers.get("set-cookie")?.split(";")[0];
}
async function api(path, method, cookie, body, extraHeaders = {}) {
  const r = await fetch(`${BASE}${path}`, {
    method,
    headers: { "Content-Type": "application/json", Origin: BASE, ...(cookie ? { Cookie: cookie } : {}), ...extraHeaders },
    body: body === undefined ? undefined : JSON.stringify(body),
    redirect: "manual",
  });
  const json = await r.json().catch(() => ({}));
  return { status: r.status, json };
}

const adminCookie = await login(EMAIL, PASSWORD);
assert(!!adminCookie, "admin connecté");

// 1. Admin crée un utilisateur + désactivation.
const userEmail = `u${Date.now()}@test.local`;
let r = await api("/api/admin/users", "POST", adminCookie, { name: "Utilisateur test", email: userEmail, password: "Motdepasse1!", role: "USER" });
assert(r.status === 200, "création utilisateur");
const userId = r.json.id;
r = await api(`/api/admin/users/${userId}`, "PATCH", adminCookie, { disabled: true });
assert(r.status === 200, "désactivation utilisateur");
r = await api("/api/admin/users", "POST", adminCookie, { name: "Autre", email: userEmail, password: "Motdepasse1!" });
assert(r.status === 409, "doublon email refusé");
r = await api(`/api/admin/users/${userId}`, "PATCH", adminCookie, { disabled: false });
assert(r.status === 200, "réactivation utilisateur");
const userCookie = await login(userEmail, "Motdepasse1!");
assert(!!userCookie, "utilisateur créé peut se connecter");

// 2. RBAC : utilisateur simple ne peut pas administrer.
r = await api("/api/admin/users", "GET", userCookie);
assert(r.status === 403, "utilisateur simple refuse /admin/users API");
const page = await fetch(`${BASE}/admin/users`, { headers: { Cookie: userCookie }, redirect: "manual" });
assert(page.status === 307, "page administration protégée");

// 3. Invitation usage unique + expiration.
const invitedEmail = `inv${Date.now()}@test.local`;
r = await api("/api/admin/invitations", "POST", adminCookie, { email: invitedEmail, role: "USER", expiresInDays: 7 });
assert(r.status === 200 && /^\/invitation\//.test(r.json.url), "invitation créée");
const token = r.json.url.split("/").at(-1);
r = await api(`/api/invitation/${token}`, "GET", undefined);
assert(r.status === 200 && r.json.email === invitedEmail, "lien d'invitation lisible");
r = await api(`/api/invitation/${token}`, "POST", undefined, { name: "Invité", password: "Motdepasse1!" });
assert(r.status === 200, "invitation acceptée");
r = await api(`/api/invitation/${token}`, "POST", undefined, { name: "Invité bis", password: "Motdepasse1!" });
assert(r.status === 409 || r.status === 404, "lien à usage unique refusé au 2e essai");
const invitedCookie = await login(invitedEmail, "Motdepasse1!");
assert(!!invitedCookie, "invité peut se connecter");
const expiredToken = randomBytes(32).toString("hex");
const expired = sql(`INSERT INTO "Invitation"(id,email,"tokenHash","expiresAt") VALUES ('exp${Date.now()}','${invitedEmail}expired@test.local','${expiredToken}', now() - interval '1 day') RETURNING 1;`);
assert(expired === "1", "invitation expirée insérée pour test");
r = await api(`/api/invitation/${expiredToken}`, "GET", undefined);
assert(r.status === 404, "invitation expirée refusée");

// 4. Espace et rôles.
const spaceName = `Espace ${Date.now()}`;
r = await api("/api/spaces", "POST", adminCookie, { name: spaceName });
assert(r.status === 200, "espace créé");
const spaceId = r.json.id;
r = await api(`/api/spaces/${spaceId}/members`, "POST", adminCookie, { email: userEmail, role: "VIEWER" });
assert(r.status === 200, "membre ajouté à l'espace en lecteur");
r = await api(`/api/spaces/${spaceId}/members`, "PATCH", adminCookie, { userId, role: "MANAGER" });
assert(r.status === 200, "rôle espace modifié");

// 5. Projet, visibilité, modules, réglages statut.
const projectSql = `INSERT INTO "Project"(id,"spaceId",name,visibility,"isTemplate","epicsEnabled","timeEnabled","fieldsEnabled","depsEnabled","taskSeq")
  VALUES ('jalon1-${Date.now()}','${spaceId}','Projet jalon1','PRIVATE',false,false,false,false,false,1) RETURNING id;`;
const pid = sql(projectSql);
r = await api(`/api/projects/${pid}/settings`, "PATCH", adminCookie, { name: "Projet jalon1 modifié", visibility: "PUBLIC_INTERNAL", epicsEnabled: true, timeEnabled: true });
assert(r.status === 200, "réglages projet mis à jour");
r = await api(`/api/projects/${pid}/settings`, "GET", adminCookie);
assert(r.json.project.epicsEnabled && r.json.project.timeEnabled && r.json.project.visibility === "PUBLIC_INTERNAL", "modules/visibilité persistés");
r = await api(`/api/projects/${pid}/statuses`, "POST", adminCookie, { name: "Bloqué", color: "#ef4444", category: "CANCELED" });
assert(r.status === 200, "statut personnalisé créé");
const statusId = r.json.id;
r = await api(`/api/projects/${pid}/statuses/${statusId}`, "PATCH", adminCookie, { name: "Bloqué externe", color: "#f97316", category: "STARTED" });
assert(r.status === 200, "statut modifié");

// Membre projet en lecture seule.
r = await api(`/api/projects/${pid}/members`, "POST", adminCookie, { email: invitedEmail, role: "VIEWER" });
assert(r.status === 200, "lecteur ajouté au projet");
r = await api(`/api/projects/${pid}/settings`, "GET", invitedCookie);
assert(r.status === 403, "lecteur ne voit pas les réglages");
r = await api(`/api/projects/${pid}`, "POST", invitedCookie, { statusId, title: "Tâche interdite" });
assert(r.status === 403, "lecteur ne peut pas créer de tâche");

// 6. Mot de passe modifiable + avatar local.
r = await api("/api/me/password", "POST", userCookie, { currentPassword: "Motdepasse1!", newPassword: "NouveauMot2!" });
assert(r.status === 200, "mot de passe modifié");
const userCookie2 = await login(userEmail, "NouveauMot2!");
assert(!!userCookie2, "connexion avec nouveau mot de passe");
const png = Buffer.from("89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000a49444154789c6360000002000100ffff030000060005578c8b0000000049454e44ae426082", "hex");
const form = new FormData();
form.set("avatar", new Blob([png], { type: "image/png" }), "avatar.png");
const up = await fetch(`${BASE}/api/me/avatar`, { method: "POST", headers: { Origin: BASE, Cookie: userCookie2 }, body: form });
assert(up.status === 200, "avatar PNG uploadé");
const av = await fetch(`${BASE}/api/users/${userId}/avatar`, { headers: { Cookie: userCookie2 } });
assert(av.status === 200 && av.headers.get("content-type") === "image/png", "avatar servi avec le bon MIME");
const bad = new FormData();
bad.set("avatar", new Blob(["hello"], { type: "text/plain" }), "x.txt");
const badUp = await fetch(`${BASE}/api/me/avatar`, { method: "POST", headers: { Origin: BASE, Cookie: userCookie2 }, body: bad });
assert(badUp.status === 400, "MIME non autorisé refusé");

// 7. Origine refusée sur écriture.
r = await api("/api/admin/users", "POST", adminCookie, { name: "X", email: "x@y.z", password: "Motdepasse1!" }, { Origin: "http://evil.example" });
assert(r.status === 403, "écriture cross-origin refusée");

// Nettoyage.
const avatarName = sql(`SELECT "avatarPath" FROM "User" WHERE id='${userId}';`).split("/")[1] ?? "";
sql(`DELETE FROM "Task" WHERE "projectId"='${pid}'; DELETE FROM "Status" WHERE "projectId"='${pid}'; DELETE FROM "ProjectMember" WHERE "projectId"='${pid}'; DELETE FROM "Project" WHERE id='${pid}'; DELETE FROM "SpaceMember" WHERE "spaceId"='${spaceId}'; DELETE FROM "Space" WHERE id='${spaceId}'; DELETE FROM "User" WHERE id IN ('${userId}') OR email='${invitedEmail}'; DELETE FROM "Invitation" WHERE email IN ('${invitedEmail}','${invitedEmail}expired@test.local') OR "tokenHash"='${expiredToken}';`);
if (/^[0-9a-f-]{36}\.(png|jpg|webp|gif)$/.test(avatarName)) {
  execFileSync("docker", ["compose", "exec", "-T", "app", "rm", "-f", `/app/uploads/avatars/${avatarName}`]);
}
console.log("TOUS LES TESTS JALON 1 PASSENT");
