require("dotenv").config();

const nodemailer = require("nodemailer");

async function main() {
  const user = process.env.SMTP_USER;
  const pass = process.env.SMTP_PASS?.replace(/\s/g, "");
  const recipient = process.env.EMAIL_TEST_RECIPIENT;

  if (!user || !pass || !recipient) {
    throw new Error(
      "SMTP_USER, SMTP_PASS dan EMAIL_TEST_RECIPIENT wajib diisi.",
    );
  }

  const port = Number(process.env.SMTP_PORT || 587);
  const secure = process.env.SMTP_SECURE === "true";

  const transporter = nodemailer.createTransport({
    host: process.env.SMTP_HOST || "smtp.gmail.com",
    port,
    secure,
    requireTLS: !secure,

    auth: {
      user,
      pass,
    },

    connectionTimeout: 15000,
    greetingTimeout: 15000,
    socketTimeout: 30000,
  });

  console.log("=== SMTP VERIFICATION ===");

  await transporter.verify();

  console.log("SMTP connection: SUCCESS");

  console.log("=== SENDING TEST EMAIL ===");

  const result = await transporter.sendMail({
    from: {
      name: process.env.MAIL_FROM_NAME || "Catha ERP Notification",
      address: user,
    },

    to: recipient,

    subject: "[Catha ERP] Project Deadline Notification Test",

    text: [
      "Catha ERP Notification System",
      "",
      "SMTP configuration is working.",
      "",
      "This is a test email for the Project Deadline Notification feature.",
    ].join("\n"),

    html: `
      <!DOCTYPE html>
      <html lang="en">
        <body style="margin:0;padding:24px;background:#f4f4f5;font-family:Arial,sans-serif;color:#18181b;">
          <div style="max-width:600px;margin:auto;background:#ffffff;border:1px solid #e4e4e7;border-radius:12px;overflow:hidden;">
            <div style="background:#ffbf00;padding:24px;">
              <h1 style="margin:0;font-size:22px;">Catha ERP</h1>
              <p style="margin:6px 0 0;font-size:14px;">Agency Operations Notification</p>
            </div>
            <div style="padding:24px;">
              <h2 style="margin-top:0;font-size:20px;">Email Notification Test</h2>
              <p>Hello Catha Digital Team,</p>
              <p>SMTP configuration is working successfully.</p>
              <p>This email confirms that Catha ERP can send automated project deadline notifications.</p>
              <hr style="border:none;border-top:1px solid #e4e4e7;margin:24px 0;">
              <p style="color:#71717a;font-size:12px;">This is an automated test message from Catha ERP.</p>
            </div>
          </div>
        </body>
      </html>
    `,
  });

  console.log("Email accepted by SMTP server.");
  console.log("Message ID:", result.messageId);
  console.log("Accepted:", result.accepted);
  console.log("Rejected:", result.rejected);

  if (result.accepted.length === 0) {
    throw new Error("SMTP server did not accept the recipient.");
  }
}

main().catch((error) => {
  console.error("Email test failed:", error.code || error.name);
  console.error(error.message);
  process.exitCode = 1;
});
