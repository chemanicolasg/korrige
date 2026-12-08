-- Test público con captación de contactos: un examen abierto puede pedir correo (y teléfono,
-- opcional) con consentimiento expreso antes de enviar. Lo ve solo la academia, en los resultados.
alter table public.ai_quizzes add column if not exists ask_contact boolean not null default false;
alter table public.ai_quiz_attempts
  add column if not exists contact_email text check (contact_email is null or char_length(contact_email) <= 200),
  add column if not exists contact_phone text check (contact_phone is null or char_length(contact_phone) <= 30),
  add column if not exists contact_consent_at timestamptz;
grant update (ask_contact) on public.ai_quizzes to authenticated;

do $$
declare
  def text;
  n int;
  o1 text := $o$'access', q.access, $o$;
  o2 text := $o$p_pin text DEFAULT NULL::text)$o$;
  o3 text := $o$  v_score numeric;
begin$o$;
  o4 text := $o$  v_total := jsonb_array_length(q.questions);$o$;
  o5 text := $o$n_correct, n_wrong, n_blank, score, test_score, cases, status)
  values (q.id, q.org_id, s.id, v_name, v_group, v_clean, v_ok, v_bad, v_blank, v_score, v_test, v_case_rows, case when v_pending then 'pendiente' else 'corregido' end)$o$;
begin
  -- quiz_public dice si hay que pedir el contacto
  select pg_get_functiondef(p.oid) into def from pg_proc p join pg_namespace ns on ns.oid = p.pronamespace where ns.nspname = 'public' and p.proname = 'quiz_public';
  if position(o1 in def) = 0 then raise exception 'quiz_public no tiene la forma esperada'; end if;
  if position('ask_contact' in def) = 0 then
    execute replace(def, o1, o1 || $n$'ask_contact', (q.ask_contact and q.access = 'open'), $n$);
  end if;

  -- quiz_submit recibe el contacto y lo exige si el examen lo pide
  select count(*) into n from pg_proc p join pg_namespace ns on ns.oid = p.pronamespace where ns.nspname = 'public' and p.proname = 'quiz_submit';
  select pg_get_functiondef(p.oid) into def from pg_proc p join pg_namespace ns on ns.oid = p.pronamespace where ns.nspname = 'public' and p.proname = 'quiz_submit' and p.pronargs = 5;
  if n <> 1 or def is null or position(o2 in def) = 0 or position(o3 in def) = 0 or position(o4 in def) = 0 or position(o5 in def) = 0 then
    raise exception 'quiz_submit no tiene la forma esperada';
  end if;
  def := replace(def, o2, $n$p_pin text DEFAULT NULL::text, p_contact jsonb DEFAULT NULL::jsonb)$n$);
  def := replace(def, o3, $n$  v_score numeric;
  v_email text;
  v_phone text;
begin$n$);
  def := replace(def, o4, $n$  if q.ask_contact and q.access = 'open' then
    v_email := lower(left(btrim(coalesce(p_contact ->> 'email', '')), 200));
    v_phone := nullif(left(btrim(regexp_replace(coalesce(p_contact ->> 'phone', ''), '[^0-9+ ]', '', 'g')), 30), '');
    if v_email !~ '^[^@[:space:]]+@[^@[:space:]]+\.[^@[:space:]]+$' or (p_contact ->> 'consent') is distinct from 'true' then
      return jsonb_build_object('status', 'invalid', 'error', 'contact');
    end if;
  end if;
$n$ || o4);
  def := replace(def, o5, $n$n_correct, n_wrong, n_blank, score, test_score, cases, status, contact_email, contact_phone, contact_consent_at)
  values (q.id, q.org_id, s.id, v_name, v_group, v_clean, v_ok, v_bad, v_blank, v_score, v_test, v_case_rows, case when v_pending then 'pendiente' else 'corregido' end, v_email, v_phone, case when v_email is not null then now() end)$n$);
  execute def;
  drop function public.quiz_submit(text, text, text, jsonb, text);
end $$;

revoke execute on function public.quiz_submit(text, text, text, jsonb, text, jsonb) from public, anon, authenticated;
grant execute on function public.quiz_submit(text, text, text, jsonb, text, jsonb) to anon, authenticated, service_role;
