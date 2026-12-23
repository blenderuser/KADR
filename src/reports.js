import { route, view, file } from "./web.js";
import { date, time, integer, plus, day, now, formatDate, ensure } from "./common.js";
import { orderList } from "./cinema.js";
import { reportFile } from "./documents.js";

export async function report(q, f = {}) {
  const last = f.end ? date(f.end) : day();
  const first = f.start ? date(f.start) : plus(1 - integer(f.days || 7, 1, 366), last);
  ensure(first <= last && plus(365, first) >= last, "Виберіть період до 366 днів.");
  const dates = {};
  for (let d = first; d <= last; d = plus(1, d)) dates[d] = 0;
  const range = [time(first).toSeconds(), time(plus(1, last)).toSeconds()];
  const genres = new Map(),
    hours = new Map(),
    barItems = new Map(),
    movies = new Map();
  const add = (map, k, v) => map.set(k, (map.get(k) || 0) + v);
  const sort = (map) => [...map.entries()].sort((a, b) => b[1] - a[1]);
  let sales = 0,
    returned = 0,
    count = 0,
    refundCount = 0,
    bar = 0;
  const records = await q.all(
    `SELECT a.*,o.bar,m.id AS movie,m.title,m.cost,s.starts,(SELECT count(*) FROM lines l WHERE l.order_id=o.id) AS qty
 FROM (SELECT order_id,created,amount,1 AS sign FROM payments UNION ALL SELECT order_id,created,amount,-1 AS sign FROM refunds) a
 JOIN orders o ON o.id=a.order_id JOIN shows s ON s.id=o.show_id JOIN movies m ON m.id=s.movie_id WHERE a.created>=? AND a.created<?`,
    ...range,
  );
  const tags = Object.groupBy(
    await q.all("SELECT mg.movie_id,g.name FROM movie_genres mg JOIN genres g ON g.id=mg.genre_id"),
    (g) => g.movie_id,
  );
  const items = Object.groupBy(await q.all("SELECT name,order_id,qty FROM items"), (i) => i.order_id);
  for (const r of records) {
    const amount = r.sign * r.amount,
      n = r.sign * r.qty;
    if (r.sign > 0) {
      sales += r.amount;
      count += r.qty;
    } else {
      returned += r.amount;
      refundCount += r.qty;
    }
    dates[day(r.created)] += amount;
    bar += r.sign * r.bar;
    const film = movies.get(r.movie) || { title: r.title, cost: r.cost, revenue: 0, qty: 0 };
    film.revenue += amount - r.bar * r.sign;
    film.qty += n;
    movies.set(r.movie, film);
    add(hours, time(r.starts).toFormat("HH:00"), n);
    for (const g of tags[r.movie] || []) add(genres, g.name, n);
    for (const i of items[r.order_id] || []) add(barItems, i.name, r.sign * i.qty);
  }
  const shows = await q.all(
    `SELECT h.name,s.ends,
 (SELECT count(*) FROM seats a WHERE a.hall_id=h.id AND a.blocked=0) AS cap,
 (SELECT count(*) FROM lines l JOIN orders o ON o.id=l.order_id WHERE l.show_id=s.id AND o.status='paid') AS sold
 FROM shows s JOIN halls h ON h.id=s.hall_id WHERE s.canceled=0 AND s.starts>=? AND s.starts<?`,
    ...range,
  );
  const halls = new Map();
  for (const s of shows) {
    const h = halls.get(s.name) || { n: 0, cap: 0, sold: 0 };
    h.n++;
    h.cap += s.cap;
    h.sold += s.sold;
    halls.set(s.name, h);
  }
  const stats = [
    ["Чистий виторг, грн", sales - returned],
    ["Продано квитків", count],
    ["Повернено квитків", refundCount],
    ["Кінобар, грн", bar],
    ["Отримано, грн", sales],
    ["Повернуто, грн", returned],
    ["Завершено показів", shows.filter((s) => s.ends <= now()).length],
    ["Броні зараз", (await q.one("SELECT COUNT(*) AS n FROM orders WHERE status='hold'")).n],
    ["Глядачі всього", (await q.one("SELECT COUNT(*) AS n FROM users WHERE role='client'")).n],
  ];
  const groups = [
    [
      "Фільми",
      [
        ["Назва", "Квитки, нетто", "Виторг", "Витрати", "Результат"],
        ...[...movies.values()]
          .sort((a, b) => b.qty - a.qty)
          .map((m) => [m.title, m.qty, m.revenue, m.cost, m.cost ? m.revenue - m.cost : "—"]),
      ],
    ],
    [
      "Заповненість",
      [
        ["Зал", "Сеанси", "Місткість", "Оплачені", "Частка, %"],
        ...[...halls].map(([name, h]) => [
          name,
          h.n,
          h.cap,
          h.sold,
          h.cap ? Math.round((1000 * h.sold) / h.cap) / 10 : 0,
        ]),
      ],
    ],
    ["Жанри", [["Жанр", "Квитки, нетто"], ...sort(genres)]],
    ["Години", [["Початок", "Квитки, нетто"], ...sort(hours)]],
    ["Кінобар", [["Товар", "Кількість, нетто"], ...sort(barItems)]],
  ];
  const period = formatDate(first, "d.m.Y") + " — " + formatDate(last, "d.m.Y");
  return { period, groups, stats, dates, first, last, orders: (await orderList(q)).slice(0, 8) };
}
route("get", "/reports", ["admin"], async ({ q, query }) => {
  const data = await report(q, query),
    ext = query.export;
  if (!["pdf", "xlsx"].includes(ext)) return view("reports", data);
  const groups = [
    ["Підсумок", [["Показник", data.period], ...data.stats]],
    ...data.groups,
    ["Динаміка", [["Дата", "Виторг, грн"], ...Object.entries(data.dates)]],
  ];
  return file(
    await reportFile(groups, data.period, ext),
    ext === "pdf" ? "application/pdf" : "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    "Kadr-" + data.first + "-" + data.last + "." + ext,
  );
});
