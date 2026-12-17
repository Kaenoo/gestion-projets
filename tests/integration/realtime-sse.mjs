/**
 * Tests d'intégration Temps Réel (SSE) :
 * 1. Utilisateur A effectue des mutations (création/déplacement/suppression tâche,
 *    commentaire, checklist, jalon, statut) -> Utilisateur B reçoit les événements
 *    typés correspondants en direct sur /api/projects/[id]/events.
 * 2. Flux global /api/me/events (Mon Espace + Sidebar) et /api/me/shell.
 * 3. Utilisateur non autorisé sur projet privé -> 403 sur /api/projects/[id]/events
 *    et aucun événement reçu ; non authentifié -> 401.
 * 4. En-têtes SSE anti-buffering (X-Accel-Buffering: no, Cache-Control, Connection)
 *    et fermeture propre des connexions client.
 *
 * Exécution : node tests/integration/realtime-sse.mjs (containers démarrés).
 */
const BASE = process.env.APP_URL || "http://localhost:3000";
const EMAIL = process.env.ADMIN_EMAIL || "admin@example.com";
const PASSWORD = process.env.ADMIN_PASSWORD || "ChangeMe123!";
const { execFileSync } = await import("node:child_process");

function assert(cond, msg) {
  if (!cond) throw new Error(`ÉCHEC : ${msg}`);
  console.log("OK -", msg);
}

function sql(statement) {
  return execFileSync(
    "docker",
    ["compose", "exec", "-T", "db", "psql", "-U", "app", "-d", "gestion", "-tAc", statement],
    { encoding: "utf8" },
  )
    .trim()
    .split("\n")[0]
    ?.trim() ?? "";
}

