import { hashPassword, email, ensure } from "./common.js";
import { initialize, db, close } from "./db.js";
const address = email(process.env.ADMIN_EMAIL);
const hash = hashPassword(process.env.ADMIN_PASSWORD);
await initialize();
try {
  await db(async (q) => {
    ensure(!(await q.one("SELECT id FROM users WHERE email=?", address)), "Адреса вже зайнята.");
    await q.save("users", { email: address, hash, role: "admin", first_name: "Адміністратор", verified: 1 });
  });
  console.log("Створено адміністратора " + address);
} finally {
  await close();
}
