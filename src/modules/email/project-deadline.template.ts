/** HTML-only presentation; never changes recipient, event key, or subject. */
export type DeadlineTemplateInput = {
  days: 7 | 3 | 1 | 0 | -1;
  greeting: string;
  projectCode: string;
  projectName: string;
  clientName: string;
  managerName: string;
  deadline: string;
  status: string;
  projectUrl: string;
};
const copy = {
  7: { title: "Project Deadline Reminder", label: "7 days remaining", accent: "#1d4ed8", tint: "#eff6ff", message: "Please review the project timeline and plan the remaining deliverables." },
  3: { title: "Project Deadline Reminder", label: "3 days remaining", accent: "#854d0e", tint: "#fefce8", message: "Please check the remaining deliverables and resolve any blockers before the deadline." },
  1: { title: "Project Deadline Tomorrow", label: "1 day remaining", accent: "#9a3412", tint: "#fff7ed", message: "Please prioritize the remaining deliverables and confirm readiness for tomorrow's deadline." },
  0: { title: "Project Deadline Today", label: "Due today", accent: "#991b1b", tint: "#fef2f2", message: "The project is due today. Please review its progress and coordinate the final deliverables." },
  [-1]: { title: "Project Overdue", label: "1 day overdue", accent: "#991b1b", tint: "#fef2f2", message: "The scheduled deadline has passed. Please review the remaining deliverables and coordinate the next steps." },
} as const;
const statuses: Record<string, string> = {
  PLANNING: "Planning", IN_PROGRESS: "In Progress", INTERNAL_REVIEW: "Internal Review",
  PENDING_CLIENT_APPROVAL: "Pending Client Approval", CLIENT_REVISION: "Client Revision",
};
export function escapeEmailHtml(value: string): string {
  const entities: Record<string, string> = {"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"};
  return value.replace(/[&<>"']/g, char => entities[char]);
}
function projectLink(value: string): string {
  const url = new URL(value);
  if (url.protocol !== "https:" || url.username || url.password || url.search || url.hash || !/^\/internal\/projects\/[^/]+$/.test(url.pathname)) throw new Error("Invalid project link");
  return escapeEmailHtml(url.href);
}
function formatDeadline(value: string): string {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) throw new Error("Invalid deadline date");
  const date = new Date(`${value}T00:00:00Z`);
  if (!Number.isFinite(date.getTime()) || date.toISOString().slice(0,10) !== value) throw new Error("Invalid deadline date");
  return `${new Intl.DateTimeFormat("en-GB", { day:"numeric",month:"long",year:"numeric",timeZone:"UTC" }).format(date)} (WIB)`;
}
export function renderProjectDeadlineHtml(input: DeadlineTemplateInput): string {
  const theme = copy[input.days];
  if (!theme) throw new Error("Unsupported deadline milestone");
  const e = escapeEmailHtml;
  const link = projectLink(input.projectUrl);
  const fields = [
    ["Project code",input.projectCode], ["Client",input.clientName],
    ["Project manager",input.managerName], ["Target end date",formatDeadline(input.deadline)],
    ["Project status",statuses[input.status] ?? input.status],
  ];
  const rows = fields.map(([label,value]) => `<tr><td style="padding:12px 16px;border-bottom:1px solid #e8e8e8;font-family:Arial,Helvetica,sans-serif;font-size:12px;line-height:18px;color:#646464;"><span style="display:block;margin-bottom:3px;">${e(label)}</span><strong style="display:block;font-size:14px;line-height:21px;color:#202020;font-weight:600;overflow-wrap:anywhere;word-break:break-word;">${e(value)}</strong></td></tr>`).join("");
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${e(theme.title)}</title></head>
<body style="margin:0;padding:0;background-color:#f4f4f4;color:#202020;font-family:Arial,Helvetica,sans-serif;-webkit-text-size-adjust:100%;">
<div style="display:none;font-size:1px;line-height:1px;max-height:0;max-width:0;opacity:0;overflow:hidden;mso-hide:all;">${e(theme.label)} — ${e(input.projectCode)} · ${e(input.projectName)}</div>
<table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" bgcolor="#f4f4f4" style="background-color:#f4f4f4;"><tr><td align="center" style="padding:24px 12px;">
<table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" bgcolor="#ffffff" style="max-width:600px;background-color:#ffffff;border:1px solid #dedede;border-radius:12px;border-collapse:separate;table-layout:fixed;">
<tr><td bgcolor="#ffbf00" style="padding:22px 24px;background-color:#ffbf00;border-radius:11px 11px 0 0;"><div style="font-size:23px;line-height:30px;font-weight:700;color:#171717;">Catha Digital</div><div style="font-size:12px;line-height:19px;color:#333333;">ERP &middot; Agency Operations Management</div></td></tr>
<tr><td style="padding:26px 24px 28px;">
<p style="margin:0 0 8px;font-size:11px;line-height:17px;font-weight:700;letter-spacing:1px;color:#646464;">PROJECT NOTIFICATION</p>
<h1 style="margin:0 0 16px;font-size:23px;line-height:30px;color:#202020;">${e(theme.title)}</h1>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin-bottom:20px;"><tr><td bgcolor="${theme.tint}" style="background-color:${theme.tint};border-left:4px solid ${theme.accent};padding:12px 14px;font-size:14px;line-height:21px;color:${theme.accent};font-weight:700;">${e(theme.label)}</td></tr></table>
<p style="margin:0 0 10px;font-size:14px;line-height:22px;color:#202020;">Hello ${e(input.greeting)},</p>
<p style="margin:0 0 22px;font-size:14px;line-height:22px;color:#444444;">${e(theme.message)}</p>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="border:1px solid #dedede;border-radius:8px;table-layout:fixed;border-collapse:separate;"><tr><td bgcolor="#fafafa" style="padding:16px;border-bottom:1px solid #dedede;background-color:#fafafa;font-size:17px;line-height:24px;color:#202020;font-weight:700;overflow-wrap:anywhere;word-break:break-word;">${e(input.projectName)}</td></tr>${rows}</table>
<table role="presentation" cellpadding="0" cellspacing="0" border="0" style="margin-top:24px;"><tr><td bgcolor="#ffbf00" style="background-color:#ffbf00;border-radius:6px;"><a href="${link}" style="display:inline-block;padding:13px 20px;font-size:14px;line-height:20px;font-weight:700;color:#171717;text-decoration:none;">View Project Details &rarr;</a></td></tr></table>
<p style="margin:14px 0 0;font-size:12px;line-height:19px;color:#646464;overflow-wrap:anywhere;word-break:break-word;">If the button does not work, open <a href="${link}" style="color:#1d4ed8;text-decoration:underline;">${link}</a> in your browser. ERP login and project access are required.</p>
</td></tr><tr><td bgcolor="#fafafa" style="background-color:#fafafa;border-top:1px solid #e8e8e8;padding:18px 24px;border-radius:0 0 11px 11px;font-size:12px;line-height:19px;color:#646464;">This is an automated notification from Catha ERP.<br>Catha Digital &mdash; Optimize Branding Experience</td></tr></table>
</td></tr></table></body></html>`;
}
