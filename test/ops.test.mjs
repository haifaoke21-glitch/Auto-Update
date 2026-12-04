// Tes logika ops + klien GitHub memakai server GitHub palsu (tanpa jaringan).  Jalankan: npm test
import http from "http";
import crypto from "crypto";
import { createGithub } from "../lib/github.js";
import { createOps, OpError, bumpVersion } from "../lib/ops.js";
import { createScreens } from "../lib/screens.js";
import { resolveCb, toLegacy, rowsToTable, sendView, tgButton, btn, NOOP, rowsToButtonRows, renderButtons } from "../lib/ui.js";
import { createDb } from "../lib/db.js";

const files = new Map(); // path -> text
const sha = (t) => crypto.createHash("sha1").update(t).digest("hex");
const commits = [];
const plug = (cmd, cat = "tools") => `export default { command: ["${cmd}"], category: "${cat}", run: async () => {} };`;
files.set("plugins/tools/ping.js", plug("ping"));
files.set("plugins/main/menu.js", plug("menu", "main"));
files.set("version.json", JSON.stringify({ version: "4.0.0", date: "2026-10-10", changelog: ["a"] }));
files.set("README.md", "x");

const server = http.createServer((req, res) => {
  let body = ""; req.on("data", (c) => (body += c)); req.on("end", () => {
    const u = new URL(req.url, "http://x");
    const send = (s, o) => { res.writeHead(s, { "content-type": "application/json" }); res.end(JSON.stringify(o)); };
    const ro = req.headers.authorization === "Bearer ro";
    if (req.headers.authorization !== "Bearer tok" && !ro) return send(401, { message: "Bad credentials" });
    if (ro && req.method !== "GET") return send(403, { message: "Resource not accessible by personal access token" });
    const m = u.pathname.match(/^\/repos\/o\/r(?:\/(.*))?$/);
    if (!m) return send(404, { message: "Not Found" });
    const rest = m[1] ?? "";
    if (rest === "") return send(200, { full_name: "o/r", private: false, permissions: { push: true } });
    if (rest.startsWith("git/trees/")) return send(200, { tree: [...files].map(([path, t]) => ({ path, type: "blob", sha: sha(t), size: t.length })) });
    if (rest.startsWith("contents/")) {
      const p = decodeURIComponent(rest.slice(9));
      if (req.method === "GET") {
        if (!files.has(p)) return send(404, { message: "Not Found" });
        const t = files.get(p);
        if (String(req.headers.accept).includes("raw")) { res.writeHead(200); return res.end(t); }
        return send(200, { type: "file", sha: sha(t), size: Buffer.byteLength(t), content: Buffer.from(t).toString("base64") });
      }
      const b = JSON.parse(body);
      if (req.method === "PUT") {
        if (files.has(p) && b.sha !== sha(files.get(p))) return send(409, { message: "sha mismatch" });
        if (!files.has(p) && b.sha) return send(422, { message: "sha not needed" });
        files.set(p, Buffer.from(b.content, "base64").toString()); commits.push(b.message);
        return send(200, { commit: { sha: "c" + commits.length, html_url: "https://github.com/o/r/commit/c" + commits.length } });
      }
      if (req.method === "DELETE") {
        if (!files.has(p) || b.sha !== sha(files.get(p))) return send(409, { message: "sha mismatch" });
        files.delete(p); commits.push(b.message);
        return send(200, { commit: { sha: "d", html_url: "https://github.com/o/r/commit/d" } });
      }
    }
    send(404, { message: "Not Found" });
  });
});
await new Promise((r) => server.listen(0, r));
const api = `http://127.0.0.1:${server.address().port}`;

let bad = 0;
const ok = (n, c) => { console.log((c ? "PASS " : "FAIL ") + n); if (!c) bad++; };
const err = async (fn) => { try { await fn(); return null; } catch (e) { return e instanceof OpError ? e.message : "UNEXPECTED " + e.stack; } };

const gh = createGithub({ repo: "o/r", branch: "main", token: "tok", apiBase: api });
const ops = createOps(gh, { pluginsDir: "plugins", now: () => new Date(2026, 10, 17) });
const ver = () => JSON.parse(files.get("version.json"));

ok("bumpVersion", bumpVersion("4.0.9") === "4.0.10" && bumpVersion("2.6") === "2.6.1");
ok("bad token -> 401", (await createGithub({ repo: "o/r", token: "x", apiBase: api }).tree().catch((e) => e.status)) === 401);

