// Edge Function «student-invite»: envía por correo (Resend) a los alumnos de un curso su acceso al
// portal: el enlace personal, su código y quién les ha invitado.
// La llama el profesor desde «Alumnos del curso». Tope: 50 correos por organización cada 24 horas.
//
// Secretos: RESEND_API_KEY (obligatorio), SALES_FROM y APP_URL (opcionales).
import { createClient } from 'npm:@supabase/supabase-js@2';

const APP_URL = (Deno.env.get('APP_URL') ?? 'https://korrige.es').replace(/\/$/, '');
const FROM_ADDRESS = (Deno.env.get('SALES_FROM') ?? 'Korrige <no-reply@korrige.es>').replace(/^.*<([^>]+)>.*$/, '$1');
const ORIGINS = (Deno.env.get('ALLOWED_ORIGINS') ?? 'https://korrige.es,https://www.korrige.es').split(',').map((s) => s.trim());
const MAX_PER_ORG_DAY = 50;
const MIN_GAP_MS = 10 * 60 * 1000;

function cors(req: Request): Record<string, string> {
  const origin = req.headers.get('origin') ?? '';
  const ok = ORIGINS.includes(origin) || /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(origin) || /\.netlify\.app$/.test(origin);
  return {
    'Access-Control-Allow-Origin': ok ? origin : ORIGINS[0],
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
    'Access-Control-Allow-Headers': 'authorization, apikey, content-type, x-client-info',
    Vary: 'Origin',
  };
}
const json = (req: Request, status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { ...cors(req), 'content-type': 'application/json; charset=utf-8' } });
const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const oneLine = (s: string) => s.replace(/[\r\n]+/g, ' ').trim();

