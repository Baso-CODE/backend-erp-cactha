// Pure rendering only: never sends or logs email content.
function escapeHtml(text:string) {
 return text.replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]??c));
}
export function renderInvitationEmail(origin:string,token:string,name:string|null){
 const url=new URL(origin);
 if(url.origin!==origin||!["https:","http:"].includes(url.protocol)||!/^[a-f0-9]{64}$/.test(token))throw new Error("Invalid invitation email configuration");
 // appOrigin() separately enforces production HTTPS and configured origin allowlist.
 const link=`${origin}/activate-account#token=${token}`;
 const cleaned=name?.trim()??"";
 const safeName=cleaned&&cleaned.length<=120&&!/[\r\n\x00]/.test(name??"")?cleaned:"";
 const hello=safeName?`Halo ${safeName},`:"Halo,";
 // Named legacy invitations can still be activated by the old form.
 const instructions=name===null?"Isi nama lengkap Anda, lalu buat password pribadi untuk mengaktifkan akun.":"Buat password pribadi untuk mengaktifkan akun. Isi nama lengkap jika diminta.";
 const subject="Undangan aktivasi akun Catha ERP";
 const textBody=`${hello}\n\nAnda diundang untuk menggunakan Catha ERP.\n${instructions}\n\nAktifkan akun melalui tautan berikut:\n${link}\n\nTautan berlaku 24 jam dan hanya dapat digunakan sekali. Jangan bagikan tautan ini kepada siapa pun. Catha tidak meminta Anda mengirimkan password melalui email.\n\nJika Anda tidak mengharapkan undangan ini, abaikan email atau hubungi administrator Catha.\n\nTim Catha ERP`;
 const htmlBody=`<!doctype html>
<html lang="id"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Catha ERP</title></head>
<body style="margin:0;background:#f4f4f5;color:#18181b;font-family:Arial,sans-serif">
<table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="background:#f4f4f5"><tr><td align="center" style="padding:24px 12px">
<table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="max-width:560px;background:#fff;border:1px solid #e4e4e7;border-radius:12px">
<tr><td style="padding:22px 26px;border-bottom:1px solid #e4e4e7"><strong style="font-size:19px;color:#18181b">Catha ERP</strong></td></tr>
<tr><td style="padding:26px;font-size:15px;line-height:1.6">
<h1 style="margin:0 0 16px;font-size:24px;line-height:1.3;color:#18181b">Aktifkan akun Anda</h1>
<p style="margin:0 0 12px">${escapeHtml(hello)}</p><p style="margin:0 0 20px">Anda diundang untuk menggunakan Catha ERP. ${escapeHtml(instructions)}</p>
<p style="margin:0 0 20px"><a href="${escapeHtml(link)}" style="display:inline-block;background:#facc15;color:#18181b;text-decoration:none;font-weight:bold;padding:13px 22px;border-radius:8px">Aktifkan Akun</a></p>
<p style="margin:0 0 8px;font-size:13px;color:#52525b">Jika tombol tidak berfungsi, salin tautan berikut ke browser:</p>
<p style="margin:0 0 22px;font-size:12px;word-break:break-all;color:#27272a">${escapeHtml(link)}</p>
<p style="margin:0 0 12px;padding:12px;background:#f4f4f5;border-radius:6px;font-size:13px">Tautan berlaku 24 jam dan hanya dapat digunakan sekali. Jangan bagikan tautan atau kirim password melalui email.</p>
<p style="margin:0;font-size:13px;color:#52525b">Jika Anda tidak mengharapkan undangan ini, abaikan email atau hubungi administrator Catha.</p>
<p style="margin:22px 0 0;font-size:14px">Tim Catha ERP</p></td></tr>
</table></td></tr></table></body></html>`;
 return {subject,textBody,htmlBody};
}