// token read-only: /repo harus jujur (walau akun pemilik punya izin push), dan error menulis harus jelas
const roGh = createGithub({ repo: "o/r", token: "ro", apiBase: api });
ok("check: read-only token -> canPush false", (await roGh.check()).canPush === false);
ok("check: write token -> canPush true", (await gh.check()).canPush === true);
ok("check probe changes nothing", !files.has(".plugin-repo-bot-permission-check") && commits.length === 0);
ok("403 message is actionable", /Contents: Read and write/.test(await createOps(roGh).add({ code: plug("x1", "fun") }).catch((e) => e.message)));

let r = await ops.add({ code: plug("halo", "fun"), fileName: "halo.js" });
ok("add auto category + file", files.has("plugins/fun/halo.js") && r.path === "plugins/fun/halo.js");
ok("add bumps version + date, no changelog", ver().version === "4.0.1" && ver().date === "2026-11-17" && !("changelog" in ver()));
ok("add w/o filename uses command", (await ops.add({ code: plug("yo", "fun"), category: "fun" })).path === "plugins/fun/yo.js");
ok("dup file", /sudah ada/.test(await err(() => ops.add({ code: plug("halo", "fun"), fileName: "halo.js" }))));
ok("dup command", /Command sudah dipakai/.test(await err(() => ops.add({ code: plug("ping"), fileName: "p2.js" }))));
ok("dup hidden/alias cmd", /Command sudah dipakai/.test(await err(() => ops.add({ code: `export default { command: ["zzz","menu"], run(){} }`, category: "x", fileName: "z.js" }))));
ok("syntax error", /Syntax error baris/.test(await err(() => ops.add({ code: "export default {", category: "x" }))));
ok("cjs rejected", /ES Module/.test(await err(() => ops.add({ code: "module.exports={command:['q'],run(){}}", category: "x" }))));
ok("bad shape", /Format plugin salah/.test(await err(() => ops.add({ code: "export default { a: 1 }", category: "x" }))));
ok("bad category", /kategori/i.test(await err(() => ops.add({ code: plug("w"), category: "../x" }))));
ok("path traversal name sanitized", (await ops.add({ code: plug("sec", "fun"), fileName: "../../evil.js" })).path === "plugins/fun/evil.js");
ok("no category anywhere", /Kategori tidak ketemu/.test(await err(() => ops.add({ code: `export default { command: ["nocat"], run(){} }` }))));

ok("resolve by file/path/cmd", (await ops.resolve("ping"))[0] === "plugins/tools/ping.js" && (await ops.resolve("tools/ping.js")).length === 1 && (await ops.resolve("/menu"))[0] === "plugins/main/menu.js");
const v0 = ver().version;
r = await ops.replace("ping", { code: `export default { command: ["ping","pong"], category: "tools", description: "v2", run: async () => {} };` });
ok("replace ok + bump", files.get("plugins/tools/ping.js").includes("v2") && ver().version !== v0 && r.newBytes > r.oldBytes);
ok("replace conflict", /bentrok/.test(await err(() => ops.replace("ping", { code: plug("menu") }))));
ok("replace identical", /sama persis/.test(await err(() => ops.replace("ping", { code: files.get("plugins/tools/ping.js") }))));
ok("replace missing", /tidak ditemukan/.test(await err(() => ops.replace("nope", { code: plug("nope") }))));
const before = files.get("plugins/tools/ping.js");
await err(() => ops.replace("ping", { code: "export default {" }));
ok("replace invalid keeps old", files.get("plugins/tools/ping.js") === before);

const v1 = ver().version;
await ops.remove("plugins/fun/halo.js");
ok("remove + bump", !files.has("plugins/fun/halo.js") && ver().version !== v1);
ok("remove outside plugins refused", /luar folder/.test(await err(() => ops.remove("README.md"))));
ok("remove missing", /sudah tidak ada/.test(await err(() => ops.remove("plugins/fun/halo.js"))));

const list = await ops.list();
ok("list by category", list.tools.includes("ping.js") && list.main.includes("menu.js") && !list["(root)"]);
ok("list filter", Object.keys(await ops.list("main")).join() === "main");
ok("get", (await ops.get("menu")).text.includes('"menu"'));

