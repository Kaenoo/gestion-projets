/**
 * Tests d'intégration des gardes de sécurité Jalon 1 renforcés :
 * sessions, dernier ADMIN actif, avatars (magic bytes + nosniff).
 * Exécution : node tests/integration/security-checks.mjs (containers démarrés).
 */
const BASE = process.env.APP_URL || "http://localhost:3000";
const EMAIL = process.env.ADMIN_EMAIL || "admin@example.com";
const PASSWORD = process.env.ADMIN_PASSWORD || "ChangeMe123!";
const { execFileSync } = await import("node:child_process");

function assert(cond, msg) {
  if (!cond) throw new Error(msg);
  console.log("OK -", msg);
}
function docker(...args) {
  return execFileSync("docker", args, { encoding: "utf8" });
}
function sql(statement) {
  return docker("compose", "exec", "-T", "db", "psql", "-U", "app", "-d", "gestion", "-tAc", statement)
    .trim().split("\n")[0]?.trim() ?? "";
}

async function login(email, password) {
  const html = await (await fetch(`${BASE}/login`)).text();
  const action = html.match(/\$ACTION_ID_([a-f0-9]+)/)?.[1];
  if (!action) throw new Error("Action de connexion introuvable");
  const fd = new FormData();
  fd.set(`$ACTION_ID_${action}`, "");
  fd.set("email", email);
  fd.set("password", password);
  const r = await fetch(`${BASE}/login`, {
    method: "POST", headers: { Origin: BASE }, body: fd, redirect: "manual",
  });
  return r.headers.get("set-cookie")?.split(";")[0] ?? null;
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
const emailA = `sec-a-${stamp}@test.local`;
const emailB = `sec-b-${stamp}@test.local`;
const adminId = sql(`SELECT id FROM "User" WHERE email='${EMAIL}';`);
let avatarName = "";

try {
  const adminCookie = await login(EMAIL, PASSWORD);
  assert(!!adminCookie, "administrateur connecté");

  let r = await api("/api/admin/users", "POST", adminCookie, {
    name: "Session A", email: emailA, password: "Motdepasse1!", role: "USER",
  });
  assert(r.status === 200, "utilisateur A créé");
  r = await api("/api/admin/users", "POST", adminCookie, {
    name: "Session B", email: emailB, password: "Motdepasse1!", role: "USER",
  });
  assert(r.status === 200, "utilisateur B créé");

  // 1. La désactivation détruit immédiatement les sessions.
  const cookieA1 = await login(emailA, "Motdepasse1!");
  assert(!!cookieA1, "utilisateur A connecté");
  assert(sql(`SELECT count(*) FROM "Session" s JOIN "User" u ON s."userId"=u.id WHERE u.email='${emailA}';`) === "1", "session A présente");
  const idA = sql(`SELECT id FROM "User" WHERE email='${emailA}';`);
  r = await api(`/api/admin/users/${idA}`, "PATCH", adminCookie, { disabled: true });
  assert(r.status === 200, "utilisateur A désactivé");
  assert(sql(`SELECT count(*) FROM "Session" s JOIN "User" u ON s."userId"=u.id WHERE u.email='${emailA}';`) === "0", "session A supprimée immédiatement");
  const denied = await fetch(`${BASE}/`, { headers: { Cookie: cookieA1 }, redirect: "manual" });
  assert(denied.status === 307, "ancien cookie A refusé immédiatement");

  // Réactivation puis changement de mot de passe : la session est aussi purgée.
  r = await api(`/api/admin/users/${idA}`, "PATCH", adminCookie, { disabled: false });
  assert(r.status === 200, "utilisateur A réactivé");
  const cookieA2 = await login(emailA, "Motdepasse1!");
  assert(!!cookieA2, "utilisateur A reconnecté");
  r = await api("/api/me/password", "POST", cookieA2, {
    currentPassword: "Motdepasse1!", newPassword: "NouveauMot2!",
  });
  assert(r.status === 200, "mot de passe A modifié");
  assert(sql(`SELECT count(*) FROM "Session" s JOIN "User" u ON s."userId"=u.id WHERE u.email='${emailA}';`) === "0", "session A purgée après changement de mot de passe");
  const denied2 = await fetch(`${BASE}/`, { headers: { Cookie: cookieA2 }, redirect: "manual" });
  assert(denied2.status === 307, "ancien cookie A refusé après changement de mot de passe");
  assert(!!(await login(emailA, "NouveauMot2!")), "nouveau mot de passe utilisable");

  // 2. Dernier ADMIN actif protégé (auto-désactivation et auto-rétrogradation).
  r = await api(`/api/admin/users/${adminId}`, "PATCH", adminCookie, { disabled: true });
  assert(r.status === 400, `auto-désactivation de l'admin refusée (${r.status})`);
  r = await api(`/api/admin/users/${adminId}`, "PATCH", adminCookie, { role: "USER" });
  assert(r.status === 400, `auto-rétrogradation de l'admin refusée (${r.status})`);
  assert(Number(sql(`SELECT count(*) FROM "User" WHERE role='ADMIN' AND "disabled"=false;`)) >= 1, "au moins un ADMIN actif conservé");

  // 4. Avatars : signature binaire, UUID, chemin hors /public, nosniff.
  const cookieB = await login(emailB, "Motdepasse1!");
  assert(!!cookieB, "utilisateur B connecté");
  const png = Buffer.from(
    "89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000a49444154789c6360000002000100ffff030000060005578c8b0000000049454e44ae426082",
    "hex",
  );
  const upload = async (bytes, type) => {
    const form = new FormData();
    form.set("avatar", new Blob([bytes], { type }), "avatar.bin");
    return fetch(`${BASE}/api/me/avatar`, {
      method: "POST", headers: { Origin: BASE, Cookie: cookieB }, body: form, redirect: "manual",
    });
  };
  r = await upload(new TextEncoder().encode("faux png"), "image/png");
  assert(r.status === 400, "contenu texte déclaré PNG refusé");
  r = await upload(png, "text/plain");
  assert(r.status === 400, "PNG déclaré texte refusé");
  r = await upload(png, "image/png");
  assert(r.status === 200, "vrai PNG accepté");
  avatarName = sql(`SELECT "avatarPath" FROM "User" WHERE email='${emailB}';`).split("/")[1] ?? "";
  assert(/^[0-9a-f-]{36}\.png$/.test(avatarName), `nom UUID stocké (${avatarName})`);

  const served = await fetch(`${BASE}/api/me/avatar`, { headers: { Cookie: cookieB } });
  assert(served.status === 200, "avatar servi via route authentifiée");
  assert(served.headers.get("content-type") === "image/png", "MIME correct");
  assert(served.headers.get("x-content-type-options") === "nosniff", "en-tête nosniff présent");
  const anonymous = await fetch(`${BASE}/api/me/avatar`);
  assert(anonymous.status === 401, "avatar inaccessible sans authentification");
} finally {
  if (avatarName && /^[0-9a-f-]{36}\.(png|jpg|webp|gif)$/.test(avatarName)) {
    docker("compose", "exec", "-T", "app", "rm", "-f", `/app/uploads/avatars/${avatarName}`);
  }
  sql(`DELETE FROM "User" WHERE email IN ('${emailA}','${emailB}');`);
  assert(sql(`SELECT count(*) FROM "User" WHERE email IN ('${emailA}','${emailB}');`) === "0", "utilisateurs de test supprimés");
}
console.log("TOUS LES TESTS DE SÉCURITÉ PASSENT");
