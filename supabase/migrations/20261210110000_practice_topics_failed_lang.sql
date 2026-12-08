-- Korrige · portal del alumno: temas que activa el profesor, repaso de fallos e idioma del curso
--   · El profesor decide qué temas del curso se pueden practicar (por defecto, todos).
--   · «Repasar mis fallos»: un test con las preguntas que el alumno falló o dejó en blanco la última
--     vez que le salieron, en la práctica o en un examen del curso.
--   · Cada curso puede fijar su idioma: es el de las páginas del alumno (que él puede cambiar) y el
--     de las preguntas que genera la IA.

alter table public.ai_folders
  add column practice_off boolean not null default false,
  add column lang text check (lang in ('es', 'ca', 'en'));
grant update (practice_off, lang) on public.ai_folders to authenticated;

-- Carpetas de un curso que se pueden practicar: todo el árbol, menos lo que cuelga de una desactivada
create function public.ai_practice_folders(p_course uuid) returns setof uuid
language sql stable security definer set search_path = public as $$
  with recursive sub as (
    select f.id from public.ai_folders f where f.id = p_course
    union all
    select f.id from public.ai_folders f join sub on f.parent_id = sub.id where not f.practice_off
  )
  select id from sub;
$$;

-- Preguntas tipo test que el alumno tiene pendientes: la última vez que le salió cada una (en la
-- práctica o en un examen del curso) la falló o la dejó en blanco. Se identifican por su enunciado.
create function public.practice_failed(p_student uuid, p_course uuid) returns setof jsonb
language sql stable security definer set search_path = public as $$
  with answered as (
    select e.q, x.answers -> (e.n - 1)::int as a, x.submitted_at as at
    from public.ai_practice_sessions x, jsonb_array_elements(x.questions) with ordinality as e (q, n)
    where x.student_id = p_student and x.course_id = p_course and x.submitted_at is not null
    union all
    select e.q, a.answers -> (e.n - 1)::int, a.submitted_at
    from public.ai_quiz_attempts a join public.ai_quizzes z on z.id = a.quiz_id, jsonb_array_elements(z.questions) with ordinality as e (q, n)
    where a.student_id = p_student and z.course_id = p_course and coalesce(e.q ->> 'tipo', 'test') <> 'desarrollo'
  ), latest as (
    select distinct on (q ->> 'enunciado') q, a from answered order by q ->> 'enunciado', at desc
  )
  select jsonb_build_object(
    'enunciado', q ->> 'enunciado', 'opciones', q -> 'opciones', 'correcta', (q ->> 'correcta')::int,
    'explicacion', coalesce(q ->> 'explicacion', ''), 'fundamento', coalesce(q ->> 'fundamento', ''),
    'origen', coalesce(q ->> 'origen', ''), 'tema', coalesce(q ->> 'tema', ''))
  from latest
  where (q ->> 'correcta') ~ '^[0-9]$' and jsonb_typeof(q -> 'opciones') = 'array'
    and (jsonb_typeof(a) is distinct from 'number' or (a #>> '{}')::int <> (q ->> 'correcta')::int);
$$;

create or replace function public.practice_info(p_code text, p_pin text default null) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare
  w record;
begin
  select * into w from public.practice_who(p_code, p_pin);
  if (w.course).id is null then
    return jsonb_build_object('status', 'not_found');
  end if;
  if (w.student).id is null then
    return jsonb_build_object('status', case when coalesce(p_pin, '') = '' then 'need_pin' else 'bad_pin' end,
      'course', (w.course).name, 'lang', (w.course).lang, 'org', (select o.name from public.organizations o where o.id = (w.course).org_id));
  end if;
  return jsonb_build_object(
    'status', 'ok',
    'course', (w.course).name,
    'lang', (w.course).lang,
    'org', (select o.name from public.organizations o where o.id = (w.course).org_id),
    'student', jsonb_build_object('name', (w.student).name, 'group', (w.student).group_label),
    'exam_format', (w.course).exam_format,
    -- temas activados con preguntas tipo test (las que están en el propio curso van como «sin tema»)
    'topics', coalesce((
      select jsonb_agg(jsonb_build_object('id', t.id, 'name', t.name, 'n', t.n))
      from (
        select f.id, f.name, count(*) as n
        from public.ai_items i join public.ai_folders f on f.id = i.folder_id
        where i.kind = 'test' and i.folder_id in (select public.ai_practice_folders((w.course).id)) and i.folder_id <> (w.course).id
        group by f.id, f.name
      ) t), '[]'::jsonb),
    'loose', (select count(*) from public.ai_items i where i.kind = 'test' and i.folder_id = (w.course).id),
    'failed', (select count(*) from public.practice_failed((w.student).id, (w.course).id)),
    'quizzes', coalesce((
      select jsonb_agg(jsonb_build_object('code', q.code, 'title', q.title, 'questions', jsonb_array_length(q.questions), 'minutes', q.minutes,
        'max_attempts', q.max_attempts,
        'used', (select count(*) from public.ai_quiz_attempts a where a.quiz_id = q.id and a.student_id = (w.student).id),
        'best', (select max(a.score) from public.ai_quiz_attempts a where a.quiz_id = q.id and a.student_id = (w.student).id and a.status = 'corregido')) order by q.created_at desc)
      from public.ai_quizzes q
      where q.course_id = (w.course).id and q.open
        and (q.access = 'open' or q.group_filter = '' or lower(q.group_filter) = lower((w.student).group_label))), '[]'::jsonb),
    'history', coalesce((
      select jsonb_agg(jsonb_build_object('at', s.submitted_at, 'n', jsonb_array_length(s.questions), 'ok', s.n_correct, 'score', s.score) order by s.submitted_at desc)
      from (select * from public.ai_practice_sessions x where x.student_id = (w.student).id and x.course_id = (w.course).id and x.submitted_at is not null order by x.submitted_at desc limit 20) s), '[]'::jsonb),
    'by_topic', coalesce((
      select jsonb_agg(jsonb_build_object('topic', r.topic, 'n', r.n, 'ok', r.ok))
      from (
        select e ->> 'tema' as topic, count(*) as n, count(*) filter (where (e ->> 'ok')::boolean) as ok
        from public.ai_practice_sessions x, jsonb_array_elements(x.results) e
        where x.student_id = (w.student).id and x.course_id = (w.course).id and x.results is not null and coalesce(e ->> 'tema', '') <> ''
        group by 1
      ) r), '[]'::jsonb)
  );
end $$;

-- Empieza un test: al azar de los temas elegidos (p_mode 'azar') o con sus fallos pendientes ('fallos')
drop function public.practice_start(text, text, uuid[], int);
create function public.practice_start(p_code text, p_pin text, p_folders uuid[], p_n int, p_mode text default 'azar') returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  w record;
  v_n int := least(greatest(coalesce(p_n, 10), 1), 100);
  v_questions jsonb;
  v_id uuid;
begin
  select * into w from public.practice_who(p_code, p_pin);
  if (w.student).id is null then
    return jsonb_build_object('status', 'not_found');
  end if;
  if (select count(*) from public.ai_practice_sessions s where s.student_id = (w.student).id and s.created_at > now() - interval '24 hours') >= 200 then
    return jsonb_build_object('status', 'limit');
  end if;
  if p_mode = 'fallos' then
    select jsonb_agg(f.q) into v_questions
    from (select q from public.practice_failed((w.student).id, (w.course).id) q order by random() limit v_n) f;
  else
    select jsonb_agg(jsonb_build_object(
        'enunciado', p.payload ->> 'enunciado', 'opciones', p.payload -> 'opciones', 'correcta', (p.payload ->> 'correcta')::int,
        'explicacion', coalesce(p.payload ->> 'explicacion', ''), 'fundamento', coalesce(p.payload ->> 'fundamento', ''),
        'origen', coalesce(p.payload ->> 'origen', ''),
        'tema', case when p.folder_id = (w.course).id then '' else p.folder_name end))
      into v_questions
    from (
      select i.payload, i.folder_id, f.name as folder_name
      from public.ai_items i join public.ai_folders f on f.id = i.folder_id
      where i.kind = 'test' and i.org_id = (w.course).org_id
        and i.folder_id in (select public.ai_practice_folders((w.course).id))
        and (p_folders is null or cardinality(p_folders) = 0
             or i.folder_id in (select t from unnest(p_folders) r, lateral public.ai_folder_tree(r) t))
        and jsonb_typeof(i.payload -> 'opciones') = 'array' and (i.payload ->> 'correcta') ~ '^[0-9]$'
      order by random() limit v_n
    ) p;
  end if;
  if v_questions is null then
    return jsonb_build_object('status', 'empty');
  end if;
  insert into public.ai_practice_sessions (org_id, course_id, student_id, questions)
  values ((w.course).org_id, (w.course).id, (w.student).id, v_questions) returning id into v_id;
  return jsonb_build_object('status', 'ok', 'session', v_id,
    'questions', (select jsonb_agg(jsonb_build_object('enunciado', e ->> 'enunciado', 'opciones', e -> 'opciones', 'tema', e ->> 'tema') order by n)
                  from jsonb_array_elements(v_questions) with ordinality as t (e, n)));
end $$;

-- El examen en línea dice en qué idioma mostrarse: el del curso al que pertenece
do $do$
declare
  v_def text := pg_get_functiondef('public.quiz_public(text,text)'::regprocedure);
  v_old constant text := '''access'', q.access,';
begin
  if position(v_old in v_def) = 0 then
    raise exception 'No se encuentra el punto de inserción en quiz_public';
  end if;
  if position('''lang''' in v_def) = 0 then
    execute replace(v_def, v_old, v_old || ' ''lang'', (select f.lang from public.ai_folders f where f.id = q.course_id),');
  end if;
end $do$;

revoke execute on function public.ai_practice_folders(uuid), public.practice_failed(uuid, uuid), public.practice_start(text, text, uuid[], int, text) from public, anon, authenticated;
grant execute on function public.practice_start(text, text, uuid[], int, text) to anon, authenticated, service_role;