const noBump = createOps(gh, { autoBump: false });
const vb = ver().version;
r = await noBump.add({ code: plug("quiet", "fun") });
ok("autoBump off", r.bumped === null && ver().version === vb);
ok("manual bump", (await noBump.bump()).to !== vb);

files.set("version.json", "{bad");
r = await createOps(gh).add({ code: plug("late", "fun") });
ok("bad version.json: plugin saved, bumpError reported", files.has("plugins/fun/late.js") && /bukan JSON/.test(r.bumpError));

// operasi bersamaan tidak bentrok sha
files.set("version.json", JSON.stringify({ version: "1.0.0" }));
const o2 = createOps(gh);
await Promise.all([o2.add({ code: plug("c1", "fun") }), o2.add({ code: plug("c2", "fun") }), o2.add({ code: plug("c3", "fun") })]);
ok("concurrent adds serialized", ver().version === "1.0.3" && ["c1", "c2", "c3"].every((c) => files.has(`plugins/fun/${c}.js`)));

// ── tampilan rich + tombol ──
files.clear();
for (let i = 0; i < 11; i++) files.set(`plugins/tools/p${String(i).padStart(2, "0")}.js`, plug(`cmd${i}`));
files.set("plugins/main/menu.js", plug("menu", "main"));
const S = createScreens({ ops: createOps(gh), gh, autoBump: false });
const flat = (v) => v.rows.flat();
const acts = (v) => flat(v).map((b) => resolveCb(b.callback_data));
const labels = (v) => flat(v).map((b) => b.text).join("|");
// pager = satu baris tombol PREV | 📄 x/y | NEXT; semua tombol dirender jadi tabel oleh rowsToTable
const pgText = labels;
const pgActs = acts;
const pagerRow = (v) => v.rows.find((r) => r.some((b) => /^📄 \d+\/\d+$/.test(b.text)));
ok("callback_data <= 64 byte", [await S.catsView(), await S.catView("tools", 0, 0)].every((v) => flat(v).every((b) => Buffer.byteLength(b.callback_data) <= 64)));

let v = await S.catsView(0);
ok("kategori: teks + tombol + tutup", /tools/.test(v.rich) && /menu\.js/.test(v.rich) && /📁 tools \(11\)/.test(labels(v)) && /✖️ Tutup/.test(labels(v)) && /🏠 Kembali/.test(labels(v)) && /➕ Add/.test(labels(v)));
v = await S.catView("tools", 0, 0);
ok("kategori: nama file di teks & tombol", /p00\.js/.test(v.rich) && /📄 p00\.js/.test(labels(v)) && /NEXT/.test(pgText(v)) && !/PREV/.test(pgText(v)) && /⬅️ Back/.test(labels(v)));
const next = pgActs(v).find((a) => a?.t === "cat" && a.p === 1);
v = await S.catView("tools", next.p, next.from);
ok("halaman 2: Prev ada, Next hilang", /PREV/.test(pgText(v)) && !/NEXT/.test(pgText(v)) && /p10\.js/.test(v.rich) && !/p00\.js/.test(v.rich));
ok("halaman di luar batas dijepit", /p10\.js/.test((await S.catView("tools", 99, 0)).rich));
v = await S.fileView("plugins/tools/p03.js", { c: "tools", p: 0, from: 0 });
ok("detail file: ambil/ganti/hapus/back/tutup", /cmd3/.test(v.rich) && ["📥 Ambil", "♻️ Ganti", "🗑️ Hapus", "⬅️ Back", "🏠 Kembali", "✖️ Tutup"].every((t) => labels(v).includes(t)));
ok("Back detail -> kategori", acts(v).some((a) => a?.t === "cat" && a.c === "tools"));
ok("hapus -> konfirmasi", acts(await S.delView("plugins/tools/p03.js")).some((a) => a?.t === "delok"));
ok("add dari kategori membawa kategori", acts(await S.catView("tools", 0, 0)).some((a) => a?.t === "add" && a.c === "tools"));
ok("legacy tanpa tag rich", !/<(h1|table|tr|td|p)\b/.test(toLegacy((await S.catView("tools", 0, 0)).rich)));
ok("token tak dikenal -> null", resolveCb("a:zzzz") === null && resolveCb("x") === null);
ok("result view", /ditambahkan/.test(S.resultView({ path: "plugins/tools/x.js", info: { commands: ["x"] }, bumped: null }, "ditambahkan").rich));

