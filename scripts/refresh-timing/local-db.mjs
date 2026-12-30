// scripts/refresh-timing/local-db.mjs — the throwaway database of the two
// timers (this folder and scripts/scoring-timing). ADR 0024 steps 9 and 71.
//
//   PGlite (the default): the migration rehearsal's install, in memory.
//   --server: a real Postgres on this machine that holds nothing yet, such as
//     the service container of .github/workflows/report-timing.yml. It takes
//     PGPORT and PGPASSWORD only; the host is always 127.0.0.1 and the user
//     postgres, no address or connection string is read, and a server that
//     holds any database of its own is refused. PG_CLIENT_DIR names the
//     folder where the `pg` client is installed (outside the repository).
//
// Nothing is installed here, no .env file is read and no hosted database can
// be reached.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath, pathToFileURL } from "node:url";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const EXPECTATIONS = path.resolve(HERE, "..", "migration-rehearsal", "expectations.json");
const PGLITE_VERSION = JSON.parse(fs.readFileSync(EXPECTATIONS, "utf8")).pglite;
const HOST = "127.0.0.1";
const DATABASE = "lms_timing";
/** The roles the rehearsal's shim creates; a role belongs to the server, so it goes with the database. */
export const SHIM_ROLES = ["anon", "authenticated", "service_role", "authenticator", "supabase_admin", "dashboard_user"];
/** Every database of a server that holds nothing yet. */
const FRESH = new Set(["postgres", "template0", "template1", DATABASE]);

/** Why this server may not be used, or null. `names` = its databases, `address` = the address it answered from, `hosted` = its postgres database holds the schema auth. */
export function refusal(names, address, hosted) {
  if (hosted) return "its database postgres holds the schema auth, as a hosted project's does";
  if (address !== null && !/^(127\.\d+\.\d+\.\d+|::1|172\.(1[6-9]|2\d|3[01])\.\d+\.\d+)(\/\d+)?$/.test(address)) {
    return `the server answers from ${address}, which is neither this machine nor its container network`;
  }
  const other = names.filter((n) => !FRESH.has(n));
  return other.length ? `the server holds ${other.length} database(s) of its own` : null;
}

/** The server's own just-in-time settings, printed with every result (0109 turns jit off on its own functions; the scoring timer takes a second pass with jit off for its session). */
async function jitOf(query) {
  const j = (await query("select current_setting('jit') as jit, current_setting('jit_above_cost') as cost, pg_jit_available() as available")).rows[0];
  return `jit ${j.jit}, jit_above_cost ${j.cost}, pg_jit_available ${j.available}`;
}

async function openPglite(plans) {
  const dir = process.env.PGLITE_DIR
    ? path.resolve(process.env.PGLITE_DIR)
    : path.join(os.tmpdir(), `lms-migration-rehearsal-pglite-${PGLITE_VERSION}`);
  const pkgDir = [dir, path.join(dir, "node_modules", "@electric-sql", "pglite")].find((d) => {
    try {
      const p = JSON.parse(fs.readFileSync(path.join(d, "package.json"), "utf8"));
      return p.name === "@electric-sql/pglite" && p.version === PGLITE_VERSION;
    } catch {
      return false;
    }
  });
  if (!pkgDir) throw new Error(`@electric-sql/pglite ${PGLITE_VERSION} not found under ${dir}: run the migration rehearsal once, or set PGLITE_DIR`);
  const pkg = JSON.parse(fs.readFileSync(path.join(pkgDir, "package.json"), "utf8"));
  const dot = pkg.exports?.["."];
  const entry = (typeof dot === "string" ? dot : dot?.import?.default ?? dot?.import) ?? pkg.module ?? pkg.main;
  const { PGlite } = await import(pathToFileURL(path.join(pkgDir, entry)).href);
  // auto_explain comes with PGlite; it is loaded for --plans of the scoring timer only
  const extensions = plans ? { auto_explain: (await import(pathToFileURL(path.join(pkgDir, "dist", "contrib", "auto_explain.js")).href)).auto_explain } : {};
  const db = await PGlite.create({ extensions });
  const heard = { onNotice: (n) => listener?.(n.message) };
  let listener = null;
  const version = (await db.query("show server_version")).rows[0].server_version;
  return {
    version,
    engine: `PGlite ${PGLITE_VERSION} (Postgres ${version}; ${await jitOf((sql) => db.query(sql))})`,
    exec: (sql) => db.exec(sql, heard),
    query: (sql, params) => db.query(sql, params, heard),
    onNotice: (fn) => { listener = fn; },
    close: () => db.close(),
  };
}

async function openServer() {
  if (!process.env.PG_CLIENT_DIR) throw new Error("--server needs PG_CLIENT_DIR, the folder where the pg client is installed");
  const pg = createRequire(path.join(path.resolve(process.env.PG_CLIENT_DIR), "index.js"))("pg");
  const connect = async (database) => {
    const c = new pg.Client({
      host: HOST, port: Number(process.env.PGPORT ?? 5432), user: "postgres", password: process.env.PGPASSWORD ?? "",
      database, ssl: false, statement_timeout: 0,
    });
    await c.connect();
    return c;
  };
  const drop = async (admin) => {
    await admin.query(`drop database if exists ${DATABASE}`);
    for (const r of SHIM_ROLES) await admin.query(`drop role if exists ${r}`);
  };
  const admin = await connect("postgres");
  const names = (await admin.query("select datname from pg_database")).rows.map((r) => r.datname);
  const address = (await admin.query("select inet_server_addr()::text as a")).rows[0].a;
  const hosted = (await admin.query("select to_regnamespace('auth') is not null as h")).rows[0].h;
  const why = refusal(names, address, hosted);
  if (why) {
    await admin.end();
    throw new Error(`refused: ${why}`);
  }
  await drop(admin);
  await admin.query(`create database ${DATABASE} template template0`);
  const db = await connect(DATABASE);
  const version = (await db.query("show server_version")).rows[0].server_version;
  return {
    version,
    engine: `Postgres ${version} (a server on this machine; ${await jitOf((sql) => db.query(sql))})`,
    exec: (sql) => db.query(sql),
    query: (sql, params) => db.query(sql, params),
    onNotice: (fn) => { db.removeAllListeners("notice"); if (fn) db.on("notice", (n) => fn(n.message)); },
    close: async () => {
      await db.end();
      await drop(admin);
      await admin.end();
    },
  };
}

/** One empty database: {version, engine, exec(sql), query(sql, params), onNotice(fn(text)), close()}. `plans`: auto_explain can be loaded (a server has it already). */
export const openDatabase = ({ server = false, plans = false } = {}) => (server ? openServer() : openPglite(plans));
