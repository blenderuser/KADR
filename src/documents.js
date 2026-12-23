import QRCode from "qrcode";
import PDFDocument from "pdfkit";
import ExcelJS from "exceljs";
import nodemailer from "nodemailer";
import { root, data, random, formatDate } from "./common.js";
import path from "node:path";
import fs from "node:fs/promises";

export const qr = (code) => QRCode.toBuffer(code, { width: 330, margin: 4, errorCorrectionLevel: "M" });
function pdf(size, draw) {
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({ size, margin: 0 }),
      parts = [];
    doc.font(path.join(root, "static/fonts/DejaVuSans.ttf"));
    doc.on("data", (part) => parts.push(part));
    doc.on("error", reject);
    doc.on("end", () => resolve(Buffer.concat(parts)));
    draw(doc);
    doc.end();
  });
}
function line(doc, v, x, y, size, width) {
  doc.fontSize(size);
  while (size > 7 && doc.widthOfString(String(v)) > width) doc.fontSize(--size);
  doc.text(String(v), x, y, { width, height: size * 1.4, lineBreak: false, ellipsis: true });
}
export async function ticketPdf(o, l) {
  const img = await qr(l.ticket.code);
  return pdf([500, 255], (doc) => {
    doc.rect(0, 0, 500, 48).fill("#e91c3b").fillColor("white");
    line(doc, "КАДР    /    ВІННИЦЯ", 20, 14, 14, 220);
    line(doc, "КВИТОК   " + l.ticket.code, 288, 14, 14, 200);
    doc.fillColor("#181921");
    line(doc, o.show.movie.title, 20, 65, 19, 300);
    line(doc, formatDate(o.show.starts, "d.m.Y H:i") + "   ·   " + o.show.fmt, 20, 103, 14, 300);
    line(doc, o.show.hall.name, 20, 130, 13, 300);
    line(doc, l.seat.label, 20, 155, 15, 300);
    line(doc, l.ticket.price + " грн   ·   " + l.ticket.status, 20, 186, 13, 300);
    line(doc, "Навчальний квиток. Покажіть QR-код на вході до залу.", 20, 228, 10, 450);
    doc.image(img, 327, 56, { width: 155 });
  });
}
export async function sendMail({ to, subject = "КАДР · Сповіщення", body, order }) {
  const files = order
    ? await Promise.all(
        order.lines.map(async (l) => ({ filename: l.code + ".pdf", content: await ticketPdf(order, l) })),
      )
    : [];
  if (!process.env.SMTP_HOST) {
    const folder = path.join(data, "outbox", Date.now() + "-" + random(4));
    await fs.mkdir(folder, { recursive: true });
    await fs.writeFile(path.join(folder, "letter.txt"), [to, subject, body].join("\n\n"));
    for (const f of files) await fs.writeFile(path.join(folder, f.filename), f.content);
    return;
  }
  const port = Number(process.env.SMTP_PORT || 587);
  const transport = nodemailer.createTransport({
    host: process.env.SMTP_HOST,
    port,
    secure: port === 465,
    requireTLS: port !== 465,
    connectionTimeout: 8000,
    auth: { user: process.env.SMTP_USER, pass: process.env.SMTP_PASSWORD },
  });
  await transport.sendMail({
    from: process.env.FROM_EMAIL || process.env.SMTP_USER,
    to,
    subject,
    text: body,
    attachments: files,
  });
}
export async function reportFile(groups, period, ext) {
  if (ext === "xlsx") {
    const book = new ExcelJS.Workbook();
    for (const [name, rows] of groups) {
      const sheet = book.addWorksheet(name, { views: [{ state: "frozen", ySplit: 1 }] });
      sheet.addRows(rows);
      sheet.columns.forEach((c, i) => (c.width = i ? 21 : 45));
      sheet.getRow(1).eachCell((cell) => {
        cell.font = { bold: true, color: { argb: "FFFFFFFF" } };
        cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FF222638" } };
      });
    }
    return Buffer.from(await book.xlsx.writeBuffer());
  }
  return pdf([842, 595], (doc) => {
    const title = () => {
      doc.fillColor("#12141b");
      line(doc, "КАДР    /    Звіт за " + period, 30, 25, 18, 750);
      return 68;
    };
    let y = title();
    for (const [name, rows] of groups) {
      if (y > 475) {
        doc.addPage();
        y = title();
      }
      doc.fillColor("#d92a3b");
      line(doc, name, 30, y, 14, 750);
      y += 26;
      doc.fillColor("#171a21");
      for (const row of rows) {
        if (y > 552) {
          doc.addPage();
          y = title();
        }
        const step = 488 / (row.length - 1);
        row.forEach((v, i) =>
          line(doc, v, i === 0 ? 30 : 310 + step * (i - 1), y, 10, i === 0 ? 275 : step - 3),
        );
        y += 17;
      }
      y += 15;
    }
  });
}