// ── database: token & role ──
const db = createDb(gh);
for (let i = 0; i < 23; i++) await db.addToken(`${100000000 + i}:${"A".repeat(35)}`, "111", `bot${i}`);
ok("db: 23 token tersimpan", (await db.reload()).tokens.length === 23);
let removed = await db.delToken("2");
ok("deltoken pakai nomor (1-based)", removed.botUsername === "bot1" && (await db.reload()).tokens.length === 22 && db.get && JSON.parse(files.get("database/authorized.json")).tokens[1].botUsername === "bot2");
ok("deltoken nomor di luar jangkauan", /tidak ada/.test(await db.delToken("99").catch((e) => e.message)) && /tidak ada/.test(await db.delToken("0").catch((e) => e.message)));
ok("deltoken token mentah ditolak", /tidak ada/.test(await db.delToken("100000000:AAA").catch((e) => e.message)));
ok("token dobel ditolak", /sudah terdaftar/.test(await db.addToken(`${100000000}:${"A".repeat(35)}`, "1").catch((e) => e.message)));

await db.setUser("555", { role: "admin", username: "budi" });
await db.setUser("666", { role: "reseller", username: "" });
ok("setUser simpan username (bukan name)", db.getUser("555").username === "budi" && db.getUser("555").name === undefined);
ok("findByUsername (@ & huruf besar)", db.findByUsername("@BUDI")?.id === "555" && db.findByUsername("nope") === null);
ok("delUser cabut role", (await db.delUser("555")).role === "admin" && db.getUser("555").role === "user" && (await db.delUser("555")) === null);
files.set("database/authorized.json", JSON.stringify({ tokens: [], users: [{ id: "9", role: "ceo", name: "lama" }] }));
ok("migrasi field name -> username", (await db.reload()).users[0].username === "" && db.getUser("9").name === undefined);
await db.reload();
for (let i = 0; i < 23; i++) await db.addToken(`${200000000 + i}:${"B".repeat(35)}`, i === 0 ? "42" : "111", `b${i}`);

const toks = (await db.reload()).tokens;
let tv = S.tokensView(toks, 0, { id: 42, isPrivate: true });
ok("listtoken: 10 per halaman", (tv.rich.match(/<tr>/g) || []).length === 11 && /halaman 1\/3/.test(tv.rich));
ok("listtoken: PREV/NEXT/Kembali", /PREV|▫️/.test(pgText(tv)) && /NEXT/.test(pgText(tv)) && /🏠 Kembali/.test(labels(tv)));
ok("listtoken: nomor urut global di hal 2", /<td>11<\/td>/.test(S.tokensView(toks, 1, {}).rich) && !/<td>10<\/td>/.test(S.tokensView(toks, 1, {}).rich));
ok("listtoken: halaman terakhir tanpa Next aktif", pgActs(S.tokensView(toks, 2, {})).filter((a) => a?.t === "tokens").every((a) => a.p === 1));
ok("listtoken: token utuh hanya privat+pemilik", tv.rich.includes("200000000:" + "B".repeat(35)) && !S.tokensView(toks, 0, { id: 42, isPrivate: false }).rich.includes("B".repeat(35)) && !S.tokensView(toks, 0, { id: 7, isPrivate: true }).rich.includes("B".repeat(35)));
ok("listtoken: <=10 tanpa tombol Back/Next, tetap ada Kembali", !/NEXT/.test(pgText(S.tokensView(toks.slice(0, 10), 0, {}))) && !S.tokensView(toks.slice(0, 10), 0, {}).pagerHtml && /🏠 Kembali/.test(labels(S.tokensView(toks.slice(0, 10), 0, {}))));
ok("listtoken kosong", /Belum Ada Token/.test(S.tokensView([], 0, {}).rich));

