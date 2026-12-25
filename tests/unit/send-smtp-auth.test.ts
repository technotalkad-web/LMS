/**
 * The bearer check of the send-smtp Edge Function
 * (supabase/functions/send-smtp/index.ts).
 *
 * The function file cannot be imported (a URL import, a top-level
 * Deno.serve), so its text is read, transpiled and evaluated here:
 *   - cases 1 to 11 and 13 run the text between AUTH-BLOCK-START and
 *     AUTH-BLOCK-END on its own, a fresh copy per case (it keeps the state of
 *     the "refused" line's limit);
 *   - case 12 scans the source of the whole file, and planted sources prove
 *     each rule of the scan fires;
 *   - the last part runs the whole file with a stand-in for Deno and for the
 *     SMTP client, and reads the statuses the handler answers.
 *
 * The keys are made here from a type word and a repeated letter. No network.
 *
 * Run:  npx tsx tests/unit/send-smtp-auth.test.ts   (or npm run test:unit)
 */
import fs from "node:fs";
import path from "node:path";
import ts from "typescript";
import { captureLogs, eq, finish } from "./mail-world";

const FILE = path.resolve(__dirname, "..", "..", "supabase", "functions", "send-smtp", "index.ts");
// The working copy may have CRLF line ends (Windows) or LF (CI).
const SOURCE = fs.readFileSync(FILE, "utf8").replace(/\r\n/g, "\n");

const START = "// AUTH-BLOCK-START\n";
const END = "// AUTH-BLOCK-END\n";
const BLOCK = SOURCE.slice(SOURCE.indexOf(START) + START.length, SOURCE.indexOf(END));

const secret = (letter: string) => ["sb", "secret", letter.repeat(31)].join("_");
const K1 = secret("a");
const K2 = secret("b");
const K3 = secret("c");
const PUBLISHABLE = ["sb", "publishable", "d".repeat(31)].join("_");
const JWT_SHAPED = "ey" + "J" + "x".repeat(60) + "." + "y".repeat(60);

type Result = { outcome: "ok" | "refused" | "unconfigured"; line: string | null };
type Check = (authorization: string | null, dictionary: string | undefined, serviceVar: string | undefined, nowMs: number) => Promise<Result>;

function transpile(src: string): { js: string; errors: number } {
  const out = ts.transpileModule(src, {
    reportDiagnostics: true,
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS },
  });
  return { js: out.outputText, errors: out.diagnostics?.length ?? 0 };
}

/** A fresh copy of the block, with its own state. */
function freshCheck(): Check {
  return new Function(`${transpile(BLOCK).js}\nreturn checkAuthorization;`)() as Check;
}

/** One request on a fresh copy: the outcome and the line. */
async function ask(bearer: string, dictionary: string | undefined, serviceVar: string | undefined): Promise<{ outcome: string; line: string }> {
  const r = await freshCheck()(`Bearer ${bearer}`, dictionary, serviceVar, 0);
  return { outcome: r.outcome, line: r.line ?? "(held)" };
}
const outcomes = async (bearers: string[], dictionary: string | undefined, serviceVar: string | undefined) =>
  Promise.all(bearers.map(async (b) => (await ask(b, dictionary, serviceVar)).outcome));

// ---- the scan of case 12 ---------------------------------------------------

/** Names that hold a key or the raw header in the function file. */
const KEY_NAMES = new Set(["authorization", "header", "bearer", "serviceVar", "rawServiceVar", "rawDictionary", "dictionary", "value", "keys", "key", "slots", "slot", "digest", "presentedDigest"]);

function isLiteral(n: ts.Expression): boolean {
  return ts.isStringLiteral(n) || ts.isNumericLiteral(n) || n.kind === ts.SyntaxKind.NullKeyword || n.kind === ts.SyntaxKind.TrueKeyword ||
    n.kind === ts.SyntaxKind.FalseKeyword || (ts.isIdentifier(n) && n.text === "undefined");
}