/** Color del botón: el de la marca, oscurecido hasta que el texto blanco se lea encima. */
function buttonColor(hex: string | null | undefined): string {
  if (!hex || !/^#[0-9a-f]{6}$/i.test(hex)) return '#2439b0';
  let [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
  const lin = (v: number) => (v / 255 <= 0.03928 ? v / 255 / 12.92 : ((v / 255 + 0.055) / 1.055) ** 2.4);
  const contrast = () => 1.05 / (0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b) + 0.05);
  for (let i = 0; i < 40 && contrast() < 4.5; i++) [r, g, b] = [r, g, b].map((v) => Math.floor(v * 0.94));
  return '#' + [r, g, b].map((v) => v.toString(16).padStart(2, '0')).join('');
}

type Lang = 'es' | 'ca' | 'en';
const T: Record<Lang, { subject: (org: string, course: string) => string; hello: (n: string) => string; body: (inviter: string, course: string, org: string) => string; button: string; code: string; keep: string; link: string; ignore: string; sent: (org: string) => string }> = {
  es: {
    subject: (org, course) => `${org}: tu acceso al curso ${course}`,
    hello: (n) => `Hola, ${n}:`,
    body: (inviter, course, org) => `${inviter} te ha dado acceso al curso «${course}» de ${org}. Desde tu portal puedes hacer los exámenes que te pongan, practicar con test de los temas que elijas y repasar tus fallos. No tienes que crear ninguna cuenta.`,
    button: 'Entrar en mi curso',
    code: 'Tu código personal',
    keep: 'Guárdalo: te sirve para entrar siempre y para todos tus exámenes. No lo compartas.',
    link: 'Si el botón no funciona, copia esta dirección en tu navegador:',
    ignore: 'Si no esperabas este mensaje, puedes ignorarlo.',
    sent: (org) => `Enviado por ${org} a través de Korrige.`,
  },
  ca: {
    subject: (org, course) => `${org}: el teu accés al curs ${course}`,
    hello: (n) => `Hola, ${n}:`,
    body: (inviter, course, org) => `${inviter} t’ha donat accés al curs «${course}» de ${org}. Des del teu portal pots fer els exàmens que et posin, practicar amb tests dels temes que triïs i repassar els teus errors. No has de crear cap compte.`,
    button: 'Entra al meu curs',
    code: 'El teu codi personal',
    keep: 'Guarda’l: et serveix per entrar sempre i per a tots els teus exàmens. No el comparteixis.',
    link: 'Si el botó no funciona, copia aquesta adreça al navegador:',
    ignore: 'Si no esperaves aquest missatge, el pots ignorar.',
    sent: (org) => `Enviat per ${org} a través de Korrige.`,
  },
  en: {
    subject: (org, course) => `${org}: your access to the course ${course}`,
    hello: (n) => `Hi ${n},`,
    body: (inviter, course, org) => `${inviter} has given you access to the course “${course}” at ${org}. From your portal you can take the exams you are set, practise with tests on the topics you choose and review your mistakes. You do not need to create an account.`,
    button: 'Go to my course',
    code: 'Your personal code',
    keep: 'Keep it: you will use it every time and for all your exams. Do not share it.',
    link: 'If the button does not work, copy this address into your browser:',
    ignore: 'If you were not expecting this message, you can ignore it.',
    sent: (org) => `Sent by ${org} through Korrige.`,
  },
};

function emailHtml(t: (typeof T)[Lang], lang: Lang, v: { name: string; inviter: string; course: string; org: string; link: string; pin: string; color: string }): string {
  const cell = 'font-family:Arial,Helvetica,sans-serif;color:#3b4252;';
  return `<!doctype html><html lang="${lang}"><body style="margin:0;padding:0;background:#f8f7f3;">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f8f7f3;padding:32px 12px;"><tr><td align="center">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:520px;background:#ffffff;border:1px solid #dbd6ca;border-top:5px solid ${v.color};">
<tr><td style="padding:26px 32px 0 32px;font-family:Arial,Helvetica,sans-serif;font-size:20px;font-weight:bold;color:#14161b;">${esc(v.org)}</td></tr>
<tr><td style="padding:4px 32px 0 32px;${cell}font-size:14px;color:#6b7280;">${esc(v.course)}</td></tr>
<tr><td style="padding:22px 32px 0 32px;${cell}font-size:15px;line-height:1.55;"><b style="color:#14161b;">${esc(t.hello(v.name))}</b><br /><br />${esc(t.body(v.inviter, v.course, v.org))}</td></tr>
<tr><td style="padding:24px 32px 0 32px;"><a href="${v.link}" style="display:inline-block;background:${v.color};color:#ffffff;font-family:Arial,Helvetica,sans-serif;font-size:15px;font-weight:bold;text-decoration:none;padding:13px 22px;border-radius:6px;">${esc(t.button)}</a></td></tr>
<tr><td style="padding:24px 32px 0 32px;${cell}font-size:13px;">${esc(t.code)}<br /><span style="display:inline-block;margin-top:6px;padding:8px 14px;background:#f8f7f3;border:1px solid #dbd6ca;border-radius:6px;font-family:'Courier New',monospace;font-size:22px;font-weight:bold;letter-spacing:4px;color:#14161b;">${esc(v.pin)}</span><br /><span style="display:inline-block;margin-top:8px;color:#6b7280;line-height:1.5;">${esc(t.keep)}</span></td></tr>
<tr><td style="padding:22px 32px 24px 32px;${cell}font-size:12px;line-height:1.5;color:#6b7280;">${esc(t.link)}<br /><a href="${v.link}" style="color:${v.color};word-break:break-all;">${v.link}</a></td></tr>
<tr><td style="padding:16px 32px 24px 32px;${cell}font-size:12px;line-height:1.5;color:#6b7280;border-top:1px solid #ece9e1;">${esc(t.ignore)}<br />${esc(t.sent(v.org))}</td></tr>
</table></td></tr></table></body></html>`;
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors(req) });
  if (req.method !== 'POST') return json(req, 405, { ok: false, error: 'method' });
  const auth = req.headers.get('authorization');
  if (!auth) return json(req, 401, { ok: false, error: 'auth' });

  let courseId = '';
  let ids: string[] = [];
  try {
    const body = await req.json();
    courseId = String(body.course_id ?? '');
    ids = [...new Set((Array.isArray(body.student_ids) ? body.student_ids : []).map((x: unknown) => String(x ?? '').toLowerCase()))] as string[];
  } catch {
    return json(req, 400, { ok: false, error: 'json' });
  }
  if (!UUID.test(courseId)) return json(req, 400, { ok: false, error: 'course_id' });
  if (!ids.length || ids.length > 200 || !ids.every((id) => UUID.test(id))) return json(req, 400, { ok: false, error: 'student_ids' });

  // todo se consulta con la sesión de quien llama: RLS decide qué puede ver
  const db = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_ANON_KEY')!, { global: { headers: { Authorization: auth } }, auth: { persistSession: false } });
  const { data: userData } = await db.auth.getUser();
  const userId = userData?.user?.id;
  if (!userId) return json(req, 401, { ok: false, error: 'auth' });
  const { data: course } = await db.from('ai_folders').select('id, org_id, parent_id, name, practice, practice_code, lang').eq('id', courseId).maybeSingle();
  if (!course || course.parent_id) return json(req, 404, { ok: false, error: 'not_found' });
  const { data: member } = await db.rpc('is_org_member', { p_org: course.org_id });
  if (!member) return json(req, 403, { ok: false, error: 'forbidden' });
  if (!course.practice || !course.practice_code) return json(req, 409, { ok: false, error: 'portal_closed' });

  const key = Deno.env.get('RESEND_API_KEY');
  if (!key) return json(req, 503, { ok: false, error: 'email_not_configured' });

  // solo alumnos de esta organización, matriculados en el curso y con correo
  const [{ data: studs }, { data: enr }, { data: org }, { data: me }] = await Promise.all([
    db.from('ai_students').select('id, org_id, name, pin, email, preview').in('id', ids),
    db.from('ai_enrollments').select('student_id').eq('folder_id', course.id).in('student_id', ids),
    db.from('organizations').select('name, brand_color').eq('id', course.org_id).maybeSingle(),
    db.from('profiles').select('full_name, email').eq('id', userId).maybeSingle(),
  ]);
  const enrolled = new Set((enr ?? []).map((e) => e.student_id));
  const targets = (studs ?? []).filter((s) => s.org_id === course.org_id && !s.preview && s.email && enrolled.has(s.id));
  if (!targets.length) return json(req, 400, { ok: false, error: 'no_emails' });

  // Tope: 50 correos por organización cada 24 horas, y no repetir a la misma dirección en 10 minutos.
  // El registro va en una tabla solo del servicio.
  const admin = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, { auth: { persistSession: false } });
  const dayAgo = new Date(Date.now() - 24 * 3600 * 1000).toISOString();
  const { data: sends, error: sendsError } = await admin.from('ai_student_invite_sends').select('email, sent_at').eq('org_id', course.org_id).gte('sent_at', dayAgo);
  if (sendsError) {
    console.error('student-invite: no se pudo leer el registro de envíos', sendsError.message);
    return json(req, 503, { ok: false, error: 'email_failed' });
  }
  let left = MAX_PER_ORG_DAY - (sends ?? []).length;
  if (left <= 0) return json(req, 429, { ok: false, error: 'rate_org' });
  const recent = new Set((sends ?? []).filter((x) => Date.now() - new Date(x.sent_at).getTime() < MIN_GAP_MS).map((x) => x.email));

  const lang: Lang = course.lang === 'ca' || course.lang === 'en' ? course.lang : 'es';
  const t = T[lang];
  const orgName = oneLine(org?.name ?? 'Korrige');
  const inviter = oneLine(me?.full_name || orgName);
  const color = buttonColor(org?.brand_color);
  let sent = 0;
  let failed = 0;
  let waiting = 0;
  let overQuota = 0;
  for (const s of targets) {
    const email = String(s.email).toLowerCase();
    if (recent.has(email)) {
      waiting++;
      continue;
    }
    if (left <= 0) {
      overQuota++;
      continue;
    }
    // se anota antes de enviar: los intentos fallidos también cuentan
    const { error: logError } = await admin.from('ai_student_invite_sends').insert({ org_id: course.org_id, student_id: s.id, email, sent_by: userId });
    if (logError) {
      failed++;
      continue;
    }
    left--;
    recent.add(email);
    const link = `${APP_URL}/p/${course.practice_code}/${s.pin}`;
    const v = { name: oneLine(s.name), inviter, course: oneLine(course.name), org: orgName, link, pin: s.pin, color };
    const res = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: { Authorization: `Bearer ${key}`, 'content-type': 'application/json' },
      body: JSON.stringify({
        from: `${orgName.replace(/[<>"]/g, '')} (Korrige) <${FROM_ADDRESS}>`,
        to: [email],
        ...(me?.email ? { reply_to: me.email } : {}),
        subject: t.subject(orgName, v.course),
        html: emailHtml(t, lang, v),
        text: `${t.hello(v.name)}\n\n${t.body(inviter, v.course, orgName)}\n\n${t.button}: ${link}\n\n${t.code}: ${s.pin}\n${t.keep}\n\n${t.ignore}\n${t.sent(orgName)}`,
      }),
    });
    if (!res.ok) {
      console.error('student-invite: Resend respondió', res.status, await res.text());
      failed++;
      continue;
    }
    sent++;
    await admin.from('ai_students').update({ invited_at: new Date().toISOString() }).eq('id', s.id);
  }
  return json(req, 200, { ok: true, sent, failed, waiting, over_quota: overQuota, left });
});