const rv = S.rolesView();
ok("listrole: hanya nama role, tanpa ID/username/halaman", ["developer", "moderator", "ceo", "owner", "admin", "vip", "reseller", "user"].every((r) => rv.rich.includes(r)) && !/ID|@|Username|halaman/i.test(rv.rich) && !/NEXT|PREV|Back/.test(labels(rv)));
ok("listrole: urut tertinggi -> terendah", rv.rich.indexOf("developer") < rv.rich.indexOf("vip") && rv.rich.indexOf("vip") < rv.rich.indexOf("reseller") && rv.rich.indexOf("reseller") < rv.rich.lastIndexOf("user"));
ok("dbView: semua perintah + penjelasan", ["/addtoken", "/deltoken", "/listtoken", "/addrole", "/delrole", "/listrole", "/cekrole", "/info"].every((c) => S.dbView().rich.includes(c)) && /nomor urut/i.test(S.dbView().rich));
ok("dbView: tombol List Token/Role/Kembali/Tutup", ["🔑 List Token", "🎭 List Role", "🏠 Kembali", "✖️ Tutup"].every((t) => labels(S.dbView()).includes(t)));
ok("home: ada tombol Database", acts(S.homeView()).some((a) => a?.t === "db") && /🗄️ Database/.test(labels(S.homeView())));
ok("cekrole pakai username", /@budi/.test(S.cekroleView({ id: "1", username: "budi", role: "admin" }).rich) && !/Nama/.test(S.cekroleView({ id: "1", username: "", role: "user" }).rich));
ok("html di-escape", !/<script/.test(S.infoView({ from: { id: 1, first_name: "<script>", username: "a" }, role: "user" }).rich));
ok("loading: 5 frame, bar bertambah", S.LOADING_FRAMES === 5 && /▰▱▱▱▱/.test(S.loadingView(0).rich) && /▰▰▰▰▰/.test(S.loadingView(4).rich));
ok("callback_data <= 64 byte (db)", [S.dbView(), tv, rv].every((v) => flat(v).every((b) => Buffer.byteLength(b.callback_data) <= 64)));
ok("legacy db tanpa tag rich", !/<(h1|table|tr|td|p)\b/.test(toLegacy(S.dbView().rich)));

// ── akses: owner utama vs role lain ──
const hu = S.homeView(false);
ok("home non-owner: tombol Tools + Database saja (tanpa tombol plugin)", flat(hu).length === 2 && acts(hu).map((a) => a?.t).join() === "tools,db" && /🛠️ Tools/.test(labels(hu)) && /🗄️ Database/.test(labels(hu)));
const hn = S.homeView(false, false);
ok("home non-owner + TOOLS_ACCESS=owner: hanya tombol Database", flat(hn).length === 1 && acts(hn)[0]?.t === "db");
ok("home owner: ada tombol Tools", acts(S.homeView(true)).some((a) => a?.t === "tools") && /🛠️ Tools/.test(labels(S.homeView(true))));
ok("home owner + tools=false: tombol Tools hilang", !acts(S.homeView(true, false)).some((a) => a?.t === "tools"));
ok("home non-owner: tanpa info repo", !hu.rich.includes(gh.repo) && !/Branch|Folder|Auto-bump/.test(hu.rich));
ok("home owner: semua tombol plugin", ["cats", "add", "bump", "repo", "db"].every((t) => acts(S.homeView(true)).some((a) => a?.t === t)));
ok("dbView non-owner: repo disembunyikan", !S.dbView({ isOwner: false, canManage: false }).rich.includes(gh.repo));
ok("dbView tanpa hak kelola: tanpa List Token", !/List Token/.test(labels(S.dbView({ isOwner: false, canManage: false }))) && /List Role/.test(labels(S.dbView({ isOwner: false, canManage: false }))));
ok("dbView reseller+: ada List Token", /List Token/.test(labels(S.dbView({ isOwner: false, canManage: true }))));

