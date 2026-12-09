-- 1) Editar preguntas del banco: el profesorado puede corregir el contenido y el tema.
grant update (payload, topic) on public.ai_items to authenticated;

-- 2) Revisión de los casos por el profesor: si el examen lo pide, la corrección de la IA no se
--    enseña al alumno hasta que el profesor la publica (y puede ajustar la nota antes).
alter table public.ai_quizzes add column if not exists review_cases boolean not null default false;
grant update (review_cases) on public.ai_quizzes to authenticated;
alter table public.ai_quiz_attempts drop constraint if exists ai_quiz_attempts_status_check;
alter table public.ai_quiz_attempts add constraint ai_quiz_attempts_status_check check (status in ('pendiente', 'corrigiendo', 'revision', 'corregido'));

do $$
declare
  def text;
  o1 text := $o$'pending', a.status <> 'corregido',$o$;
  o2 text := $o$'score', a.score,$o$;
  o3 text := $o$'grading', (select c -> 'payload' from$o$;
begin
  select pg_get_functiondef(p.oid) into def from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and p.proname = 'quiz_attempt_view';
  if position('in_review' in def) > 0 then return; end if;
  if position(o1 in def) = 0 or position(o2 in def) = 0 or position(o3 in def) = 0 then raise exception 'quiz_attempt_view no tiene la forma esperada'; end if;
  def := replace(def, o1, $n$'pending', a.status not in ('corregido', 'revision'), 'in_review', a.status = 'revision',$n$);
  def := replace(def, o2, $n$'score', case when a.status = 'revision' then null else a.score end,$n$);
  def := replace(def, o3, $n$'grading', (select case when a.status = 'revision' then null else c -> 'payload' end from$n$);
  execute def;
end $$;

/**
 * El profesor publica (o corrige) la nota de los casos de un intento. p_notes es opcional:
 * [{ "q": posición de la pregunta, "nota": 0-10 }] para cambiar la nota que puso la IA.
 * Recalcula la nota final con el peso de los casos del examen y deja el intento como corregido.
 */
create or replace function public.quiz_publish(p_attempt uuid, p_notes jsonb default null) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  a public.ai_quiz_attempts;
  q public.ai_quizzes;
  v_cases jsonb;
  v_n int;
  v_avg numeric;
  v_score numeric;
begin
  select * into a from public.ai_quiz_attempts x where x.id = p_attempt;
  if not found or not public.has_ai(a.org_id) then
    return jsonb_build_object('status', 'not_found');
  end if;
  if a.status not in ('revision', 'corregido') then
    return jsonb_build_object('status', 'pending');
  end if;
  select * into q from public.ai_quizzes x where x.id = a.quiz_id;
  select coalesce(jsonb_agg(case when n.nota is null then c else c || jsonb_build_object('nota', n.nota, 'nota_ia', coalesce(c -> 'nota_ia', c -> 'nota')) end order by (c ->> 'q')::int), '[]'::jsonb),
         count(*), avg(coalesce(n.nota, (c ->> 'nota')::numeric))
  into v_cases, v_n, v_avg
  from jsonb_array_elements(coalesce(a.cases, '[]'::jsonb)) c
  left join lateral (
    select round(least(10, greatest(0, (x ->> 'nota')::numeric)), 2) as nota
    from jsonb_array_elements(case when jsonb_typeof(p_notes) = 'array' then p_notes else '[]'::jsonb end) x
    where (x ->> 'q') = (c ->> 'q') and (x ->> 'nota') ~ '^[0-9]+(\.[0-9]+)?$'
    limit 1
  ) n on true;
  v_score := case
    when v_n = 0 then coalesce(a.test_score, 0)
    when a.test_score is null then v_avg
    else a.test_score * (1 - q.case_weight) + v_avg * q.case_weight
  end;
  v_score := round(least(10, greatest(0, v_score)), 2);
  update public.ai_quiz_attempts set cases = v_cases, score = v_score, status = 'corregido', status_at = now() where id = a.id;
  return jsonb_build_object('status', 'ok', 'score', v_score);
end $$;
revoke execute on function public.quiz_publish(uuid, jsonb) from public, anon;
grant execute on function public.quiz_publish(uuid, jsonb) to authenticated, service_role;
