import { now, number, ensure, integer, arr, sum, day, time, permit, found } from "./common.js";
import { getOrder, getShow, isOpen, places } from "./cinema.js";
import { expire } from "./db.js";

export async function book(q, u, showId, selection) {
  permit(u, "admin", "cashier", "client");
  await expire(q);
  const s = await getShow(q, showId);
  isOpen(s);
  const ids = arr(selection).map((x) => integer(x, 1));
  ensure(
    ids.length > 0 && ids.length <= 12 && new Set(ids).size === ids.length,
    "Виберіть від 1 до 12 різних місць.",
  );
  const chosen = (await places(q, s)).filter((x) => ids.includes(x.id) && !x.blocked && !x.status);
  ensure(chosen.length === ids.length, "Місце зайняте або заблоковане. Оновіть схему.", 409);
  const o = await q.save("orders", {
    user_id: u.id,
    code: number(),
    show_id: s.id,
    status: "hold",
    created: now(),
    expires: Math.min(s.starts, now() + 600),
    total: sum(chosen, (x) => x.price),
  });
  for (const x of chosen)
    await q.save("lines", { order_id: o.id, show_id: s.id, seat_id: x.id, price: x.price });
  await q.log(u, "Бронювання " + o.code);
  return o;
}
export async function quote(q, o, b) {
  isOpen(o.show);
  ensure(
    o.status === "hold" && o.expires > now() && o.lines.every((x) => x.active),
    "Бронювання завершено.",
    409,
  );
  const u = o.user,
    t = time(o.show.starts),
    promo = String(b.promo || "")
      .trim()
      .toUpperCase();
  const paid = await q.one("SELECT COUNT(*) AS n FROM orders WHERE user_id=? AND status='paid'", u.id);
  const match = {
    student: u.student,
    morning: t.hour < 12,
    birth: u.birth && u.birth.slice(5) === t.toFormat("MM-dd"),
    loyal: paid.n >= 5,
  };
  const rules = await q.all(
    "SELECT * FROM offers WHERE starts<=? AND ends>=? ORDER BY percent DESC",
    day(),
    day(),
  );
  const coded = rules.find((r) => promo && r.kind === "code" && r.code === promo);
  ensure(!promo || coded, "Промокод не знайдено або строк дії минув.");
  const best = rules.find((r) => r === coded || match[r.kind]);
  const seats = sum(o.lines, (l) => l.price),
    discount = Math.floor((seats * (best?.percent || 0)) / 100);
  const spent = b.points ? Math.min(Math.max(0, u.balance), Math.floor((seats - discount) / 2)) : 0;
  const products = await q.all("SELECT * FROM products ORDER BY id");
  let bar = 0;
  for (const key of Object.keys(b).filter((k) => k.startsWith("qty_"))) {
    const p = found(products.find((x) => x.id === integer(key.slice(4), 1)));
    p.qty = integer(b[key], 0, Math.min(20, p.stock));
    bar += p.price * p.qty;
  }
  return {
    summary: { seats, discount, spent, bar, total: seats - discount - spent + bar, offer: best?.name || "" },
    products: products.map((p) => ({ ...p, qty: p.qty || 0, cover: p.picture })),
  };
}
export async function bonus(q, id, amount, reason) {
  if (!amount) return;
  await q.all("UPDATE users SET balance=balance+? WHERE id=?", amount, id);
  await q.save("bonuses", { user_id: id, reason, amount, created: now() });
}
export async function pay(q, actor, code, b) {
  const o = await getOrder(q, code, actor);
  ensure(!o.user.blocked, "Профіль заблоковано.");
  const { summary, products } = await quote(q, o, b);
  const { total, discount, spent, bar, offer, seats } = summary;
  ensure(integer(b.total, 0, 2000000000) === total, "Сума змінилась. Перевірте замовлення.", 409);
  const methods = { card: "Картка (демо)", wallet: "Гаманець (демо)" };
  if (actor.till) methods.cash = "Каса (демо)";
  ensure(Object.hasOwn(methods, b.method), "Невідомий спосіб оплати.");
  const earned = o.user.role === "client" ? Math.floor((total - bar) / 20) : 0;
  const updated = await q.one(
    "UPDATE orders SET status='paid',total=?,discount=?,spent=?,bar=?,offer=?,earned=? WHERE id=? AND status='hold' AND expires>? RETURNING id",
    total,
    discount,
    spent,
    bar,
    offer,
    earned,
    o.id,
    now(),
  );
  ensure(updated, "Час бронювання вийшов.", 409);
  await q.save("payments", { order_id: o.id, amount: total, method: methods[b.method], created: now() });
  for (const p of products.filter((p) => p.qty)) {
    ensure(
      await q.one(
        "UPDATE products SET stock=stock-? WHERE id=? AND stock>=? RETURNING id",
        p.qty,
        p.id,
        p.qty,
      ),
      "Залишок товару змінився.",
    );
    await q.save("items", { order_id: o.id, product_id: p.id, name: p.name, qty: p.qty, price: p.price });
  }
  let base = 0,
    paid = 0;
  for (const l of o.lines) {
    base += l.price;
    const target = Math.floor(((total - bar) * base) / seats);
    await q.save("tickets", { line_id: l.id, code: number(), price: target - paid });
    paid = target;
  }
  await bonus(q, o.user_id, -spent, "Оплата " + code);
  await bonus(q, o.user_id, earned, "Купівля " + code);
  await q.log(actor, "Продаж " + code);
  await q.save("notices", {
    user_id: o.user_id,
    body: o.show.label + " · " + code + " · Оплачено " + total + " грн",
    created: now(),
  });
  return getOrder(q, code);
}
export async function cancel(q, u, code, forced = false) {
  if (forced) permit(u, "admin");
  const o = await getOrder(q, code, u);
  const paid = o.status === "paid";
  ensure(paid || o.status === "hold", "Замовлення вже закрите.", 409);
  if (paid) {
    ensure(
      (forced || o.show.starts > now() + 1800) && !o.lines.some((l) => l.used),
      "Повернення доступне раніше ніж за 30 хв до початку, якщо жоден квиток не використано.",
    );
    await q.save("refunds", { order_id: o.id, amount: o.total, created: now() });
    for (const i of o.items) await q.all("UPDATE products SET stock=stock+? WHERE id=?", i.qty, i.product_id);
    await bonus(q, o.user_id, o.spent - o.earned, "Повернення " + code);
  }
  await q.all("UPDATE orders SET status=? WHERE id=?", paid ? "refund" : "cancel", o.id);
  await q.all("UPDATE lines SET active=0 WHERE order_id=?", o.id);
  const body =
    o.show.label +
    " · " +
    o.code +
    " · " +
    (forced ? "Сеанс скасовано. " : "") +
    (paid ? "Повернено " + o.total + " грн." : "Бронювання скасовано.");
  await q.save("notices", { user_id: o.user_id, body, created: now() });
  await q.log(u, body);
  return { to: o.user.email, body };
}
export async function stopShow(q, u, id) {
  permit(u, "admin");
  const s = await getShow(q, id);
  ensure(!s.canceled && s.starts > now(), "Цей показ уже закритий.");
  const messages = [];
  for (const row of await q.all("SELECT code FROM orders WHERE show_id=? AND status IN ('hold','paid')", id))
    messages.push(await cancel(q, u, row.code, true));
  await q.all("UPDATE shows SET canceled=1 WHERE id=?", id);
  await q.log(u, "Скасовано " + s.label);
  return messages;
}
export async function getTicket(q, code, actor) {
  const row = found(
    await q.one(
      "SELECT o.code FROM orders o JOIN lines l ON l.order_id=o.id JOIN tickets t ON t.line_id=l.id WHERE t.code=?",
      code,
    ),
  );
  const o = await getOrder(q, row.code, actor),
    l = o.lines.find((x) => x.code === code);
  return { o, l, t: { ...l.ticket, line: { seat: l.seat, show: o.show } } };
}
export async function control(q, u, code, admit) {
  permit(u, "admin", "control");
  let record;
  try {
    record = await getTicket(q, code);
  } catch (e) {
    if (e.status === 404) return { problem: "Квиток не знайдено." };
    throw e;
  }
  const { o, l, t } = record;
  let problem =
    !l.active || o.status !== "paid" || o.show.canceled
      ? "Квиток анульовано."
      : t.used
        ? "Квиток уже використано."
        : o.show.ends <= now()
          ? "Сеанс завершено."
          : o.show.starts > now() + 1800
            ? "Зарано. Вхід за 30 хв до показу."
            : "";
  if (admit && !problem) {
    const changed = await q.one(
      "UPDATE tickets SET used=? WHERE code=? AND used IS NULL RETURNING code",
      now(),
      code,
    );
    ensure(changed, "Квиток уже використано.", 409);
    await q.log(u, "Прохід " + code);
    t.status = "Використано";
    return { t, success: true };
  }
  return { t, problem };
}