// ── semua tombol di dalam tabel rich message ──
const pv = await S.catView("tools", 0, 0);
ok("pager: PREV | 📄 x/y | NEXT (tombol tengah kembali halaman)", pagerRow(pv).map((b) => b.text).join("|") === "▫️|📄 1/2|NEXT" && pagerRow(await S.catView("tools", 1, 0)).map((b) => b.text).join("|") === "PREV|📄 2/2|▫️");
ok("pager: PREV/NEXT/halaman hijau", pagerRow(pv).filter((b) => b.style === "success").length === 2);
const tbl = rowsToTable(pv.rows);
const nBtn = flat(pv).length;
ok("rowsToTable: satu <table>, tiap tombol = <tg-button> di dalam <td>", /^<table>/.test(tbl) && (tbl.match(/<tg-button /g) || []).length === nBtn && (tbl.match(/<td align="center"[^>]*><tg-button /g) || []).length === nBtn);
ok("rowsToTable: callback_data tetap valid", [...tbl.matchAll(/data="([^"]+)"/g)].every((m) => resolveCb(m[1]) && Buffer.byteLength(m[1]) <= 64));
ok("rowsToTable: colspan meratakan baris 1/2/3 tombol", /colspan="6"/.test(tbl) && /colspan="3"/.test(tbl) && /colspan="2"/.test(tbl));
ok("rowsToTable: kosong -> string kosong", rowsToTable([]) === "" && rowsToTable([[]]) === "");
ok("rowsToTable: teks tombol di-escape", /&lt;b&gt;/.test(rowsToTable([[{ text: "<b>", callback_data: "a:x" }]])));
const calls = [];
const fakeTg = (failRich) => ({
  callApi: async (m, a) => { if (failRich) throw new Error("Bad Request: can't parse"); calls.push({ m, a }); return { message_id: 1 }; },
  sendMessage: async (c, txt, o) => { calls.push({ m: "sendMessage", txt, o }); return { message_id: 2 }; },
});
await sendView(fakeTg(false), 1, pv);
const sent = calls.pop();
ok("sendView rich: tombol ada di html (tabel), tanpa reply_markup", sent.m === "sendRichMessage" && /<tg-button /.test(sent.a.rich_message.html) && !sent.a.reply_markup);
await sendView(fakeTg(true), 1, pv);
const fb = calls.pop();
ok("cadangan: teks biasa TANPA keyboard inline (hanya tg-button yang dipakai)", fb.m === "sendMessage" && !/tg-button/.test(fb.txt) && !fb.o.reply_markup && !JSON.stringify(fb.o).includes("inline_keyboard"));
ok("toLegacy membuang <tg-button>", !/tg-button/.test(toLegacy(tbl)));
const hv = S.homeView(true);
ok("home: semua tombol jadi tabel", (rowsToTable(hv.rows).match(/<tg-button /g) || []).length === flat(hv).length);
// ── optimasi tg-button ──
ok("noop: callback_data statis (tidak membuat token baru) & selalu valid", btn("▫️", { t: "noop" }).callback_data === NOOP && btn("x", { t: "noop" }).callback_data === NOOP && resolveCb(NOOP)?.t === "noop");
ok("tgButton: style di luar daftar dibuang", !/style=/.test(tgButton({ text: "a", callback_data: "a:x", style: "rainbow" })) && /style="danger"/.test(tgButton({ text: "a", callback_data: "a:x", style: "danger" })));
ok("tgButton: tombol url", /type="url" url="https:\/\/x\.id\/a\?b=1&amp;c=&quot;2"/.test(tgButton({ text: "Buka", url: 'https://x.id/a?b=1&c="2' })));
ok("tgButton: tanpa style bila kosong", !/style=/.test(tgButton({ text: "a", callback_data: "a:x" })));
const allViews = [S.homeView(true), S.homeView(false), S.dbView(), await S.catsView(0), await S.catView("tools", 0, 0), S.rolesView(), S.tokensView(toks, 0, {}), S.delView("plugins/tools/p03.js"), S.bumpResultView({ from: "1.0.0", to: "1.0.1" })];
ok("semua layar: tiap tombol = tepat satu <tg-button>", allViews.every((v) => (rowsToTable(v.rows).match(/<tg-button /g) || []).length === flat(v).length));

// ── tata letak tombol: tg-button-row (default) ──
const br = rowsToButtonRows(pv.rows);
ok("button-row: satu <tg-button-row> per baris keyboard", (br.match(/<tg-button-row /g) || []).length === pv.rows.length && (br.match(/<tg-button /g) || []).length === flat(pv).length && !/<table|<td/.test(br));
ok("button-row: maks 8 tombol per baris", rowsToButtonRows([Array.from({ length: 10 }, (_, i) => btn("t" + i, { t: "noop" }))]).split("</tg-button-row>").filter(Boolean).every((x) => (x.match(/<tg-button /g) || []).length <= 8));
ok("renderButtons default = button-row", renderButtons(pv.rows) === br);
ok("button-row: kosong -> string kosong", rowsToButtonRows([]) === "" && rowsToButtonRows([[]]) === "");


server.close();
console.log(bad ? `\n${bad} GAGAL` : "\nSemua tes lulus");
process.exit(bad ? 1 : 0);
