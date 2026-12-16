/**
 * Test d'intégration HTTP : suppression d'un statut avec tâches rattachées.
 * Exécution : node tests/integration/status-deletion.mjs (container Docker démarré).
 */
const BASE = process.env.APP_URL || "http://localhost:3000";
const EMAIL = process.env.ADMIN_EMAIL || "admin@example.com";
const PASSWORD = process.env.ADMIN_PASSWORD || "ChangeMe123!";

const sql = (statement) => [
  "docker", "compose", "exec", "-T", "db", "psql", "-U", "app", "-d", "gestion", "-tAc", statement,
];
const { execFileSync } = await import("node:child_process");
const runSql = (s) => execFileSync(sql(s)[0], sql(s).slice(1), { encoding: "utf8" }).trim();

function assert(cond, message) {
  if (!cond) throw new Error(message);
  console.log("OK -", message);
}

// Login via Server Action.
const html = await (await fetch(`${BASE}/login`)).text();
const action = html.match(/\$ACTION_ID_([a-f0-9]+)/)?.[1];
assert(!!action, "action de connexion trouvée");
const fd = new FormData();
fd.set(`$ACTION_ID_${action}`, "");
fd.set("email", EMAIL);
fd.set("password", PASSWORD);
const login = await fetch(`${BASE}/login`, { method: "POST", headers: { Origin: BASE }, body: fd, redirect: "manual" });
const cookie = login.headers.get("set-cookie")?.split(";")[0];
assert(!!cookie, "session obtenue");

// Projet + statuts + tâche de test directement en base (setup).
const space = runSql('SELECT id FROM "Space" LIMIT 1;');
const admin = runSql(`SELECT id FROM "User" WHERE email='${EMAIL}';`);
const pid = "intstatus1";
const s1 = "intstatus-a";
const s2 = "intstatus-b";
const tid = "inttask1";
runSql(`DELETE FROM "Task" WHERE id='${tid}'; DELETE FROM "Status" WHERE id IN ('${s1}','${s2}'); DELETE FROM "Project" WHERE id='${pid}';`);
runSql(`INSERT INTO "Project"(id,"spaceId",name,visibility,"isTemplate","epicsEnabled","timeEnabled","fieldsEnabled","depsEnabled","taskSeq") VALUES ('${pid}','${space}','Test suppression statut','PRIVATE',false,false,false,false,false,1);`);
runSql(`INSERT INTO "Status"(id,"projectId",name,color,category,position) VALUES ('${s1}','${pid}','À faire','#64748b','UNSTARTED',0),('${s2}','${pid}','Terminé','#10b981','COMPLETED',1);`);
runSql(`INSERT INTO "Task"(id,"projectId",number,"statusId","ownerId",title,description,priority,rank,"createdAt","updatedAt") VALUES ('${tid}','${pid}',1,'${s1}','${admin}','Tâche test','', 'NONE','a0', now(), now());`);

const del = (statusId, body) => fetch(`${BASE}/api/projects/${pid}/statuses/${statusId}`, {
  method: "DELETE",
  headers: { "Content-Type": "application/json", Origin: BASE, Cookie: cookie },
  body: JSON.stringify(body),
});

// 1. Sans cible -> 409 et tâche conservée.
let r = await del(s1, {});
assert(r.status === 409, `suppression sans cible refusée (${r.status})`);
assert(runSql(`SELECT count(*) FROM "Task" WHERE id='${tid}';`) === "1", "tâche conservée après refus");

// 2. Cible invalide (autre projet) -> 400.
r = await del(s1, { targetStatusId: "inexistant" });
assert(r.status === 400, `cible invalide refusée (${r.status})`);

// 3. Avec cible valide -> 200, tâche réaffectée, statut supprimé, cascade non déclenchée.
r = await del(s1, { targetStatusId: s2 });
assert(r.status === 200, `suppression avec réaffectation réussie (${r.status})`);
assert(runSql(`SELECT "statusId" FROM "Task" WHERE id='${tid}';`) === s2, "tâche réaffectée au statut cible");
assert(runSql(`SELECT count(*) FROM "Status" WHERE id='${s1}';`) === "0", "statut source supprimé");

// 4. Dernier statut restant ne peut pas être supprimé.
r = await del(s2, { targetStatusId: s2 });
assert(r.status === 409, `dernier statut protégé (${r.status})`);

// Nettoyage.
runSql(`DELETE FROM "Task" WHERE id='${tid}'; DELETE FROM "Status" WHERE id='${s2}'; DELETE FROM "Project" WHERE id='${pid}';`);
console.log("TOUS LES TESTS D'INTÉGRATION PASSENT");
