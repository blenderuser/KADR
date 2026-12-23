import { route, view, go, field, json, file } from "./web.js";
import { day, plus, now, found, ensure, integer, date, group, sum, email, text, Problem } from "./common.js";
import { program, card, getShow, isOpen, places, getOrder, orderList } from "./cinema.js";
import { book, pay, quote, cancel, getTicket, control } from "./sales.js";
import { qr, ticketPdf } from "./documents.js";

const customers = ["admin", "client", "cashier"];
route("get", "/", null, async ({ q, user }) => {
  const { films, entries } = await program(q, user);
  const current = films.filter((m) => m.status === "now"),
    soon = films.filter((m) => m.status === "soon");
  const heroes = [...current]
    .sort((a, b) => (({ 1: 1, 5: 2, 2: 3 })[a.artwork] || 4) - ({ 1: 1, 5: 2, 2: 3 }[b.artwork] || 4))
    .slice(0, 3);
  return view("home", {
    heroes,
    current,
    soon,
    popular: [...current].sort((a, b) => b.sales - a.sales).slice(0, 6),
    entries: entries.slice(0, 4),
  });
});
route("get", "/movies", null, async ({ q, user, query: f }) => {
  const { films, entries, genres, formats } = await program(q, user);
  const times = entries.filter(
    (s) =>
      (!f.date || day(s.start) === f.date) &&
      (!f.fmt || s.fmt === f.fmt) &&
      (!f.price || s.price <= Number(f.price)),
  );
  const items = films
    .filter(
      (m) =>
        (!f.q || (m.title + " " + m.original).toLowerCase().includes(String(f.q).trim().toLowerCase())) &&
        (!f.genre || m.genres.some((g) => g.genre_id === Number(f.genre))) &&
        (!f.age || m.age === Number(f.age)) &&
        (!f.status || m.status === f.status),
    )
    .map((m) => card(m, times))
    .filter((m) => !(f.price || f.fmt || f.date) || m.times.length);
  if (f.sort === "popular") items.sort((a, b) => b.sales - a.sales);
  if (f.sort === "price") items.sort((a, b) => a.low - b.low);
  if (f.sort === "rating") items.sort((a, b) => b.rating - a.rating);
  return view("catalog", { items, genres, formats, q: f, ages: [0, 6, 12, 16, 18] });
});
route("get", "/movies/:id", null, async ({ q, user, params }) => {
  const { films, entries } = await program(q, user);
  const m = found(films.find((x) => x.id === Number(params.id)));
  const related = films
    .filter(
      (x) =>
        x.id !== m.id &&
        x.status === "now" &&
        x.genres.some((g) => m.genres.some((a) => g.genre_id === a.genre_id)),
    )
    .slice(0, 4);
  const rows = await q.all(
    "SELECT r.*,u.first_name FROM reviews r JOIN users u ON u.id=r.user_id WHERE movie_id=? ORDER BY r.created DESC",
    m.id,
  );
  m.reviews = rows.map((r) => ({ ...r, user: { first_name: r.first_name }, text: r.body }));
  const mine = rows.find((r) => r.user_id === user.id);
  return view("movie", {
    m,
    related,
    entries: entries.filter((s) => s.movie_id === m.id),
    average: rows.length ? sum(rows, (r) => r.score) / rows.length : null,
    fields: [
      field(
        "score",
        "Оцінка",
        "select",
        mine?.score || 10,
        true,
        Array.from({ length: 10 }, (_, i) => [10 - i, 10 - i + " / 10"]),
      ),
      field("text", "Відгук", "textarea", mine?.body),
    ],
  });
});
route("post", "/movies/:id/:action", customers, async ({ q, user, params, b, req }) => {
  const id = integer(params.id, 1);
  found(await q.one("SELECT id FROM movies WHERE id=? AND status<>'archive'", id));
  if (params.action === "favorite") {
    const removed = await q.one(
      "DELETE FROM favorites WHERE user_id=? AND movie_id=? RETURNING user_id",
      user.id,
      id,
    );
    if (!removed) await q.save("favorites", { user_id: user.id, movie_id: id });
    if (req.headers["x-requested-with"] === "fetch") return json({ liked: !removed });
  } else {
    ensure(params.action === "review");
    await q.all(
      "INSERT INTO reviews(user_id,movie_id,score,body,created) VALUES(?,?,?,?,?) ON CONFLICT(user_id,movie_id) DO UPDATE SET score=excluded.score,body=excluded.body,created=excluded.created",
      user.id,
      id,
      integer(b.score, 1, 10),
      text(b.text, 1000),
      now(),
    );
  }
  return go("/movies/" + id + "/", "Збережено.");
});
route("get", "/schedule", null, async ({ q, user, query: f }) => {
  const { entries, films, halls, formats } = await program(q, user);
  const list = entries.filter(
    (s) =>
      (!f.fmt || f.fmt === s.fmt) &&
      (!f.movie || s.movie_id === Number(f.movie)) &&
      (!f.hall || s.hall_id === Number(f.hall)),
  );
  const d = f.date ? date(f.date) : day(list[0]?.start);
  return view("schedule", {
    q: f,
    entries: list.filter((s) => day(s.start) === d),
    day: d,
    dates: Array.from({ length: 8 }, (_, i) => plus(i)),
    films: films.filter((m) => m.status === "now"),
    halls,
    formats,
  });
});
route("get", "/seats/:id", customers, async ({ q, params, query }) => {
  const s = await getShow(q, integer(params.id, 1));
  if (s.starts <= now() || s.canceled || s.hall.closed) return go("/schedule/", "Продаж завершено.");
  isOpen(s);
  const list = await places(q, s);
  if (query.live) return json(Object.fromEntries(list.map((x) => [x.id, x.state])));
  return view("seats", {
    s,
    prices: s.prices,
    aisle: Math.floor(s.hall.cols / 2),
    rows: Object.entries(group(list, "row_no")).map(([grouper, list]) => ({ grouper, list })),
  });
});
route("post", "/seats/:id", customers, async ({ q, user, params, b }) => {
  const o = await book(q, user, integer(params.id, 1), b.seat);
  return go("/checkout/" + o.code + "/");
});
for (const method of ["get", "post"])
  route(method, "/checkout/:code", customers, async ({ q, user, params, b, mails }) => {
    const o = await getOrder(q, params.code, user);
    if (o.status !== "hold") return go("/order/" + o.code + "/");
    if (method === "post" && b.action === "pay") {
      const order = await pay(q, user, o.code, b);
      mails.push({
        to: o.user.email,
        body: o.show.label + " · " + order.total + " грн",
        subject: "Квитки № " + o.code,
        order,
      });
      return go("/order/" + o.code + "/", "Оплату підтверджено. Квитки готові.");
    }
    const { summary, products } = await quote(q, o, b);
    if (b.action === "quote") return json({ ...summary, error: "" });
    return view("checkout", { quote: summary, products, o });
  });
