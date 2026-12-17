/**
 * Tests d'intégration Sécurité Entreprise (OWASP Top 10 + Stack Next.js / PostgreSQL / Docker) :
 * 1. Endpoint /api/health (200 OK, sans fuite interne)
 * 2. En-têtes HTTP de sécurité (CSP sans unsafe-eval, nosniff, DENY, Referrer-Policy, Permissions-Policy, pas de X-Powered-By)
 * 3. Protection CSRF (Origin et Referer cross-origin bloqués)
 * 4. Rate-limiting sur /api/auth/login (429 Too Many Requests + Retry-After) + rotation de session
 * 5. Upload durci (SVG, HTML, magic bytes falsifiés refusés ; PDF téléchargement forcé attachment + nosniff + sandbox ; nom UTF-8)
 * 6. Isolation anti-IDOR croisée entre projets sur routes sensibles + protection isTemplate + pas d'oracle 404 pré-auth
 * 7. Durcissement Docker/PostgreSQL (utilisateur non-root nextjs, statement_timeout=15s, scram-sha-256) & audit log JSON
 *
 * Exécution : node tests/integration/security-enterprise.mjs (containers démarrés).
 */
const BASE = process.env.APP_URL || "http://localhost:3000";
const EMAIL = process.env.ADMIN_EMAIL || "admin@example.com";
const PASSWORD = process.env.ADMIN_PASSWORD || "ChangeMe123!";
const { execFileSync } = await import("node:child_process");

function assert(cond, msg) {
  if (!cond) throw new Error(`ÉCHEC : ${msg}`);
  console.log("OK -", msg);
}
function docker(...args) {
  return execFileSync("docker", args, { encoding: "utf8" });
}
function sql(statement) {
  return docker("compose", "exec", "-T", "db", "psql", "-U", "app", "-d", "gestion", "-tAc", statement)
    .trim()
    .split("\n")[0]
    ?.trim() ?? "";
}

