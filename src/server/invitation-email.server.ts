import { config } from '~/config';
import { escapeXml } from '~/board/export';

const { colors } = config;

/** The invitation, in plain words. The app never adds tracking to it. */
export function invitationEmail(input: {
  to: string;
  from: string;
  title: string;
  role: 'look' | 'edit';
  address: string;
}) {
  const from = input.from.replace(/\s+/g, ' ').trim().slice(0, 60);
  const title = input.title.replace(/\s+/g, ' ').trim().slice(0, 80);
  const can =
    input.role === 'edit'
      ? 'You can draw, write, and move things. You don’t need an account.'
      : 'You can look around and follow along. You don’t need an account.';
  const button = input.role === 'edit' ? 'Open the board' : 'Look at the board';
  const e = escapeXml;
  return {
    to: input.to,
    subject: `${from} invited you to the board “${title}”`,
    text: `${from} invited you to the board “${title}” on ${config.name}.\n\n${can}\n\n${button}: ${input.address}\n\nAnyone with this link can open the board, so share it with care. If you don’t know ${from}, you can ignore this email.`,
    html: `<!doctype html><html lang="en"><body style="margin:0;background:${colors.enamel};padding:32px 16px;font-family:Archivo,'Helvetica Neue',Arial,sans-serif;color:${colors.text}">
<table role="presentation" width="100%" style="max-width:520px;margin:0 auto;border-collapse:collapse">
<tr><td style="background:#ffffff;border:1px solid ${colors.line};border-bottom:0;padding:32px 28px">
<p style="margin:0 0 20px;font-size:15px;font-weight:700">${e(config.name)}</p>
<h1 style="margin:0 0 14px;font-size:24px;line-height:1.25;font-weight:700">${e(from)} invited you to the board “${e(title)}”</h1>
<p style="margin:0 0 24px;font-size:16px;line-height:1.55">${can}</p>
<p style="margin:0 0 24px"><a href="${e(input.address)}" style="display:inline-block;background:${colors.text};color:#ffffff;text-decoration:none;font-size:16px;font-weight:600;padding:13px 20px;border-radius:3px">${button}</a></p>
<p style="margin:0;font-size:14px;line-height:1.55;color:${colors.quiet}">Anyone with this link can open the board, so share it with care. If you don’t know ${e(from)}, you can ignore this email.</p>
</td></tr>
<tr><td style="background:${colors.aluminum};border:1px solid ${colors.aluminumDark};height:12px;line-height:12px;font-size:0">&nbsp;</td></tr>
</table></body></html>`
  };
}
