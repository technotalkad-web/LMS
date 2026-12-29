// scripts/migration-rehearsal/one-pass-oracle.mjs — the proof that the two
// scoring views of 0122_scoring_one_pass.sql answer the rows 0107's bodies
// answer (ADR 0024 step 9). Used by run.mjs (the steps `rows`, `plant` and
// `oracle`; README.md in this folder).
//
// The oracle is 0107's own text: the four statements are read from
// 0107_learning_contexts.sql when the step runs and created in a schema of
// their own, never retyped here. Everything the oracle step does happens in
// one transaction that is rolled back.
import fs from "node:fs";
import path from "node:path";

export const SCORING_VIEWS = ["v_context_attempt_scoring", "v_course_attempt_scoring"];
const SUMMARY_VIEWS = ["v_context_attempt_summary", "v_course_attempt_summary"];
const COMPARED = [...SCORING_VIEWS, ...SUMMARY_VIEWS];
/** Every relation whose rows the `rows` step hashes: the four views and the two path views that read them. */
const HASHED = [...COMPARED, "v_path_step_status", "v_path_progress"];

const read = (file) => fs.readFileSync(file, "utf8").replace(/\r\n/g, "\n");

/** The `create or replace view public.<name> ...;` statement of a migration's text; it must occur once. */
export function viewStatement(sql, name) {
  const head = `create or replace view public.${name} with`;
  const parts = sql.split(head);
  if (parts.length !== 2) throw new Error(`${name}: ${parts.length - 1} create statements found, not 1`);
  // the first ; that stands in no comment and no string
  const code = parts[1].replace(/--[^\n]*|'(?:[^']|'')*'/g, (t) => " ".repeat(t.length));
  const end = code.indexOf(";");
  if (end < 0) throw new Error(`${name}: the statement has no end`);
  return head + parts[1].slice(0, end + 1);
}

/** Replaces a text that must occur exactly once. */
export function replaceOnce(text, from, to, what) {
  const n = text.split(from).length - 1;
  if (n !== 1) throw new Error(`${what}: the text to replace occurs ${n} times, not once`);
  return text.replace(from, () => to);
}

/** The faults planted in 0122's bodies. `clamp`: whether the fault can show under 0103's clamp (one attempt, the first). */
export const FAULTS = [
  { name: "the last base row in place of the first", from: "e.base_no\n         ) = 1)", to: "e.base_no desc\n         ) = 1)", clamp: false },
  { name: "a base row stays a candidate beside a retake", from: "or (not s.has_retake and not s.is_retake", to: "or (not s.is_retake", clamp: true },
  { name: "a null score ranks as 0", from: "-coalesce(e.score, -1)", to: "-coalesce(e.score, 0)", clamp: false },
  { name: "the candidates are not ranked first", from: "order by (not e.is_candidate),\n", to: "order by\n", clamp: true },
];

// --- the rows step -----------------------------------------------------------
export async function hashRows(db) {
  const out = {};
  for (const v of HASHED) {
    const r = await db.query(
      `select count(*)::int as n, coalesce(md5(string_agg(j, '|' order by j)), '') as h from (select to_jsonb(x)::text as j from public.${v} x) q`,
    );
    out[v] = r.rows[0];
  }
  return out;
}