/** Each finding as one line of text; an empty list is a clean file. */
function scan(src: string): string[] {
  const sf = ts.createSourceFile("index.ts", src, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);
  const out: string[] = [];
  const EQUALITY = new Set([ts.SyntaxKind.EqualsEqualsEqualsToken, ts.SyntaxKind.ExclamationEqualsEqualsToken, ts.SyntaxKind.EqualsEqualsToken, ts.SyntaxKind.ExclamationEqualsToken]);
  let handler: ts.Node | null = null;
  const findHandler = (n: ts.Node) => {
    if (ts.isCallExpression(n) && n.expression.getText(sf) === "Deno.serve") handler = n.arguments[0];
    ts.forEachChild(n, findHandler);
  };
  findHandler(sf);
  const inside = (n: ts.Node, parent: ts.Node | null): boolean => (!parent ? false : n === parent || (!!n.parent && inside(n.parent, parent)));
  const visit = (n: ts.Node) => {
    // Two values are never compared with an equality operator: one side is a literal, always.
    if (ts.isBinaryExpression(n) && EQUALITY.has(n.operatorToken.kind) && !isLiteral(n.left) && !isLiteral(n.right)) out.push(`compared by operator: ${n.getText(sf)}`);
    if (ts.isStringLiteralLike(n) && n.text === "default") out.push("a \"default\" literal");
    if (ts.isPropertyAccessExpression(n) && n.name.text === "default") out.push("a .default access");
    if (ts.isCallExpression(n) && n.expression.getText(sf) === "Deno.env.get" && !inside(n, handler)) out.push(`read outside the handler: ${n.getText(sf)}`);
    if (ts.isCallExpression(n) && /^console\./.test(n.expression.getText(sf))) {
      const names = (m: ts.Node): void => {
        if (ts.isIdentifier(m) && KEY_NAMES.has(m.text)) out.push(`logged: ${m.text}`);
        ts.forEachChild(m, names);
      };
      n.arguments.forEach(names);
    }
    ts.forEachChild(n, visit);
  };
  visit(sf);
  return out;
}

// ---- the whole file, with stand-ins ----------------------------------------

type Handler = (req: Request) => Promise<Response>;

/** The handler of the file as it is, its one import replaced by a client that records sends. */
function loadHandler(env: Record<string, string | undefined>, sent: unknown[]): Handler {
  const importLine = /^import \{ SMTPClient \} from "[^"]+";$/m;
  if (!importLine.test(SOURCE)) throw new Error("the import line of the function file was not found");
  let handler: Handler | null = null;
  const deno = { env: { get: (name: string) => env[name] }, serve: (h: Handler) => { handler = h; } };
  class SMTPClient {
    async send(mail: unknown) { sent.push(mail); }
    async close() {}
  }
  const events = { addEventListener() {} };
  new Function("Deno", "SMTPClient", "globalThis", transpile(SOURCE.replace(importLine, "")).js)(deno, SMTPClient, events);
  if (!handler) throw new Error("the function file did not call Deno.serve");
  return handler;
}

