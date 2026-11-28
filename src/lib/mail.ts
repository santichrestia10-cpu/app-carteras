/**
 * Envío de mails de la app (reporte mensual).
 *
 * Usa SMTP, así sirve con cualquier servicio: una cuenta de Gmail con "contraseña de aplicación",
 * Resend, Brevo, etc. Los datos van en variables de entorno de Vercel (las carga Jorge, no van al repo):
 *   SMTP_HOST, SMTP_PORT (465 por defecto), SMTP_USER, SMTP_PASS y MAIL_FROM ("Carteras <avisos@dominio>").
 */
import "server-only";
import nodemailer from "nodemailer";

export interface Mail {
  to: string;
  subject: string;
  html: string;
  text: string;
  attachments?: { filename: string; content: Buffer; contentType?: string }[];
}

/** ¿Están cargados los datos para enviar? Si no, la app funciona igual pero no manda mails. */
export const mailConfigured = () => Boolean(process.env.SMTP_HOST && process.env.SMTP_USER && process.env.SMTP_PASS && process.env.MAIL_FROM);

export async function sendMail(mail: Mail): Promise<void> {
  if (!mailConfigured()) throw new Error("El envío de mails no está configurado.");
  const port = Number(process.env.SMTP_PORT || 465);
  const transport = nodemailer.createTransport({
    host: process.env.SMTP_HOST, port, secure: port === 465,
    auth: { user: process.env.SMTP_USER, pass: process.env.SMTP_PASS },
    connectionTimeout: 15_000, socketTimeout: 20_000,
  });
  await transport.sendMail({ from: process.env.MAIL_FROM, ...mail });
}