// --- the random rows -----------------------------------------------------------
// mulberry32: a fixed seed gives the same rows on every machine
function random(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** One policy per course: first, best and latest with a window of 1 to 3, nth with a window of 1 to 3 and a number of 1 to 4 or null. */
export function policies() {
  const out = [];
  for (const max of [1, 2, 3]) {
    for (const basis of ["first", "best", "latest"]) out.push({ max, basis, nth: null });
    for (const nth of [1, 2, 3, 4, null]) out.push({ max, basis: "nth", nth });
  }
  return out;
}

const LEARNERS = 20;
function world(seed) {
  const rnd = random(seed);
  const int = (n) => Math.floor(rnd() * n);
  const pick = (list) => list[int(list.length)];
  const uuid = () => {
    let h = "";
    while (h.length < 32) h += Math.floor(rnd() * 65536).toString(16).padStart(4, "0");
    return `${h.slice(0, 8)}-${h.slice(8, 12)}-4${h.slice(13, 16)}-8${h.slice(17, 20)}-${h.slice(20, 32)}`;
  };
  const org = uuid();
  const learners = Array.from({ length: LEARNERS }, uuid);
  const courses = policies().map((p, i) => ({ id: uuid(), n: i + 1, package: uuid(), versions: [uuid(), uuid()], day: uuid(), ...p }));
  const paths = [uuid(), uuid()];
  const program = uuid();
  const journeyVersion = uuid();
  const enrolment = new Map(learners.map((l) => [l, uuid()]));
  const attempts = [];
  const requests = [];
  const T0 = Date.UTC(2026, 0, 1);

  for (const user of learners) {
    for (const course of courses) {
      let pending = false; // one open request a learner and course (0083)
      const contexts = [
        { kind: "individual" },
        { kind: "path", path: paths[0] },
        { kind: "path", path: paths[1] },
        { kind: "journey", enrolment: enrolment.get(user), day: course.n, dayId: course.day },
        { kind: "preview" },
      ];
      for (const c of contexts) {
        // few distinct moments a group, so equal timestamps are common
        const moments = Array.from({ length: 1 + int(5) }, () => T0 + int(300 * 86400) * 1000);
        // a third of the groups hold null and 0 only, a third two scores only: the
        // ties and the null that `best` has to settle
        const scores = pick([[null, 0], [0.5, 0.8], [null, null, 0, 0, 0.5, 0.5, 0.8, 1, int(101) / 100]]);
        const row = (over) => {
          const started = pick(moments);
          attempts.push({
            id: uuid(), user_id: user, version_id: pick(course.versions), kind: c.kind, path_id: c.path ?? null,
            enrolment_id: c.enrolment ?? null, day: c.day ?? null, day_id: c.dayId ?? null, status: "completed",
            completion: "completed", success: pick(["passed", "failed", "unknown"]),
            score: pick(scores),
            started_at: new Date(started).toISOString(),
            completed_at: rnd() < 0.2 ? null : new Date(Math.max(started, pick(moments))).toISOString(),
            is_revision: false, ...over,
          });
          return attempts[attempts.length - 1];
        };
        // the first two learners hold the two cases only `best` decides, in
        // every course whose window holds two rows: a null before a 0, and a tie
        const who = learners.indexOf(user);
        if (course.basis === "best" && course.max > 1 && c.kind !== "preview" && who < 2) {
          for (const [i, score] of (who === 0 ? [null, 0] : [0.5, 0.5]).entries()) {
            const at = new Date(T0 + i * 86400000).toISOString();
            row({ score, started_at: at, completed_at: at });
          }
          continue;
        }
        const rows = [];
        const size = int(7);
        for (let i = 0; i < size; i += 1) {
          rows.push(rnd() < 0.12 ? row({ completion: "in_progress", success: "passed", status: "passed" }) : row({}));
        }
        // rows the rule leaves out
        if (rnd() < 0.25 && c.kind !== "preview") rows.push(row({ is_revision: true }));
        if (rnd() < 0.25) rows.push(row({ status: "abandoned" }));
        if (rnd() < 0.2) row({ status: "in_progress", completion: "in_progress", success: "unknown", score: null, completed_at: null });
        // 0 to 3 used grants a group, and requests that are not approved
        const grants = Math.min(rows.length, pick([0, 0, 0, 1, 1, 2, 3]));
        const order = rows.map((r) => [rnd(), r]).sort((x, y) => x[0] - y[0]).map((x) => x[1]);
        for (const r of order.slice(0, grants)) requests.push({ id: uuid(), user_id: user, course_id: course.id, status: "approved", attempt_id: r.id });
        for (const r of order.slice(grants, grants + (rnd() < 0.3 ? 1 : 0))) {
          const status = pending || rnd() < 0.5 ? "rejected" : "pending";
          if (status === "pending") pending = true;
          requests.push({ id: uuid(), user_id: user, course_id: course.id, status, attempt_id: r.id });
        }
      }
    }
  }
  return { org, learners, courses, paths, program, journeyVersion, enrolment, attempts, requests };
}

async function load(db, w, seed) {
  const q = (sql, params) => db.query(sql, params);
  await q("insert into public.organizations (id, name, slug) values ($1, $2, $3)", [w.org, `Oracle ${seed}`, `oracle-${seed}`]);
  await q("insert into public.tenant_subscriptions (organization_id, manual_grace_period_until) values ($1, now() + interval '1 day')", [w.org]);
  await q(`insert into auth.users (id, email) select x::uuid, 'oracle-' || x from jsonb_array_elements_text($1::jsonb) x`, [JSON.stringify(w.learners)]);
  await q(`insert into public.organization_members (organization_id, user_id, role) select $2, x::uuid, 'user' from jsonb_array_elements_text($1::jsonb) x`,
    [JSON.stringify(w.learners), w.org]);
  const courses = JSON.stringify(w.courses);
  await q(`insert into public.courses (id, organization_id, title, slug) select x.id, $2, 'Oracle ' || x.n, 'oracle-${seed}-' || x.n
             from jsonb_to_recordset($1::jsonb) as x(id uuid, n int)`, [courses, w.org]);
  await q(`insert into public.course_packages (id, course_id, language, is_active) select x.package, x.id, null, true
             from jsonb_to_recordset($1::jsonb) as x(id uuid, package uuid)`, [courses]);
  await q(`insert into public.course_versions (id, course_id, package_id, version_number, manifest_type, launch_url, storage_prefix, manifest_data)
           select v.id::uuid, x.id, x.package, v.k, 'cmi5', 'index.html', 'courses/oracle-${seed}-' || x.n || '/v' || v.k || '/', '{}'
             from jsonb_to_recordset($1::jsonb) as x(id uuid, n int, package uuid, versions jsonb)
            cross join lateral jsonb_array_elements_text(x.versions) with ordinality as v(id, k)`, [courses]);
  for (const [i, p] of w.paths.entries()) {
    await q(`insert into public.learning_paths (id, organization_id, name, slug, is_active, visibility) values ($1, $2, $3, $4, true, 'private')`,
      [p, w.org, `Oracle path ${i}`, `oracle-${seed}-path-${i}`]);
    await q(`insert into public.learning_path_courses (path_id, course_id, step_number) select $2, x.id, x.n from jsonb_to_recordset($1::jsonb) as x(id uuid, n int)`, [courses, p]);
    await q(`insert into public.learning_path_assignments (path_id, organization_id, assignee_type, user_id)
             select $2, $3, 'user', x::uuid from jsonb_array_elements_text($1::jsonb) x`, [JSON.stringify(w.learners), p, w.org]);
  }
  await q("insert into public.journey_programs (id, organization_id, name, days_total) values ($1, $2, 'Oracle journey', $3)", [w.program, w.org, w.courses.length]);
  await q(`insert into public.journey_days (id, program_id, organization_id, day_number, course_id)
           select x.day, $2, $3, x.n, x.id from jsonb_to_recordset($1::jsonb) as x(id uuid, n int, day uuid)`, [courses, w.program, w.org]);
  await q(`insert into public.journey_versions (id, program_id, organization_id, version_number, name, days_total, count_sundays, completion_title, days, day_ids, day_ids_source)
           select $2, $3, $4, 1, 'Oracle journey', count(*), false, 'Oracle',
                  jsonb_agg(jsonb_build_object('day', x.n, 'course_id', x.id, 'mission_title', null) order by x.n), jsonb_object_agg(x.n::text, x.day), 'editor'
             from jsonb_to_recordset($1::jsonb) as x(id uuid, n int, day uuid)`, [courses, w.journeyVersion, w.program, w.org]);
  await q(`insert into public.journey_enrollments (id, program_id, version_id, organization_id, user_id, start_date, status)
           select x.id, $2, $3, $4, x.user_id, date '2026-01-01', 'active' from jsonb_to_recordset($1::jsonb) as x(id uuid, user_id uuid)`,
    [JSON.stringify([...w.enrolment].map(([user_id, id]) => ({ id, user_id }))), w.program, w.journeyVersion, w.org]);
  await q(`insert into public.course_attempts
             (id, course_version_id, user_id, organization_id, status, completion_status, success_status, score, started_at, completed_at, last_activity_at,
              context_kind, learning_path_id, journey_enrollment_id, journey_day, journey_day_id, is_preview, preview_kind, is_revision, launch_mode)
           select x.id, x.version_id, x.user_id, $2, x.status, x.completion, x.success, x.score, x.started_at, x.completed_at, x.started_at,
                  x.kind, x.path_id, x.enrolment_id, x.day, x.day_id, x.kind = 'preview', case when x.kind = 'preview' then 'course' end,
                  x.is_revision, case when x.is_revision then 'Review' else 'Normal' end
             from jsonb_to_recordset($1::jsonb) as x(id uuid, version_id uuid, user_id uuid, status text, completion text, success text, score numeric,
                  started_at timestamptz, completed_at timestamptz, kind text, path_id uuid, enrolment_id uuid, day int, day_id uuid, is_revision boolean)`,
    [JSON.stringify(w.attempts), w.org]);
  await q(`insert into public.attempt_requests (id, organization_id, course_id, user_id, status, decided_at, used_at, used_attempt_id)
           select x.id, $2, x.course_id, x.user_id, x.status, case when x.status <> 'pending' then now() end, now(), x.attempt_id
             from jsonb_to_recordset($1::jsonb) as x(id uuid, course_id uuid, user_id uuid, status text, attempt_id uuid)`, [JSON.stringify(w.requests), w.org]);
  await db.exec("analyze public.course_attempts; analyze public.course_versions; analyze public.attempt_requests; analyze public.courses");
}

// The classes of rows the random world must hold, each counted in the
// database, per view (the Individual rows alone for the older view), so no
// comparison passes on an empty class.
const classes = (kinds) => `
with a as (
  select ca.*, cv.course_id, coalesce(ca.completed_at, ca.started_at) as at,
         (ca.completion_status = 'completed' or ca.success_status = 'passed') as done,
         (select count(*) from public.attempt_requests r where r.used_attempt_id = ca.id and r.status = 'approved') as grants
    from public.course_attempts ca join public.course_versions cv on cv.id = ca.course_version_id
   where ca.organization_id = $1 and ca.context_kind in (${kinds})
), counted as (
  select *, not is_revision and context_kind <> 'preview' and status <> 'abandoned' and done as counts from a
), g as (
  select course_id, user_id, context_key, context_kind, count(*) filter (where counts) as n,
         count(*) filter (where counts and grants > 0) as retakes,
         count(*) filter (where counts and grants = 0) as base,
         count(*) filter (where counts and at is not null) - count(distinct at) filter (where counts) as same_moment,
         count(*) filter (where counts and score is not null) - count(distinct score) filter (where counts) as same_score
    from counted group by 1, 2, 3, 4
)
select
  (select count(*) from a) as "attempts",
  ${[0, 1, 2, 3, 4, 5, 6].map((n) => `(select count(*) from g where n = ${n}) as "groups of ${n}"`).join(",\n  ")},
  (select min(coalesce(h.n, 0)) from unnest(array[${kinds}]) k(kind) cross join generate_series(0, 6) z(n0)
     left join (select context_kind, n as size, count(*) as n from g group by 1, 2) h on h.context_kind = k.kind and h.size = z.n0
    where k.kind <> 'preview') as "fewest groups of one size in one kind",
  (select count(*) from counted where is_revision and done) as "revision rows",
  (select count(*) from counted where status = 'abandoned' and done) as "abandoned completed rows",
  (select count(*) from counted where counts and completion_status <> 'completed') as "passed without completed",
  (select count(*) from counted where counts and completed_at is null) as "no completed_at",
  (select count(*) from g where same_moment > 0) as "groups with equal moments",
  (select count(*) from counted where counts and score is null) as "null scores",
  (select count(*) from counted where counts and score = 0) as "zero scores",
  (select count(*) from g where same_score > 0) as "groups with equal scores",
  ${[0, 1, 2, 3].map((n) => `(select count(*) from g where n > 0 and retakes = ${n}) as "groups with ${n} used grants"`).join(",\n  ")},
  (select count(*) from g where retakes > 0 and base > 0) as "groups with a retake and a base row",
  (select count(*) from public.attempt_requests r join counted c on c.id = r.used_attempt_id where c.counts and r.status <> 'approved') as "grants not approved"`;

const differing = (a, b) => `select count(*)::int as n from (
  (select * from ${a} except all select * from ${b}) union all (select * from ${b} except all select * from ${a})) d`;

// --- the plan ----------------------------------------------------------------
// The scan of course_attempts inside the scoring subquery is the one whose
// filter reads completion_status and success_status = 'passed' (the summary's
// own scan does not); the keys must stand on that node or on its index scan.
export function scoringScans(plan) {
  const out = [];
  const conds = (n) => [n["Index Cond"], n["Recheck Cond"], n.Filter, ...(n.Plans ?? []).filter((p) => p["Node Type"].startsWith("Bitmap")).map(conds)].filter(Boolean).join(" ");
  const walk = (n) => {
    if (n["Relation Name"] === "course_attempts" && /completion_status = 'completed'.*success_status = 'passed'/.test(n.Filter ?? "")) out.push(conds(n));
    for (const p of n.Plans ?? []) walk(p);
  };
  walk(plan);
  return out;
}
export async function explain(db, sql) {
  const r = await db.query(`explain (costs off, format json) ${sql}`);
  const v = r.rows[0]["QUERY PLAN"];
  return (typeof v === "string" ? JSON.parse(v) : v)[0].Plan;
}

async function checkPlans(db, check, label, w) {
  const a = w.attempts.find((x) => x.kind === "path" && x.status === "completed" && !x.is_revision);
  const course = w.courses.find((c) => c.versions.includes(a.version_id)).id;
  const key = `path:${a.path_id}`;
  const one = (schema, u, c, k) =>
    `select official_attempt_id from ${schema}.v_context_attempt_scoring where user_id = ${u} and course_id = ${c} and context_key = ${k}`;
  const lit = (x) => `'${x}'`;
  const has = (scans, ...keys) => scans.length > 0 && scans.every((s) => keys.every((k) => s.includes(k)));
  const now = scoringScans(await explain(db, one("public", lit(a.user_id), lit(course), lit(key))));
  const before = scoringScans(await explain(db, one("oracle", lit(a.user_id), lit(course), lit(key))));
  check(has(now, `user_id = '${a.user_id}'`, `context_key = '${key}'`),
    `${label}: one context: the learner and the context stand on the scan of course_attempts inside the scoring subquery (${now.length} scan)`);
  check(before.length > 0 && before.every((s) => !s.includes(a.user_id)),
    `${label}: the control: 0107's body scans every attempt for the same read (${before.length} scan)`);
  // the form official_attempt_in_context uses: parameters, not constants
  await db.exec(`prepare oracle_one(uuid, uuid, text) as ${one("public", "$1", "$2", "$3")}; set local plan_cache_mode = force_generic_plan`);
  const generic = scoringScans(await explain(db, `execute oracle_one(${lit(a.user_id)}, ${lit(course)}, ${lit(key)})`));
  await db.exec("deallocate oracle_one; set local plan_cache_mode = auto");
  check(has(generic, "user_id = $1", "context_key = $3"), `${label}: the same with parameters in place of constants`);
  const path = scoringScans(await explain(db, `select * from public.v_path_step_status where path_id = ${lit(a.path_id)} and user_id = ${lit(a.user_id)}`));
  check(has(path, `user_id = '${a.user_id}'`), `${label}: one path and learner of v_path_step_status: the learner stands on that scan (${path.length} scan)`);
}

// --- the oracle step -------------------------------------------------------------
/**
 * For each seed: 0107's four statements in schema `oracle`, the random rows,
 * then both bodies compared `except all` both ways under 0103's clamp and,
 * in a savepoint, with effective_attempt_policy giving each course a policy
 * of its own; the planted faults, each of which the comparison must show;
 * and the plans. `s`: { seeds, file } with file = the migration under test.
 */
export async function runOracle(db, s, { migrations, check, info }) {
  const body = (n) => {
    const f = fs.readdirSync(migrations).find((x) => x.startsWith(`${n}_`));
    if (!f) throw new Error(`migration ${n} is missing`);
    return read(path.join(migrations, f));
  };
  const old = body("0107");
  const now = body(s.file);
  const toSchema = (sql, schema) => sql.replace(/public\.(v_(?:context|course)_attempt_(?:scoring|summary))\b/g, `${schema}.$1`);
  for (const seed of s.seeds) {
    const w = world(seed);
    const label = `oracle seed ${seed}`;
    await db.exec("begin");
    try {
      await db.exec("create schema oracle; create schema planted");
      for (const v of ["v_context_attempt_scoring", "v_context_attempt_summary", "v_course_attempt_scoring", "v_course_attempt_summary"]) {
        await db.exec(toSchema(viewStatement(old, v), "oracle"));
      }
      await load(db, w, seed);

      for (const [view, kinds] of [["v_context_attempt_scoring", "'individual', 'path', 'journey', 'preview'"], ["v_course_attempt_scoring", "'individual'"]]) {
        const c = (await db.query(classes(kinds), [w.org])).rows[0];
        const empty = Object.entries(c).filter(([, n]) => Number(n) === 0).map(([k]) => k);
        const enough = view === "v_course_attempt_scoring" || Number(c.attempts) >= 5000;
        check(empty.length === 0 && enough, `${label}: every class of rows for ${view} is there (${Object.keys(c).length} counters above 0, ${c.attempts} attempts)` +
          `${empty.length ? `: EMPTY ${empty.join(", ")}` : ""}`);
        info(Object.entries(c).map(([k, n]) => `${k} ${n}`).join(", "));
      }
      const kinds = (await db.query("select count(distinct context_kind)::int as n from public.course_attempts where organization_id = $1", [w.org])).rows[0].n;
      check(kinds === 4, `${label}: all four context kinds hold rows (${kinds})`);

      const compare = async (when) => {
        for (const v of COMPARED) {
          const n = (await db.query(differing(`oracle.${v}`, `public.${v}`))).rows[0].n;
          const rows = (await db.query(`select count(*)::int as n from public.${v}`)).rows[0].n;
          check(n === 0 && rows > 0, `${label}, ${when}: ${v} answers 0107's rows (${rows} rows, ${n} differing)`);
        }
      };
      const plant = async (when, swapped) => {
        for (const f of FAULTS) {
          for (const v of SCORING_VIEWS) {
            await db.exec(toSchema(replaceOnce(viewStatement(now, v), f.from, f.to, `${v}, ${f.name}`), "planted"));
            const n = (await db.query(differing(`oracle.${v}`, `planted.${v}`))).rows[0].n;
            const shows = swapped || f.clamp;
            check(shows ? n > 0 : n === 0, `${label}, ${when}: planted in ${v}: ${f.name}: ${shows ? "shown" : "cannot show"} (${n} differing)`);
          }
        }
      };
      await compare("the clamp");
      await plant("the clamp", false);
      await checkPlans(db, check, label, w);

      await db.exec("savepoint policy");
      await db.exec(`create temporary table oracle_policy (course_id uuid primary key, max int not null, basis text not null, nth int) on commit drop`);
      await db.query(`insert into oracle_policy select x.id, x.max, x.basis, x.nth from jsonb_to_recordset($1::jsonb) as x(id uuid, max int, basis text, nth int)`,
        [JSON.stringify(w.courses)]);
      await db.exec(`create or replace function public.effective_attempt_policy(p_course_id uuid)
        returns table (max_scored_attempts integer, official_basis text, official_attempt_number integer, retain_first_attempt boolean,
                       after_limit text, source text, source_id uuid)
        language sql stable security definer set search_path = public as $$
          select coalesce(o.max, 1), coalesce(o.basis, 'first'), o.nth, true, 'practice'::text, 'default'::text, null::uuid
            from (values (1)) one(n) left join pg_temp.oracle_policy o on o.course_id = p_course_id $$`);
      const seen = (await db.query(`select s.official_basis as b, s.max_scored_attempts as m, s.official_attempt_number as nth, count(*)::int as n,
             count(*) filter (where s.official_attempt_id is null)::int as none
        from public.v_course_attempt_scoring s join oracle_policy o on o.course_id = s.course_id group by 1, 2, 3`)).rows;
      const none = seen.filter((x) => x.none > 0 && x.b === "nth").length;
      check(seen.length === policies().length && none > 0,
        `${label}: every policy holds Individual rows (${seen.length} of ${policies().length} policies, the fewest ${Math.min(...seen.map((x) => x.n))}); ${none} nth policies with no official attempt somewhere`);
      await compare("a policy per course");
      await plant("a policy per course", true);
      await db.exec("rollback to savepoint policy");
    } catch (e) {
      check(false, `${label}: ${e?.code ?? ""} ${String(e?.message ?? e).split("\n")[0]}`);
    } finally {
      await db.exec("rollback");
    }
  }
}