route("get", "/order/:code", true, async ({ q, user, params }) =>
  view("order", { o: await getOrder(q, params.code, user) }),
);
route("post", "/cancel/:code", true, async ({ q, user, params, mails }) => {
  mails.push(await cancel(q, user, params.code));
  return go("/order/" + params.code + "/", "Замовлення закрито. Місця звільнено.");
});
route("get", "/ticket/:code.:ext", true, async ({ q, user, params }) => {
  const { o, l } = await getTicket(q, params.code, user);
  if (params.ext === "png") return file(await qr(params.code), "image/png");
  ensure(params.ext === "pdf", "Невідомий формат.", 404);
  return file(await ticketPdf(o, l), "application/pdf", "Kadr-" + params.code + ".pdf");
});
route("post", "/ticket/:code.mail", true, async ({ q, user, params, mails }) => {
  const { o, l } = await getTicket(q, params.code, user);
  mails.push({
    to: o.user.email,
    subject: "Квиток " + l.code,
    body: o.show.label,
    order: { ...o, lines: [l] },
  });
  return go(
    "/order/" + o.code + "/",
    process.env.SMTP_HOST ? "Лист передано на відправлення." : "Лист збережено в data/outbox.",
  );
});
route("get", "/desk", ["admin", "cashier"], async ({ q, query: f }) => {
  const key = String(f.q || "")
    .trim()
    .toUpperCase();
  const match = key
    ? await q.one(
        "SELECT order_id FROM lines JOIN tickets ON tickets.line_id=lines.id WHERE tickets.code=?",
        key,
      )
    : null;
  const rows = (await orderList(q)).filter(
    (o) =>
      (!f.date || day(o.created) === f.date) &&
      (!key || o.code === key || match?.order_id === o.id || o.user.email.toUpperCase().includes(key)),
  );
  const pages = Math.max(1, Math.ceil(rows.length / 25)),
    number = Math.min(integer(f.page || 1, 1), pages);
  return view("desk", {
    orders: rows.slice((number - 1) * 25, number * 25),
    q: key,
    day: f.date,
    number,
    pages,
    has_next: number < pages,
    has_previous: number > 1,
    previous_page_number: number - 1,
    next_page_number: number + 1,
  });
});
route("get", "/control", ["control", "admin"], () => view("control"));
route("post", "/control", ["control", "admin"], async ({ q, user, b }) =>
  view("control", await control(q, user, text(b.code, 12).toUpperCase(), b.action === "use")),
);
route("get", "/info/:page", null, async ({ q, user, params: { page } }) => {
  ensure(["cinema", "rules", "bar", "offers"].includes(page), "Сторінку не знайдено.", 404);
  const products = await q.all("SELECT *,picture AS cover FROM products ORDER BY id");
  const halls = await q.all("SELECT *,row_count AS rows,picture AS cover FROM halls ORDER BY id");
  const offers = (await q.all("SELECT * FROM offers WHERE ends>=? ORDER BY id", day())).map((r) => ({
    ...r,
    start: r.starts,
    end: r.ends,
  }));
  return view("info", {
    page,
    halls,
    products,
    offers,
    fields: [
      field("email", "Електронна адреса", "email", user.email),
      field("text", "Повідомлення", "textarea"),
    ],
  });
});
route("post", "/info/cinema", null, async ({ q, b }) => {
  await q.save("feedback", { email: email(b.email), body: text(b.text, 1500), created: now() });
  return go("/info/cinema/", "Звернення прийнято.");
});