async function main() {
  console.log("\nthe block and the file");
  eq("the markers are there once each, in order", [SOURCE.split(START).length, SOURCE.split(END).length, SOURCE.indexOf(START) < SOURCE.indexOf(END)], [2, 2, true]);
  eq("the block has no import and no Deno reference", /\bimport\b|\bDeno\b/.test(BLOCK), false);
  eq("the file and the block have no syntax error", [transpile(SOURCE).errors, transpile(BLOCK).errors], [0, 0]);

  console.log("\n1. no dictionary: the service variable alone");
  {
    const r = await ask(K1, undefined, K1);
    eq("the variable's key is accepted as service-var", [r.outcome, r.line], ["ok", "[send-smtp] auth ok slot=service-var dict=absent names=[] service_var=secret in_dict=false"]);
    eq("any other key is refused", await outcomes([K2, JWT_SHAPED, PUBLISHABLE], undefined, K1), ["refused", "refused", "refused"]);
  }

  console.log("\n2. a dictionary of two keys, the variable equal to the first");
  {
    const dict = JSON.stringify({ a: K1, b: K2 });
    const [r1, r2, r3] = [await ask(K1, dict, K1), await ask(K2, dict, K1), await ask(K3, dict, K1)];
    eq("the first is reported by its dictionary name", [r1.outcome, r1.line], ["ok", "[send-smtp] auth ok slot=key:a dict=ok names=[a,b] service_var=secret in_dict=true"]);
    eq("the second is accepted", [r2.outcome, r2.line], ["ok", "[send-smtp] auth ok slot=key:b dict=ok names=[a,b] service_var=secret in_dict=true"]);
    eq("a third is refused", r3.outcome, "refused");
    eq("without the variable both are still accepted", await outcomes([K1, K2, K3], dict, undefined), ["ok", "ok", "refused"]);
  }

  console.log("\n3. a variable of JWT shape that is not in the dictionary");
  {
    const r = await ask(JWT_SHAPED, JSON.stringify({ a: K1 }), JWT_SHAPED);
    eq("accepted as service-var", [r.outcome, r.line], ["ok", "[send-smtp] auth ok slot=service-var dict=ok names=[a] service_var=jwt in_dict=false"]);
  }

  console.log("\n4. a dictionary that cannot be used: no throw, the variable still accepted");
  for (const [what, raw, state] of [
    ["not JSON", "{not json", "unreadable"],
    ["an array", JSON.stringify([K2]), "unreadable"],
    ["a number", "7", "unreadable"],
    ["a string", JSON.stringify(K2), "unreadable"],
    ["null", "null", "unreadable"],
    ["an empty string", "", "empty"],
    ["an empty object", "{}", "empty"],
  ] as const) {
    const r = await ask(K1, raw, K1);
    eq(`${what}: ${state}`, [r.outcome, r.line], ["ok", `[send-smtp] auth ok slot=service-var dict=${state} names=[] service_var=secret in_dict=false`]);
    eq(`${what}: another key is refused`, (await ask(K2, raw, K1)).outcome, "refused");
  }

  console.log("\n5. dictionary values that are no usable key are ignored");
  {
    const short = secret("e").slice(0, 31);
    const dict = JSON.stringify({ n: 12345, o: { key: K2 }, l: [K2], z: null, t: true, e: "", s: short, good: K3 });
    eq("never matched", await outcomes(["12345", K2, "null", "true", "", short, "[object Object]"], dict, K1), Array(7).fill("refused"));
    const r = await ask(K3, dict, K1);
    eq("the usable one beside them is, and only it is named", [r.outcome, r.line], ["ok", "[send-smtp] auth ok slot=key:good dict=ok names=[good] service_var=secret in_dict=false"]);
    eq("none usable reads as empty", (await ask(K1, JSON.stringify({ n: 1, s: short }), K1)).line.includes("dict=empty names=[]"), true);
  }

  console.log("\n6. an empty bearer, a short one, or a header without a token");
  {
    const dict = JSON.stringify({ a: K1 });
    const head = async (h: string | null) => (await freshCheck()(h, dict, K1, 0)).outcome;
    eq("refused", [await head(null), await head(""), await head("Bearer"), await head("Bearer "), await head("Bearer short"), await head(K1), await head(`Basic ${K1}`)], Array(7).fill("refused"));
    eq("the same header with the key is accepted", await head(`Bearer ${K1}`), "ok");
    const short = "s".repeat(31);
    eq("a bearer under 32 characters is refused even when the variable holds it", (await ask(short, undefined, short)).outcome, "refused");
    eq("32 characters are enough", (await ask("s".repeat(32), undefined, "s".repeat(32))).outcome, "ok");
  }

  console.log("\n7. a bearer equal to a dictionary name");
  {
    const name = "n".repeat(40);
    eq("refused", await outcomes(["a", name], JSON.stringify({ a: K1, [name]: K2 }), K1), ["refused", "refused"]);
  }

  console.log("\n8. near misses");
  {
    const near = [K1.slice(0, -1) + "b", "S" + K1.slice(1), K1.slice(0, -1), K1.slice(0, 32), `${K1}a`, ` ${K1}`, K1.toUpperCase()];
    eq("refused against the dictionary", await outcomes(near, JSON.stringify({ a: K1 }), undefined), near.map(() => "refused"));
    eq("refused against the variable", await outcomes(near, undefined, K1), near.map(() => "refused"));
  }

  console.log("\n9. a publishable key");
  {
    const r = await ask(PUBLISHABLE, JSON.stringify({ a: K1 }), K1);
    eq("refused, and named by type and length only", [r.outcome, r.line], ["refused", `[send-smtp] auth refused presented=publishable,len=${PUBLISHABLE.length} dict=ok names=[a] service_var=secret in_dict=true held=0`]);
  }

  console.log("\n10. no candidate at all");
  {
    for (const [what, dict, variable] of [["both absent", undefined, undefined], ["both empty", "", ""], ["an empty object", "{}", undefined]] as const) {
      eq(`${what}: unconfigured, for a key and for an empty bearer`, await outcomes([K1, ""], dict, variable), ["unconfigured", "unconfigured"]);
    }
  }

  console.log("\n11. the log line");
  {
    const long = "l".repeat(33);
    const keyLike = ["re", "f".repeat(20)].join("_");
    const dict = JSON.stringify({ plain: K1, [K2.slice(0, 30)]: K2, [long]: K3, [keyLike]: secret("g"), "two words": secret("h"), [JWT_SHAPED.slice(0, 20)]: secret("i"), ["l".repeat(24)]: secret("j") });
    const names = `names=[plain,name#2,name#3,name#4,name#5,name#6,${"l".repeat(24)}]`;
    const lines: string[] = [];
    for (const b of [K1, K2, K3, secret("k"), PUBLISHABLE, JWT_SHAPED, "", "hello"]) lines.push((await ask(b, dict, JWT_SHAPED)).line);
    eq("names that look like a key, are over 24 characters or hold other characters are printed by position", lines.every((l) => l.includes(names)), true);
    eq("a match on such a name is reported by position too", [lines[1].includes("slot=key:name#2 "), lines[2].includes("slot=key:name#3 ")], [true, true]);
    const parts = [K1, K2, K3, secret("k"), PUBLISHABLE, JWT_SHAPED].flatMap((k) => [k, k.slice(0, 14), k.slice(-8)]);
    eq("no line holds a key, its start or its end", lines.filter((l) => parts.some((p) => l.includes(p))), []);
    eq("no line holds the bearer that was refused", lines[7].includes("hello"), false);
    eq("what was presented is a type word and a length", lines.slice(3, 8).map((l) => /presented=(\S+)/.exec(l)?.[1] ?? ""), ["secret,len=41", `publishable,len=${PUBLISHABLE.length}`, "", "none,len=0", "other,len=5"]);

    const nameShown = async (name: string) => /names=\[(.*?)\]/.exec((await ask(K1, JSON.stringify({ [name]: K1 }), undefined)).line)?.[1];
    eq("a name of 12 hex digits or more is printed by position", [await nameShown("a0b1c2d3".repeat(4)), await nameShown("A0B1C2D3".repeat(4)), await nameShown("a0b1c2d3e4f5")], ["name#1", "name#1", "name#1"]);
    eq("a shorter hex name, or one with another letter, is a plain label", [await nameShown("a0b1c2d3e4f"), await nameShown("a0b1c2d3e4f5x")], ["a0b1c2d3e4f", "a0b1c2d3e4f5x"]);
    // Parts of a key with mixed letters, as real keys have: without the type word, the end only, the start behind a label.
    const body = "Zq7Rk2Xw9Lm4Tb6Vn1Yc8Hd3Pf5Gs0J";
    const mixed = ["sb", "secret", body].join("_");
    const partShown = async (name: string) => (await ask(mixed, JSON.stringify({ [name]: mixed }), undefined)).line;
    const partLines = [await partShown(body), await partShown(mixed.slice(-20)), await partShown(`my_${mixed.slice(0, 20)}`), await partShown(body.slice(0, 6))];
    eq("part of a key used as a name is printed by position", partLines.map((l) => /slot=(\S+)/.exec(l)?.[1]), Array(4).fill("key:name#1"));
    eq("usual labels are printed", [await nameShown("default"), await nameShown("mail_2026_12"), await nameShown("web-app")], ["default", "mail_2026_12", "web-app"]);
  }

  console.log("\n11b. the refused lines held back (the clock is passed in)");
  {
    const check = freshCheck();
    const held = async (bearer: string, at: number) => (await check(`Bearer ${bearer}`, undefined, K1, at)).line;
    const first = await held(K2, 1_000);
    const second = await held(K2, 2_000);
    const third = await held(K3, 10_999);
    const ok = await held(K1, 10_999);
    const fourth = await held(K2, 11_000);
    const fifth = await held(K2, 21_000);
    eq("one refused line per 10 seconds, the next one counts those held back",
      [first?.endsWith("held=0"), second, third, fourth?.endsWith("held=2"), fifth?.endsWith("held=0")], [true, null, null, true, true]);
    eq("an accepted request always writes its line", ok?.startsWith("[send-smtp] auth ok "), true);
    eq("a clock that stepped back writes the line", (await held(K2, 5_000))?.endsWith("held=0"), true);
  }

  console.log("\n12. the source scan");
  {
    eq("the function file is clean", scan(SOURCE), []);
    const count = (SOURCE.match(/Deno\.env\.get\("SUPABASE_SERVICE_ROLE_KEY"\)/g) ?? []).length;
    eq("the service variable is read once", count, 1);
    const block = SOURCE.slice(SOURCE.indexOf("// AUTH-BLOCK-START"), SOURCE.indexOf("// AUTH-BLOCK-END"));
    eq("the digest comparison covers all 32 bytes", (block.match(/for \(let i = 0; i < 32; i\+\+\) diff \|= a\[i\] \^ b\[i\];/g) ?? []).length, 1);
    eq("no loop over the candidates ends early", /\bbreak\b/.test(block), false);
    const plant = (extra: string) => SOURCE.replace("  // ---- body ----\n", () => `${extra}\n  // ---- body ----\n`);
    eq("planted: a bearer compared by operator", scan(plant("  if (bearer !== serviceVar) return;")), ["compared by operator: bearer !== serviceVar"]);
    eq("planted: the same under other names", scan(plant("  if (x.y === z) return;")), ["compared by operator: x.y === z"]);
    eq("planted: a variable read at module load", scan(`${SOURCE}\nconst k = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");\n`), ["read outside the handler: Deno.env.get(\"SUPABASE_SERVICE_ROLE_KEY\")"]);
    eq("planted: an entry name in the code", scan(plant("  const d = \"default\"; const e = x.default;")), ["a \"default\" literal", "a .default access"]);
    eq("planted: the bearer in a log call", scan(plant("  console.error(`refused ${bearer}`);")), ["logged: bearer"]);
  }

  console.log("\n13. a variable of secret type that the dictionary does not list");
  {
    const r = await ask(K1, JSON.stringify({ b: K2 }), K1);
    eq("accepted, and the line says it is not in the dictionary", [r.outcome, r.line], ["ok", "[send-smtp] auth ok slot=service-var dict=ok names=[b] service_var=secret in_dict=false"]);
  }

  console.log("\nthe handler, whole file");
  {
    const env: Record<string, string | undefined> = {};
    const sent: unknown[] = [];
    const handler = loadHandler(env, sent);
    const mail = { host: "smtp.tenant.stub", port: 465, secure: true, from: "a@example.test", to: "b@example.test", subject: "s", html: "<p>h</p>", text: "t" };
    const post = async (bearer: string | null, body = JSON.stringify(mail), extra: Record<string, string> = {}) => {
      const headers: Record<string, string> = { "content-type": "application/json", ...extra };
      if (bearer !== null) headers.authorization = `Bearer ${bearer}`;
      const res = await handler(new Request("http://localhost/", { method: "POST", headers, body }));
      return [res.status, await res.json()];
    };
    const { lines } = await captureLogs(async () => {
      eq("GET answers 405", (await handler(new Request("http://localhost/"))).status, 405);
      eq("no key set: 500 and its text", await post(K1), [500, { ok: false, error: "SUPABASE_SERVICE_ROLE_KEY env var missing on the function." }]);
      const unconfigured = [500, { ok: false, error: "SUPABASE_SERVICE_ROLE_KEY env var missing on the function." }];
      eq("no key set: 500 comes before the bearer is judged (none, short, or the body unreadable)", [await post(null), await post("short"), await post(K2, "not json")], [unconfigured, unconfigured, unconfigured]);
      env.SUPABASE_SERVICE_ROLE_KEY = K1;
      eq("a variable set after the load is read: its key passes the check", await post(K1, "not json"), [400, { ok: false, error: "Body is not valid JSON." }]);
      const refused = [401, { ok: false, error: "Invalid bearer token." }];
      eq("another key, or none: 401 and its text", [await post(K2), await post(null)], [refused, refused]);
      eq("a key set and a wrong bearer: 401 comes before the body is read", [await post(K2, "not json"), await post(null, "not json"), await post("short", "not json")], [refused, refused, refused]);
      env.SUPABASE_SERVICE_ROLE_KEY = undefined;
      env.SUPABASE_SECRET_KEYS = JSON.stringify({ b: K2 });
      eq("the same with the dictionary alone", [await post(K1), await post(null)], [refused, refused]);
      env.SUPABASE_SERVICE_ROLE_KEY = K1;
      env.SUPABASE_SECRET_KEYS = undefined;
      eq("the apikey header is not read", await post(null, undefined, { apikey: K1 }), refused);
      eq("nothing was sent so far", sent.length, 0);
      env.SUPABASE_SECRET_KEYS = JSON.stringify({ b: K2 });
      eq("a key added to the dictionary sends", [await post(K2), sent.length], [[200, { ok: true }], 1]);
      env.SUPABASE_SECRET_KEYS = JSON.stringify({ c: K3 });
      eq("a key taken out of it does not", [await post(K2), sent.length], [refused, 1]);
    });
    // eq printed inside the capture: show its lines, and keep the function's own apart.
    const own = lines.filter((l) => l.startsWith("[send-smtp]"));
    for (const l of lines) if (!l.startsWith("[send-smtp]")) console.log(l);
    eq("each accepted request wrote one line, the refused ones one in all", own.map((l) => l.split(" ").slice(1, 4).join(" ")), [`auth refused presented=secret,len=${K1.length}`, "auth ok slot=service-var", "auth ok slot=key:b"]);
    eq("no line holds a key", own.filter((l) => [K1, K2, K3].some((k) => l.includes(k))), []);
  }

  finish();
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
