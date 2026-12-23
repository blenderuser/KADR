import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import ExcelJS from "exceljs";

const folder = fs.mkdtempSync(path.join(os.tmpdir(), "kadr-test-"));
process.env.DATA_DIR = folder;
process.env.DATABASE_URL = process.env.TEST_DATABASE_URL || "";
process.env.DEMO = "1";
process.env.SMTP_HOST = "";
process.env.BASE_URL = "http://127.0.0.1:3000";
const { initialize, db, close, expire } = await import("../src/db.js");
const { now, day, time, person, Problem } = await import("../src/common.js");
const { saveHall, saveShow, getOrder, program } = await import("../src/cinema.js");
const { book, pay, cancel, stopShow, quote, control } = await import("../src/sales.js");
const { ticketPdf, qr, reportFile } = await import("../src/documents.js");
const { report } = await import("../src/reports.js");
const { app, errors } = await import("../src/web.js");
await import("../src/auth.js");
await import("../src/routes.js");
await import("../src/admin.js");
errors();
let viewer, cashier, check, admin, hall, movie, ids, server, base;
const sample = { fmt: "2D", base: 100, premium: 200, cleanup: 15 };
const fixture = (minutes, fields = {}) =>
  db((q) =>
    saveShow(q, { ...sample, movie_id: movie.id, hall_id: hall.id, starts: now() + minutes * 60, ...fields }),
  );
