import { createHash, randomBytes } from "node:crypto";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { Pool } from "pg";
export const digest = (token: string) =>
  createHash("sha256").update(token).digest("hex");
export function site() {
  const url = new URL(process.env.APP_ORIGIN || "http://127.0.0.1:3100");
  if (
    url.protocol !== "https:" &&
    !(
      url.protocol === "http:" &&
      ["localhost", "127.0.0.1"].includes(url.hostname)
    )
  )
    throw Error("Invalid APP_ORIGIN");
  return url.origin;
}
export function delivery() {
  if (process.env.RESEND_API_KEY && process.env.EMAIL_FROM) return "email";
  if (
    process.env.MAIL_OUTBOX &&
    process.env.NODE_ENV !== "production" &&
    ["localhost", "127.0.0.1"].includes(new URL(site()).hostname)
  )
    return "local";
  return "disabled";
}
export async function issue(
  db: Pool,
  email: string,
  purpose: "verify" | "reset",
) {
  const mode = delivery();
  if (mode === "disabled") return;
  const token = randomBytes(32).toString("hex"),
    key = digest(token);
  const { rowCount } = await db.query(
    `INSERT INTO skill_email_links(member,purpose,digest)
 SELECT id,$2,$3 FROM skill_users WHERE email=$1 AND deactivated_at IS NULL AND ($2='reset' OR verified_at IS NULL)
 ON CONFLICT(member,purpose) DO UPDATE SET digest=$3,issued=now() WHERE skill_email_links.issued<now()-interval '60 seconds'`,
    [email, purpose, key],
  );
  if (!rowCount) return;
  const subject =
    purpose === "verify"
      ? "Verify your SkillLoop email"
      : "Reset your SkillLoop password";
  const text =
    subject +
    "\n" +
    site() +
    "/access#" +
    purpose +
    "=" +
    token +
    "\n\nThis single-use link expires in 30 minutes. Ignore it if you did not request it.";
  try {
    if (mode === "local") {
      const dir = process.env.MAIL_OUTBOX!;
      await mkdir(dir, { recursive: true, mode: 0o700 });
      await writeFile(
        join(
          dir,
          Date.now() +
            "-" +
            purpose +
            "-" +
            randomBytes(6).toString("hex") +
            ".txt",
        ),
        "To: " + email + "\n" + text,
        { flag: "wx", mode: 0o600 },
      );
    } else {
      const response = await fetch("https://api.resend.com/emails", {
        method: "POST",
        signal: AbortSignal.timeout(7000),
        headers: {
          Authorization: "Bearer " + process.env.RESEND_API_KEY,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          from: process.env.EMAIL_FROM,
          to: [email],
          subject,
          text,
        }),
      });
      if (!response.ok) throw Error();
    }
  } catch {
    await db.query("DELETE FROM skill_email_links WHERE digest=$1", [key]);
    throw Error("Delivery failed");
  }
}