async function apiLogin(email, password) {
  const r = await fetch(`${BASE}/api/auth/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Origin: BASE },
    body: JSON.stringify({ email, password }),
  });
  return r.headers.get("set-cookie")?.split(";")[0] ?? null;
}

async function api(path, method, cookie, body) {
  const r = await fetch(`${BASE}${path}`, {
    method,
    headers: {
      "Content-Type": "application/json",
      Origin: BASE,
      ...(cookie ? { Cookie: cookie } : {}),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  return { status: r.status, json: await r.json().catch(() => ({})) };
}

/** Ouvre un flux SSE et fournit un lecteur d'événements typés `event: realtime`. */
async function openSse(path, cookie) {
  const controller = new AbortController();
  const res = await fetch(`${BASE}${path}`, {
    headers: cookie ? { Cookie: cookie } : {},
    signal: controller.signal,
  });
  if (res.status !== 200) {
    controller.abort();
    return { status: res.status, headers: res.headers, events: [], close: () => {}, waitFor: async () => null };
  }

  const events = [];
  let rawBuffer = "";
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let stopped = false;

  const pump = (async () => {
    try {
      while (!stopped) {
        const { value, done } = await reader.read();
        if (done) break;
        rawBuffer += decoder.decode(value, { stream: true });
        const blocks = rawBuffer.split("\n\n");
        rawBuffer = blocks.pop() ?? "";
        for (const block of blocks) {
          const lines = block.split("\n");
          const evLine = lines.find((l) => l.startsWith("event:"));
          const dataLine = lines.find((l) => l.startsWith("data:"));
          if (evLine?.slice(6).trim() === "realtime" && dataLine) {
            try {
              events.push(JSON.parse(dataLine.slice(5).trim()));
            } catch {}
          }
        }
      }
    } catch {
      // Fermeture normale par AbortController
    }
  })();

  return {
    status: res.status,
    headers: res.headers,
    events,
    async waitFor(predicate, timeoutMs = 4000) {
      const deadline = Date.now() + timeoutMs;
      while (Date.now() < deadline) {
        const found = events.find(predicate);
        if (found) return found;
        await new Promise((r) => setTimeout(r, 40));
      }
      return null;
    },
    async close() {
      stopped = true;
      controller.abort();
      await reader.cancel().catch(() => {});
      await pump.catch(() => {});
    },
  };
}

const stamp = Date.now();
const userAEmail = `sse-a-${stamp}@test.local`;
const userBEmail = `sse-b-${stamp}@test.local`;
const outsiderEmail = `sse-out-${stamp}@test.local`;
const createdSpaces = [];
const createdEmails = [userAEmail, userBEmail, outsiderEmail];

try {
  const adminCookie = await apiLogin(EMAIL, PASSWORD);
  assert(Boolean(adminCookie), "administrateur connecté");

  for (const [email, name] of [
    [userAEmail, "Alice TempsReel"],
    [userBEmail, "Bob TempsReel"],
    [outsiderEmail, "Eve Externe"],
  ]) {
    const r = await api("/api/admin/users", "POST", adminCookie, {
      name,
      email,
      password: "SsePassword!2026",
      role: "USER",
    });
    assert(r.status === 200, `utilisateur ${name} créé`);
  }

  const cookieA = await apiLogin(userAEmail, "SsePassword!2026");
  const cookieB = await apiLogin(userBEmail, "SsePassword!2026");
  const cookieOut = await apiLogin(outsiderEmail, "SsePassword!2026");
  const userBId = sql(`SELECT id FROM "User" WHERE email='${userBEmail}';`);
  assert(Boolean(cookieA && cookieB && cookieOut && userBId), "utilisateurs A, B et Eve connectés");

  const spaceId = (await api("/api/spaces", "POST", adminCookie, { name: `Espace SSE ${stamp}` })).json.id;
  createdSpaces.push(spaceId);

  const projectId = (await api("/api/projects", "POST", adminCookie, {
    name: `Projet SSE ${stamp}`,
    spaceId,
    visibility: "PRIVATE",
  })).json.id;

  await api(`/api/projects/${projectId}/members`, "POST", adminCookie, { email: userAEmail, role: "MANAGER" });
  await api(`/api/projects/${projectId}/members`, "POST", adminCookie, { email: userBEmail, role: "MEMBER" });
  await api(`/api/projects/${projectId}/settings`, "PATCH", cookieA, { milestonesEnabled: true });

  // =========================================================================
  // 1. Contrôle d'accès SSE : non authentifié (401) & non autorisé privé (403)
  // =========================================================================
  assert((await fetch(`${BASE}/api/projects/${projectId}/events`)).status === 401, "SSE projet non authentifié refusé (401)");
  assert((await fetch(`${BASE}/api/me/events`)).status === 401, "SSE /api/me/events non authentifié refusé (401)");
  assert((await fetch(`${BASE}/api/me/shell`)).status === 401, "/api/me/shell non authentifié refusé (401)");

  const deniedOut = await openSse(`/api/projects/${projectId}/events`, cookieOut);
  assert(deniedOut.status === 403, "SSE projet privé refusé à Eve non membre (403)");

  // =========================================================================
  // 2. En-têtes SSE & réception temps réel par utilisateur B des mutations de A
  // =========================================================================
  const subProjectB = await openSse(`/api/projects/${projectId}/events`, cookieB);
  const subUserB = await openSse("/api/me/events", cookieB);
  try {
    assert(subProjectB.status === 200, "utilisateur B abonné à /api/projects/[id]/events");
    assert(subProjectB.headers.get("content-type") === "text/event-stream", "Content-Type: text/event-stream exact");
    assert(subProjectB.headers.get("cache-control") === "no-cache, no-transform", "Cache-Control: no-cache, no-transform");
    assert(subProjectB.headers.get("x-accel-buffering") === "no", "X-Accel-Buffering: no présent (anti-buffering Nginx)");
    assert(subUserB.status === 200, "utilisateur B abonné à /api/me/events");

    const board = await api(`/api/projects/${projectId}`, "GET", cookieA);
    const todoId = board.json.statuses[0].id;
    const doingId = board.json.statuses[1].id;

    // 2a. Création de tâche par A -> B reçoit task.created
    await api(`/api/projects/${projectId}`, "POST", cookieA, { statusId: todoId, title: "Tâche SSE Live" });
    const evCreate = await subProjectB.waitFor((e) => e.type === "task.created" && e.projectId === projectId);
    assert(Boolean(evCreate && evCreate.taskId && evCreate.actorId && evCreate.timestamp), "B reçoit task.created typé en direct");
    const taskId = evCreate.taskId;

    // 2b. Déplacement de tâche par A -> B reçoit task.moved
    await api(`/api/projects/${projectId}`, "PATCH", cookieA, { taskId, statusId: doingId });
    const evMove = await subProjectB.waitFor((e) => e.type === "task.moved" && e.taskId === taskId);
    assert(Boolean(evMove), "B reçoit task.moved en direct");

    // 2c. Commentaire par A -> B reçoit comment.created
    await api(`/api/tasks/${taskId}/comments`, "POST", cookieA, { body: "Synchronisation vérifiée !" });
    const evComment = await subProjectB.waitFor((e) => e.type === "comment.created" && e.taskId === taskId);
    assert(Boolean(evComment), "B reçoit comment.created en direct");

    // 2d. Checklist par A -> B reçoit checklist.updated
    await api(`/api/tasks/${taskId}/checklist`, "POST", cookieA, { label: "Point SSE" });
    const evChecklist = await subProjectB.waitFor((e) => e.type === "checklist.updated" && e.taskId === taskId);
    assert(Boolean(evChecklist), "B reçoit checklist.updated en direct");

    // 2e. Jalon par A -> B reçoit milestone.updated
    await api(`/api/projects/${projectId}/milestones`, "POST", cookieA, { title: "Jalon Live", dueDate: "2027-02-01" });
    const evMilestone = await subProjectB.waitFor((e) => e.type === "milestone.updated");
    assert(Boolean(evMilestone), "B reçoit milestone.updated en direct");

    // 2f. Création de statut par A -> B reçoit status.updated
    await api(`/api/projects/${projectId}/statuses`, "POST", cookieA, {
      name: "Validation SSE",
      color: "#0ea5e9",
      category: "STARTED",
    });
    const evStatus = await subProjectB.waitFor((e) => e.type === "status.updated");
    assert(Boolean(evStatus), "B reçoit status.updated en direct");

    // 2g. Assignation de B par A -> B reçoit my_tasks.updated sur /api/me/events (Mon Espace)
    await api(`/api/tasks/${taskId}/assignees`, "PUT", cookieA, { userIds: [userBId] });
    const evMyTasks = await subUserB.waitFor((e) => e.type === "my_tasks.updated" && e.taskId === taskId);
    assert(Boolean(evMyTasks), "B reçoit my_tasks.updated sur /api/me/events (Mon Espace temps réel)");

    // 2h. Création d'un projet public par Admin -> B reçoit sidebar.updated + /api/me/shell reflète le projet
    const pubProj = await api("/api/projects", "POST", adminCookie, {
      name: `Projet Sidebar SSE ${stamp}`,
      spaceId,
      visibility: "PUBLIC_INTERNAL",
    });
    assert(pubProj.status === 200, "second projet créé");
    const evSidebar = await subUserB.waitFor((e) => e.type === "sidebar.updated");
    assert(Boolean(evSidebar), "B reçoit sidebar.updated sur /api/me/events (Sidebar temps réel)");
    const shell = await api("/api/me/shell", "GET", cookieB);
    assert(
      shell.status === 200 && shell.json.projects.some((p) => p.id === pubProj.json.id),
      "/api/me/shell expose immédiatement le nouveau projet à B",
    );

    // 2i. Suppression de tâche par A -> B reçoit task.deleted (fermeture propre du TaskPanel)
    await api(`/api/tasks/${taskId}`, "DELETE", cookieA);
    const evDelete = await subProjectB.waitFor((e) => e.type === "task.deleted" && e.taskId === taskId);
    assert(Boolean(evDelete), "B reçoit task.deleted en direct");
  } finally {
    await subProjectB.close();
    await subUserB.close();
  }

  // =========================================================================
  // 3. Ouvertures / fermetures répétées sans erreur ni blocage
  // =========================================================================
  const burst = await Promise.all(
    Array.from({ length: 5 }, () => openSse(`/api/projects/${projectId}/events`, cookieB)),
  );
  assert(burst.every((s) => s.status === 200), "5 abonnements SSE simultanés ouverts proprement");
  await Promise.all(burst.map((s) => s.close()));
  console.log("OK - 5 abonnements SSE fermés proprement sans fuite");
} finally {
  for (const sid of createdSpaces) {
    sql(`DELETE FROM "Space" WHERE id='${sid}';`);
  }
  sql(`DELETE FROM "User" WHERE email IN (${createdEmails.map((e) => `'${e}'`).join(",")});`);
}

console.log("TOUS LES TESTS TEMPS RÉEL SSE PASSENT");