async function purchase(show, seats, b = {}, actor = viewer) {
  return db(async (q) => {
    const o = await book(q, actor, show.id, seats);
    const { summary } = await quote(q, await getOrder(q, o.code), b);
    return pay(q, actor, o.code, { method: "card", ...b, total: summary.total });
  });
}
before(async () => {
  if (process.env.TEST_DATABASE_URL)
    await db(async (q) => {
      assert.equal(
        (await q.one("SELECT count(*) AS n FROM information_schema.tables WHERE table_schema='public'")).n,
        0,
        "Використайте нову порожню базу для тестів.",
      );
    });
  await initialize();
  await db(async (q) => {
    const users = (await q.all("SELECT * FROM users")).map(person);
    [viewer, cashier, check, admin] = ["client", "cashier", "control", "admin"].map((role) =>
      users.find((u) => u.role === role),
    );
    hall = await saveHall(q, { name: "Тест", row_count: 3, cols: 6, formats: "2D" });
    movie = await q.save("movies", {
      title: "Пробний показ",
      duration: 120,
      year: 2026,
      age: 12,
      status: "now",
      premiere: day(),
      rating: 8,
      description: "Перевірка",
    });
    ids = (await q.all("SELECT id FROM seats WHERE hall_id=? AND row_no=2 ORDER BY num", hall.id)).map(
      (s) => s.id,
    );
  });
  await new Promise((resolve) => {
    server = app.listen(0, "127.0.0.1", resolve);
  });
  base = "http://127.0.0.1:" + server.address().port;
});
after(async () => {
  if (server) await new Promise((resolve) => server.close(resolve));
  await close();
  fs.rmSync(folder, { recursive: true, force: true });
});
function browser() {
  let cookie = "",
    csrf = "";
  return async (url, form) => {
    const opts = { headers: { cookie }, redirect: "manual" };
    if (form) {
      opts.method = "POST";
      opts.body = new URLSearchParams({ _csrf: csrf, ...form });
    }
    const r = await fetch(base + url, opts);
    if (r.headers.get("set-cookie")) cookie = r.headers.get("set-cookie").split(";")[0];
    const body = await r.text();
    csrf = body.match(/name="_csrf" value="([^"]+)"/)?.[1] || csrf;
    return { status: r.status, body, location: r.headers.get("location") };
  };
}
test("Пошук українською та фільтри", async () => {
  const get = browser();
  assert.match((await get("/movies/?q=" + encodeURIComponent("дЮна"))).body, /Дюна: Частина друга/);
  assert.match((await get("/movies/?price=1")).body, /Фільмів не знайдено/);
  assert.equal((await get("/schedule/")).status, 200);
});
test("Реєстрація, підтвердження пошти, вхід і вихід", async () => {
  const go = browser(),
    mail = "example@kadr.test",
    pw = "MovieTest!56";
  await go("/register/");
  const response = await go("/register/", { email: mail, first_name: "Тест", password1: pw, password2: pw });
  const link = response.body.match(/href="(\/verify\/[0-9a-f]+\/)"/)?.[1];
  assert.ok(link);
  assert.equal((await go("/login/", { username: mail, password: pw })).status, 401);
  assert.equal((await go(link)).status, 303);
  assert.equal((await go(link)).status, 404);
  assert.equal((await go("/login/", { username: mail, password: pw })).status, 303);
  assert.equal((await go("/account/")).status, 200);
  assert.equal((await go("/logout/", {})).status, 303);
  assert.equal((await go("/account/")).status, 303);
});
test("CSRF і розмежування прав", async () => {
  const go = browser();
  assert.equal((await go("/login/", {})).status, 403);
  await go("/login/");
  await go("/login/", { username: viewer.email, password: "Kadr2026!" });
  for (const url of ["/desk/", "/control/", "/reports/", "/admin/"])
    assert.equal((await go(url)).status, 403);
  assert.equal((await go("/movies/1/favorite/", { _csrf: "wrong" })).status, 403);
});
test("Відгук екранується, оцінка перевіряється, обране зберігається", async () => {
  const go = browser();
  await go("/login/");
  await go("/login/", { username: viewer.email, password: "Kadr2026!" });
  await go("/movies/1/");
  assert.equal((await go("/movies/1/review/", { text: "Тест", score: 11 })).status, 400);
  assert.equal((await go("/movies/1/review/", { text: "<b>Кіно</b>", score: 9 })).status, 303);
  assert.match((await go("/movies/1/")).body, /&lt;b&gt;Кіно&lt;\/b&gt;/);
  await go("/movies/1/favorite/", {});
  assert.match((await go("/account/?tab=favorites")).body, /Дюна/);
});
test("Розрахунок тривалості й прибирання", async () => {
  const s = await fixture(300);
  assert.equal(s.ends - s.starts, 7200);
  await assert.rejects(fixture(300, { starts: s.ends + 14 * 60 }), Problem);
  assert.equal((await fixture(300, { starts: s.available })).starts, s.available);
});
test("Заборона минулого часу та неправильного формату", async () => {
  await assert.rejects(fixture(-1), Problem);
  await assert.rejects(fixture(900, { fmt: "IMAX" }), Problem);
});
test("Каса і сайт одночасно вибирають одне місце", async () => {
  const s = await fixture(600);
  const results = await Promise.allSettled(
    [viewer, cashier].map((u) => db((q) => book(q, u, s.id, [ids[0]]))),
  );
  assert.equal(results.filter((x) => x.status === "fulfilled").length, 1);
  assert.equal(results.find((x) => x.status === "rejected").reason.status, 409);
});
test("Заборонено повтори, чужий зал і заблоковані місця", async () => {
  const s = await fixture(800);
  await db((q) => q.all("UPDATE seats SET blocked=1 WHERE id=?", ids[5]));
  for (const seats of [[], [ids[0], ids[0]], [1], [ids[5]]])
    await assert.rejects(
      db((q) => book(q, viewer, s.id, seats)),
      Problem,
    );
});
test("Бронь діє 600 секунд, після закінчення місце доступне", async () => {
  const s = await fixture(1000);
  const o = await db((q) => book(q, viewer, s.id, ids.slice(0, 2)));
  assert.ok(Math.abs(o.expires - o.created - 600) <= 1);
  await db(async (q) => {
    await q.all("UPDATE orders SET expires=0 WHERE id=?", o.id);
    await expire(q);
  });
  await assert.rejects(
    db((q) => pay(q, viewer, o.code, { method: "card", total: o.total })),
    Problem,
  );
  await db((q) => book(q, cashier, s.id, [ids[0]]));
});
test("Невірна сума, промокод чи кількість не списують товари", async () => {
  const s = await fixture(1200);
  const o = await db((q) => book(q, viewer, s.id, [ids[1]]));
  for (const b of [{ total: 1 }, { total: o.total, promo: "Немає" }, { total: o.total, qty_1: 900 }])
    await assert.rejects(
      db((q) => pay(q, viewer, o.code, { method: "card", ...b })),
      Problem,
    );
  assert.equal((await db((q) => getOrder(q, o.code))).status, "hold");
});
test("Промокод, бонуси, залишки, повернення й повторна оплата", async () => {
  const s = await fixture(1400),
    o = await purchase(s, ids.slice(0, 2), { promo: "KADR15", points: "on", qty_1: 2 });
  assert.equal(o.spent, 50);
  assert.equal(o.discount, Math.floor((o.lines[0].price + o.lines[1].price) * 0.15));
  assert.equal(o.lines[0].paidprice + o.lines[1].paidprice + o.bar, o.total);
  assert.notEqual(o.lines[0].code, o.lines[1].code);
  const stock = async () => db(async (q) => (await q.one("SELECT stock FROM products WHERE id=1")).stock);
  assert.equal(await stock(), 78);
  await assert.rejects(
    db((q) => pay(q, viewer, o.code, { total: o.total, method: "card" })),
    Problem,
  );
  await db((q) => cancel(q, viewer, o.code));
  assert.equal(await stock(), 80);
  await assert.rejects(
    db((q) => cancel(q, viewer, o.code)),
    Problem,
  );
  assert.equal((await db((q) => getOrder(q, o.code))).user.balance, 50);
});
test("Друк квитка й генерація QR у PNG", async () => {
  const o = await purchase(await fixture(1600), [ids[1]]);
  const line = o.lines[0];
  assert.equal((await qr(line.code)).subarray(1, 4).toString(), "PNG");
  assert.equal((await ticketPdf(o, line)).subarray(0, 4).toString(), "%PDF");
  await assert.rejects(
    db((q) => getOrder(q, o.code, check)),
    Problem,
  );
});
test("Перевірка часу й одноразового входу", async () => {
  const early = await purchase(await fixture(1800), [ids[2]]);
  assert.match((await db((q) => control(q, check, early.lines[0].code, true))).problem, /Зарано/);
  const o = await purchase(await fixture(20), [ids[0]]),
    code = o.lines[0].code;
  await assert.rejects(
    db((q) => control(q, viewer, code, true)),
    Problem,
  );
  assert.ok((await db((q) => control(q, check, code, true))).success);
  assert.match((await db((q) => control(q, check, code, true))).problem, /використано/);
  await assert.rejects(
    db((q) => cancel(q, viewer, o.code)),
    Problem,
  );
});
test("Скасування сеансу повертає гроші й анулює квиток", async () => {
  const s = await fixture(2000),
    o = await purchase(s, [ids[3]]);
  const notifications = await db((q) => stopShow(q, admin, s.id));
  assert.equal(notifications.length, 1);
  assert.equal((await db((q) => getOrder(q, o.code))).status, "refund");
  await assert.rejects(
    db((q) => book(q, viewer, s.id, [ids[0]])),
    Problem,
  );
});
test("Виторг у звіті враховує повернення, Excel та PDF читаються", async () => {
  const before = await db((q) => report(q));
  const o = await purchase(await fixture(2200), [ids[1]], {}, cashier);
  const sold = await db((q) => report(q));
  assert.equal(sold.stats[0][1] - before.stats[0][1], o.total);
  await db((q) => cancel(q, cashier, o.code));
  const after = await db((q) => report(q));
  assert.equal(after.stats[0][1], before.stats[0][1]);
  const book = new ExcelJS.Workbook();
  await book.xlsx.load(await reportFile(after.groups, after.period, "xlsx"));
  assert.equal(book.worksheets[0].name, "Фільми");
  assert.equal((await reportFile(after.groups, after.period, "pdf")).subarray(0, 4).toString(), "%PDF");
});
test("Скасовані сеанси відсутні в розкладі", async () => {
  const { entries } = await db((q) => program(q, viewer));
  assert.ok(entries.length && entries.every((s) => !s.canceled && s.starts > now()));
});