async function apiLogin(email, password, extraHeaders = {}) {
  const r = await fetch(`${BASE}/api/auth/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Origin: BASE, ...extraHeaders },
    body: JSON.stringify({ email, password }),
    redirect: "manual",
  });
  return {
    status: r.status,
    cookie: r.headers.get("set-cookie")?.split(";")[0] ?? null,
    headers: r.headers,
    json: await r.json().catch(() => ({})),
  };
}

async function api(path, method, cookie, body, extraHeaders = {}) {
  const r = await fetch(`${BASE}${path}`, {
    method,
    headers: {
      "Content-Type": "application/json",
      Origin: BASE,
      ...(cookie ? { Cookie: cookie } : {}),
      ...extraHeaders,
    },
    body: body === undefined ? undefined : JSON.stringify(body),
    redirect: "manual",
  });
  return { status: r.status, headers: r.headers, json: await r.json().catch(() => ({})) };
}

const stamp = Date.now();
const userAEmail = `idor-a-${stamp}@test.local`;
const userBEmail = `idor-b-${stamp}@test.local`;
const memberBEmail = `idor-mb-${stamp}@test.local`;
const bruteEmail = `bruteforce-${stamp}@test.local`;
const bruteSecret = `WrongPass-${stamp}-NeverLogMe!`;
const createdSpaceIds = [];
const createdEmails = [userAEmail, userBEmail, memberBEmail];

try {
  // =========================================================================
  // 1. Sonde publique /api/health
  // =========================================================================
  const health = await fetch(`${BASE}/api/health`);
  const healthJson = await health.json();
  assert(health.status === 200 && healthJson.status === "ok", "GET /api/health renvoie 200 { status: 'ok' }");
  assert(health.headers.get("cache-control")?.includes("no-store"), "/api/health renvoie Cache-Control: no-store");
  assert(health.headers.get("x-content-type-options") === "nosniff", "/api/health renvoie X-Content-Type-Options: nosniff");

  // =========================================================================
  // 2. En-têtes de sécurité HTTP (OWASP A05)
  // =========================================================================
  const loginPage = await fetch(`${BASE}/login`);
  assert(loginPage.status === 200, "GET /login accessible");
  const csp = loginPage.headers.get("content-security-policy") ?? "";
  assert(csp.includes("default-src 'self'"), "CSP contient default-src 'self'");
  assert(csp.includes("object-src 'none'"), "CSP contient object-src 'none'");
  assert(csp.includes("frame-ancestors 'none'"), "CSP contient frame-ancestors 'none'");
  assert(csp.includes("base-uri 'self'"), "CSP contient base-uri 'self'");
  assert(csp.includes("form-action 'self'"), "CSP contient form-action 'self'");
  assert(!csp.includes("unsafe-eval"), "CSP interdit strictement 'unsafe-eval'");
  assert(loginPage.headers.get("x-content-type-options") === "nosniff", "X-Content-Type-Options: nosniff présent");
  assert(loginPage.headers.get("x-frame-options") === "DENY", "X-Frame-Options: DENY présent");
  assert(
    loginPage.headers.get("referrer-policy") === "strict-origin-when-cross-origin",
    "Referrer-Policy: strict-origin-when-cross-origin présent",
  );
  assert(Boolean(loginPage.headers.get("permissions-policy")), "Permissions-Policy présent");
  assert(loginPage.headers.get("x-powered-by") === null, "En-tête X-Powered-By absent");

  // =========================================================================
  // 3. Protection CSRF (Origin & Referer cross-origin bloqués)
  // =========================================================================
  const csrfOrigin = await fetch(`${BASE}/api/auth/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Origin: "https://evil.example" },
    body: JSON.stringify({ email: EMAIL, password: PASSWORD }),
  });
  assert(csrfOrigin.status === 403, "CSRF Origin externe bloqué (403)");

  const csrfReferer = await fetch(`${BASE}/api/auth/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Referer: "https://evil.example/phish" },
    body: JSON.stringify({ email: EMAIL, password: PASSWORD }),
  });
  assert(csrfReferer.status === 403, "CSRF Referer externe bloqué (403)");

  // =========================================================================
  // 4. Rate-limiting /api/auth/login (429 Too Many Requests) + rotation session
  // =========================================================================
  let got429 = false;
  let retryAfter = "";
  for (let i = 1; i <= 6; i++) {
    const attempt = await apiLogin(bruteEmail, bruteSecret, { "X-Forwarded-For": "198.51.100.42" });
    if (attempt.status === 429) {
      got429 = true;
      retryAfter = attempt.headers.get("retry-after") ?? "";
      break;
    }
    assert(attempt.status === 401, `tentative brute-force #${i} refusée (401)`);
  }
  assert(got429, "rate-limiting /api/auth/login déclenche 429 Too Many Requests");
  assert(Number(retryAfter) >= 1, `en-tête Retry-After présent (${retryAfter}s)`);

  // Connexion admin + vérification rotation de session
  const adminLogin1 = await apiLogin(EMAIL, PASSWORD);
  assert(adminLogin1.status === 200 && Boolean(adminLogin1.cookie), "admin connecté via POST /api/auth/login");
  const adminLogin2 = await apiLogin(EMAIL, PASSWORD, { Cookie: adminLogin1.cookie });
  assert(
    adminLogin2.status === 200 && Boolean(adminLogin2.cookie) && adminLogin2.cookie !== adminLogin1.cookie,
    "rotation de session au login (nouveau jeton généré)",
  );
  const oldSessionCheck = await fetch(`${BASE}/api/me/tasks`, { headers: { Cookie: adminLogin1.cookie } });
  assert(oldSessionCheck.status === 401, "ancien jeton de session révoqué après rotation au login");
  const adminCookie = adminLogin2.cookie;

  // =========================================================================
  // 5. Mise en place de deux projets isolés (A et B) pour tests Upload + IDOR
  // =========================================================================
  for (const [email, name] of [
    [userAEmail, "Chef Projet A"],
    [userBEmail, "Chef Projet B"],
    [memberBEmail, "Membre Projet B"],
  ]) {
    const u = await api("/api/admin/users", "POST", adminCookie, {
      name,
      email,
      password: "SecPassword!2026",
      role: "USER",
    });
    assert(u.status === 200, `utilisateur ${name} créé`);
  }

  const cookieA = (await apiLogin(userAEmail, "SecPassword!2026")).cookie;
  const cookieB = (await apiLogin(userBEmail, "SecPassword!2026")).cookie;
  const cookieMemberB = (await apiLogin(memberBEmail, "SecPassword!2026")).cookie;
  assert(Boolean(cookieA && cookieB && cookieMemberB), "utilisateurs A, B et Membre B connectés");

  const spaceA = (await api("/api/spaces", "POST", adminCookie, { name: `Espace Sec A ${stamp}` })).json.id;
  const spaceB = (await api("/api/spaces", "POST", adminCookie, { name: `Espace Sec B ${stamp}` })).json.id;
  createdSpaceIds.push(spaceA, spaceB);

  const projectA = (await api("/api/projects", "POST", adminCookie, {
    name: `Projet Sec A ${stamp}`,
    spaceId: spaceA,
    visibility: "PRIVATE",
  })).json.id;
  const projectB = (await api("/api/projects", "POST", adminCookie, {
    name: `Projet Sec B ${stamp}`,
    spaceId: spaceB,
    visibility: "PRIVATE",
  })).json.id;

  await api(`/api/projects/${projectA}/members`, "POST", adminCookie, { email: userAEmail, role: "MANAGER" });
  await api(`/api/projects/${projectB}/members`, "POST", adminCookie, { email: userBEmail, role: "MANAGER" });
  await api(`/api/projects/${projectB}/members`, "POST", adminCookie, { email: memberBEmail, role: "MEMBER" });

  await api(`/api/projects/${projectA}/settings`, "PATCH", cookieA, {
    epicsEnabled: true,
    milestonesEnabled: true,
    timeEnabled: true,
    fieldsEnabled: true,
    depsEnabled: true,
  });
  await api(`/api/projects/${projectB}/settings`, "PATCH", cookieB, {
    epicsEnabled: true,
    milestonesEnabled: true,
    timeEnabled: true,
    fieldsEnabled: true,
    depsEnabled: true,
  });

  const statusA = (await api(`/api/projects/${projectA}`, "GET", cookieA)).json.statuses[0].id;
  const statusB = (await api(`/api/projects/${projectB}`, "GET", cookieB)).json.statuses[0].id;

  await api(`/api/projects/${projectA}`, "POST", cookieA, { statusId: statusA, title: "Tâche A" });
  await api(`/api/projects/${projectB}`, "POST", cookieB, { statusId: statusB, title: "Tâche Confidentielle B" });
  const taskA = (await api(`/api/projects/${projectA}`, "GET", cookieA)).json.tasks[0].id;
  const taskB = (await api(`/api/projects/${projectB}`, "GET", cookieB)).json.tasks[0].id;

  const epicB = (await api(`/api/projects/${projectB}/epics`, "POST", cookieB, { title: "Epic B" })).json.epic.id;
  const milestoneB = (
    await api(`/api/projects/${projectB}/milestones`, "POST", cookieB, { title: "Jalon B", dueDate: "2027-01-15" })
  ).json.milestone.id;
  const fieldB = (
    await api(`/api/projects/${projectB}/fields`, "POST", cookieB, { name: "Budget B", type: "TEXT" })
  ).json.field.id;
  const tplB = (
    await api(`/api/projects/${projectB}/task-templates`, "POST", cookieB, { title: "Modèle Secret B" })
  ).json.template.id;
  const timeB = (
    await api(`/api/tasks/${taskB}/time`, "POST", cookieB, { duration: "1h", date: "2026-12-17" })
  ).json.entry.id;

  // =========================================================================
  // 6. Upload sécurisé : SVG / HTML / magic-bytes falsifiés & téléchargement forcé
  // =========================================================================
  async function uploadFile(taskId, cookie, name, mime, bytes) {
    const fd = new FormData();
    fd.set("file", new Blob([bytes], { type: mime }), name);
    const r = await fetch(`${BASE}/api/tasks/${taskId}/attachments`, {
      method: "POST",
      headers: { Origin: BASE, Cookie: cookie },
      body: fd,
    });
    return { status: r.status, json: await r.json().catch(() => ({})) };
  }

  const pngBytes = Buffer.from(
    "89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000a49444154789c636000000020000100ffff030000060005578c8b0000000049454e44ae426082",
    "hex",
  );
  const pdfBytes = Buffer.from("%PDF-1.4\n1 0 obj <<>> endobj\ntrailer <<>>\n%%EOF\n");

  assert(
    (await uploadFile(taskB, cookieB, "xss.svg", "image/svg+xml", "<svg onload=alert(1)></svg>")).status === 400,
    "upload .svg (image/svg+xml) refusé (400)",
  );
  assert(
    (await uploadFile(taskB, cookieB, "deguise.svg", "image/png", pngBytes)).status === 400,
    "upload .svg déguisé avec magic bytes PNG refusé (400)",
  );
  assert(
    (await uploadFile(taskB, cookieB, "exploit.html", "text/html", "<html><script>alert(1)</script></html>")).status === 400,
    "upload .html refusé (400)",
  );
  assert(
    (await uploadFile(taskB, cookieB, "faux.png", "image/png", "<html>not a png</html>")).status === 400,
    "upload .png avec magic bytes falsifiés refusé (400)",
  );

  const upPdf = await uploadFile(taskB, cookieB, "Spécification été €.pdf", "application/pdf", pdfBytes);
  assert(upPdf.status === 200 && Boolean(upPdf.json.id), "upload PDF valide accepté (nom UTF-8)");
  const attachmentB = upPdf.json.id;

  const dlPdf = await fetch(`${BASE}/api/attachments/${attachmentB}?inline=1`, {
    headers: { Cookie: cookieB },
  });
  assert(dlPdf.status === 200, "téléchargement PDF autorisé pour membre du projet B");
  assert(
    dlPdf.headers.get("content-disposition")?.startsWith("attachment;"),
    "PDF force Content-Disposition: attachment même avec ?inline=1",
  );
  assert(dlPdf.headers.get("x-content-type-options") === "nosniff", "pièce jointe renvoie X-Content-Type-Options: nosniff");
  assert(
    dlPdf.headers.get("content-security-policy")?.includes("sandbox"),
    "pièce jointe renvoie Content-Security-Policy sandbox",
  );

  // =========================================================================
  // 7. Isolation anti-IDOR croisée entre projets (OWASP A01)
  // =========================================================================
  // Pas d'oracle d'existence avant authentification (401, jamais 404)
  assert((await fetch(`${BASE}/api/tasks/non-existent-id-123`)).status === 401, "GET /api/tasks/:id non authentifié renvoie 401 (pas d'oracle 404)");
  assert((await fetch(`${BASE}/api/attachments/non-existent-id-123`)).status === 401, "GET /api/attachments/:id non authentifié renvoie 401");

  // User A (MANAGER sur A uniquement) ne peut rien lire ni muter sur Projet B
  assert((await api(`/api/projects/${projectB}`, "GET", cookieA)).status === 403, "IDOR GET /projects/B refusé à userA (403)");
  assert((await api(`/api/projects/${projectB}/overview`, "GET", cookieA)).status === 403, "IDOR GET /projects/B/overview refusé à userA (403)");
  assert((await api(`/api/projects/${projectB}/tasks-export.csv`, "GET", cookieA)).status === 403, "IDOR CSV tasks B refusé à userA (403)");
  assert((await api(`/api/projects/${projectB}/time-report.csv`, "GET", cookieA)).status === 403, "IDOR CSV time B refusé à userA (403)");
  assert((await api(`/api/projects/${projectB}/export.json`, "GET", cookieA)).status === 403, "IDOR export JSON B refusé à userA (403)");
  assert((await api(`/api/projects/${projectB}/events`, "GET", cookieA)).status === 403, "IDOR SSE /events B refusé à userA (403)");
  assert((await api(`/api/tasks/${taskB}`, "GET", cookieA)).status === 403, "IDOR GET /tasks/taskB refusé à userA (403)");
  assert((await api(`/api/tasks/${taskB}`, "PATCH", cookieA, { title: "Piraté" })).status === 403, "IDOR PATCH /tasks/taskB refusé à userA (403)");
  assert((await api(`/api/tasks/${taskB}`, "DELETE", cookieA)).status === 403, "IDOR DELETE /tasks/taskB refusé à userA (403)");
  assert((await api(`/api/attachments/${attachmentB}`, "GET", cookieA)).status === 403, "IDOR GET /attachments/attB refusé à userA (403)");
  assert((await api(`/api/attachments/${attachmentB}`, "DELETE", cookieA)).status === 403, "IDOR DELETE /attachments/attB refusé à userA (403)");

  // IDOR croisé de sous-ressources (URL projet A avec ID enfant appartenant à projet B)
  assert((await api(`/api/projects/${projectA}/milestones/${milestoneB}`, "PATCH", cookieA, { title: "Hack" })).status === 404, "IDOR croisé milestone B via projet A bloqué (404)");
  assert((await api(`/api/projects/${projectA}/epics/${epicB}`, "DELETE", cookieA)).status === 404, "IDOR croisé epic B via projet A bloqué (404)");
  assert((await api(`/api/projects/${projectA}/fields/${fieldB}`, "DELETE", cookieA)).status === 404, "IDOR croisé custom field B via projet A bloqué (404)");
  assert((await api(`/api/projects/${projectA}/statuses/${statusB}`, "DELETE", cookieA, { targetStatusId: null })).status === 404, "IDOR croisé status B via projet A bloqué sans fuite d'oracle (404)");
  assert((await api(`/api/projects/${projectA}/task-templates/${tplB}`, "DELETE", cookieA)).status === 404, "IDOR croisé template B via projet A bloqué (404)");
  assert((await api(`/api/tasks/${taskA}/time/${timeB}`, "DELETE", cookieA)).status === 404, "IDOR croisé timeEntry B via taskA bloqué (404)");
  assert((await api(`/api/tasks/${taskA}`, "PATCH", cookieA, { statusId: statusB })).status === 400, "référence croisée statusB sur taskA refusée (400)");
  assert((await api(`/api/tasks/${taskA}`, "PATCH", cookieA, { milestoneId: milestoneB })).status === 400, "référence croisée milestoneB sur taskA refusée (400)");
  assert((await api(`/api/tasks/${taskA}`, "PATCH", cookieA, { epicId: epicB })).status === 400, "référence croisée epicB sur taskA refusée (400)");

  // Protection RBAC sur les modèles (H-01) : MEMBER sur B ne peut ni muter tplB ni passer taskB en isTemplate
  assert((await api(`/api/tasks/${tplB}`, "PATCH", cookieMemberB, { title: "Corrompu" })).status === 403, "RBAC H-01 : MEMBER ne peut pas modifier un modèle via /api/tasks/[id] (403)");
  assert((await api(`/api/tasks/${taskB}`, "PATCH", cookieMemberB, { isTemplate: true })).status === 403, "RBAC H-01 : MEMBER ne peut pas basculer isTemplate=true via /api/tasks/[id] (403)");

  // Export CSV autorisé pour B (génère aussi un événement d'audit export.csv)
  const csvRes = await fetch(`${BASE}/api/projects/${projectB}/tasks-export.csv`, { headers: { Cookie: cookieB } });
  assert(csvRes.status === 200 && csvRes.headers.get("x-content-type-options") === "nosniff", "export CSV projet B renvoie 200 + nosniff");

  // =========================================================================
  // 8. Durcissement PostgreSQL, Docker & Logs d'audit JSON (OWASP A09)
  // =========================================================================
  const containerUser = docker("compose", "exec", "-T", "app", "whoami").trim();
  assert(containerUser === "nextjs", `conteneur app exécuté sous utilisateur non-root '${containerUser}'`);

  const stmtTimeout = sql("SHOW statement_timeout;");
  assert(stmtTimeout === "15s", `PostgreSQL statement_timeout configuré (${stmtTimeout})`);

  const pwEnc = sql("SHOW password_encryption;");
  assert(pwEnc === "scram-sha-256", `PostgreSQL password_encryption = ${pwEnc}`);

  const appLogs = docker("compose", "logs", "--tail=300", "--no-log-prefix", "app");
  assert(appLogs.includes('"channel":"security_audit"'), "logs d'audit sécurité JSON présents sur stdout");
  assert(appLogs.includes('"event":"auth.rate_limited"'), "événement audit auth.rate_limited journalisé");
  assert(appLogs.includes('"event":"auth.login.success"'), "événement audit auth.login.success journalisé");
  assert(appLogs.includes('"event":"export.csv"'), "événement audit export.csv journalisé");
  assert(!appLogs.includes(bruteSecret), "aucun mot de passe en clair dans les logs Docker");
} finally {
  for (const sid of createdSpaceIds) {
    sql(`DELETE FROM "Space" WHERE id='${sid}';`);
  }
  const emailList = [...createdEmails, bruteEmail].map((e) => `'${e}'`).join(",");
  sql(`DELETE FROM "LoginAttempt" WHERE email IN (${emailList}) OR ip='198.51.100.42';`);
  sql(`DELETE FROM "User" WHERE email IN (${createdEmails.map((e) => `'${e}'`).join(",")});`);
}

console.log("TOUS LES TESTS DE SÉCURITÉ ENTREPRISE PASSENT");
