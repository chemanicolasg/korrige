-- Korrige · práctica libre del alumno, portal del curso y formato de simulacro
--   · Cada curso puede abrir un portal para sus alumnos (korrige.es/p/CÓDIGO): con su código personal
--     ven los exámenes que tienen abiertos y hacen test al azar de los temas que elijan.
--   · Cada test de práctica se guarda (qué salió, qué contestó, nota) para la ficha del alumno.
--   · Cada curso recuerda el formato de su simulacro (preguntas, minutos, penalización).

alter table public.ai_folders
  -- portal del alumno abierto en este curso
  add column practice boolean not null default false,
  add column practice_code text unique,
  -- formato del examen oficial, para montar simulacros: { questions, minutes, penalty }
  add column exam_format jsonb check (exam_format is null or octet_length(exam_format::text) < 500);
grant update (practice, exam_format) on public.ai_folders to authenticated;

-- El código del portal se crea la primera vez que se abre (y solo en cursos: carpetas de primer nivel)
create function public.ai_folders_practice_code() returns trigger
language plpgsql security definer set search_path = public, extensions as $$
declare
  v_alphabet constant text := 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  v_bytes bytea;
  v_code text;
begin
  if new.practice and new.parent_id is not null then
    raise exception 'El portal del alumno se abre en el curso, no en un tema' using errcode = 'check_violation';
  end if;
  if new.practice and new.practice_code is null then
    loop
      v_bytes := gen_random_bytes(8);
      v_code := '';
      for i in 0..7 loop
        v_code := v_code || substr(v_alphabet, (get_byte(v_bytes, i) % 32) + 1, 1);
      end loop;
      exit when not exists (select 1 from public.ai_folders f where f.practice_code = v_code)
            and not exists (select 1 from public.ai_quizzes q where q.code = v_code);
    end loop;
    new.practice_code := v_code;
  end if;
  return new;
end $$;
create trigger ai_folders_practice_code before insert or update of practice on public.ai_folders
for each row execute function public.ai_folders_practice_code();
revoke execute on function public.ai_folders_practice_code() from public, anon, authenticated;

create table public.ai_practice_sessions (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.organizations (id) on delete cascade,
  course_id uuid not null references public.ai_folders (id) on delete cascade,
  student_id uuid not null references public.ai_students (id) on delete cascade,
  -- copia de las preguntas que salieron: [{ enunciado, opciones[], correcta, explicacion, origen, tema }]
  questions jsonb not null,
  answers jsonb,
  -- por pregunta, tras enviar: [{ tema, ok }] (ok = null si quedó en blanco)
  results jsonb,
  n_correct int,
  n_wrong int,
  n_blank int,
  score numeric(4, 2),
  created_at timestamptz not null default now(),
  submitted_at timestamptz
);
create index ai_practice_student_idx on public.ai_practice_sessions (student_id, created_at desc);
create index ai_practice_course_idx on public.ai_practice_sessions (course_id, created_at desc);

alter table public.ai_practice_sessions enable row level security;
-- solo las escriben las funciones del portal; el profesorado las lee para la ficha del alumno
create policy ai_practice_select on public.ai_practice_sessions for select to authenticated using (public.has_ai(org_id));
create policy ai_practice_delete on public.ai_practice_sessions for delete to authenticated using (public.has_ai(org_id));
revoke all on public.ai_practice_sessions from anon, authenticated;
grant select, delete on public.ai_practice_sessions to authenticated;
grant all on public.ai_practice_sessions to service_role;

-- Curso (con el portal abierto) y alumno matriculado que corresponden a un código de portal y un código personal
create function public.practice_who(p_code text, p_pin text, out course public.ai_folders, out student public.ai_students)
language plpgsql stable security definer set search_path = public as $$
declare
  v_code text := upper(regexp_replace(coalesce(p_code, ''), '[^A-Za-z0-9]', '', 'g'));
  v_pin text := upper(regexp_replace(coalesce(p_pin, ''), '[^A-Za-z0-9]', '', 'g'));
begin
  select * into course from public.ai_folders f where f.practice_code = v_code and f.practice and char_length(v_code) = 8;
  if course.id is null or v_pin = '' then
    return;
  end if;
  select s.* into student from public.ai_students s
  where s.org_id = course.org_id and s.pin = v_pin
    and exists (select 1 from public.ai_enrollments e where e.student_id = s.id and e.folder_id = course.id);
end $$;

-- Carpetas de un curso (él incluido)
create function public.ai_folder_tree(p_root uuid) returns setof uuid
language sql stable security definer set search_path = public as $$
  with recursive sub as (
    select f.id from public.ai_folders f where f.id = p_root
    union all
    select f.id from public.ai_folders f join sub on f.parent_id = sub.id
  )
  select id from sub;
$$;

-- Portada del portal: quién es, qué temas tienen preguntas, qué exámenes tiene abiertos y cómo le va
create function public.practice_info(p_code text, p_pin text default null) returns jsonb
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
      'course', (w.course).name, 'org', (select o.name from public.organizations o where o.id = (w.course).org_id));
  end if;
  return jsonb_build_object(
    'status', 'ok',
    'course', (w.course).name,
    'org', (select o.name from public.organizations o where o.id = (w.course).org_id),
    'student', jsonb_build_object('name', (w.student).name, 'group', (w.student).group_label),
    'exam_format', (w.course).exam_format,
    -- temas con preguntas tipo test (las que están en el propio curso van como «sin tema»)
    'topics', coalesce((
      select jsonb_agg(jsonb_build_object('id', t.id, 'name', t.name, 'n', t.n))
      from (
        select f.id, f.name, count(*) as n
        from public.ai_items i join public.ai_folders f on f.id = i.folder_id
        where i.kind = 'test' and i.folder_id in (select public.ai_folder_tree((w.course).id)) and i.folder_id <> (w.course).id
        group by f.id, f.name
      ) t), '[]'::jsonb),
    'loose', (select count(*) from public.ai_items i where i.kind = 'test' and i.folder_id = (w.course).id),
    -- exámenes en línea del curso que puede hacer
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
    -- aciertos por tema en toda su práctica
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

-- Empieza un test de práctica: preguntas al azar de los temas elegidos (o de todo el curso)
create function public.practice_start(p_code text, p_pin text, p_folders uuid[], p_n int) returns jsonb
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
      and i.folder_id in (select public.ai_folder_tree((w.course).id))
      and (p_folders is null or cardinality(p_folders) = 0
           or i.folder_id in (select t from unnest(p_folders) r, lateral public.ai_folder_tree(r) t))
      and jsonb_typeof(i.payload -> 'opciones') = 'array' and (i.payload ->> 'correcta') ~ '^[0-9]$'
    order by random() limit v_n
  ) p;
  if v_questions is null then
    return jsonb_build_object('status', 'empty');
  end if;
  insert into public.ai_practice_sessions (org_id, course_id, student_id, questions)
  values ((w.course).org_id, (w.course).id, (w.student).id, v_questions) returning id into v_id;
  return jsonb_build_object('status', 'ok', 'session', v_id,
    'questions', (select jsonb_agg(jsonb_build_object('enunciado', e ->> 'enunciado', 'opciones', e -> 'opciones', 'tema', e ->> 'tema') order by n)
                  from jsonb_array_elements(v_questions) with ordinality as t (e, n)));
end $$;

-- Corrige un test de práctica y devuelve las respuestas correctas con su explicación
create function public.practice_submit(p_code text, p_pin text, p_session uuid, p_answers jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  w record;
  s public.ai_practice_sessions;
  v_n int;
  v_ok int := 0;
  v_bad int := 0;
  v_blank int := 0;
  v_ans jsonb;
  v_pick int;
  v_clean jsonb := '[]'::jsonb;
  v_results jsonb := '[]'::jsonb;
  v_score numeric;
begin
  select * into w from public.practice_who(p_code, p_pin);
  if (w.student).id is null then
    return jsonb_build_object('status', 'not_found');
  end if;
  select * into s from public.ai_practice_sessions x where x.id = p_session and x.student_id = (w.student).id for update;
  if not found then
    return jsonb_build_object('status', 'not_found');
  end if;
  v_n := jsonb_array_length(s.questions);
  if s.submitted_at is null then
    if jsonb_typeof(p_answers) is distinct from 'array' or jsonb_array_length(p_answers) <> v_n then
      return jsonb_build_object('status', 'invalid');
    end if;
    for i in 0..v_n - 1 loop
      v_ans := p_answers -> i;
      if jsonb_typeof(v_ans) = 'number' and (v_ans #>> '{}') ~ '^[0-9]$'
         and (v_ans #>> '{}')::int < jsonb_array_length(s.questions -> i -> 'opciones') then
        v_pick := (v_ans #>> '{}')::int;
        v_clean := v_clean || to_jsonb(v_pick);
        if v_pick = (s.questions -> i ->> 'correcta')::int then
          v_ok := v_ok + 1;
          v_results := v_results || jsonb_build_object('tema', s.questions -> i ->> 'tema', 'ok', true);
        else
          v_bad := v_bad + 1;
          v_results := v_results || jsonb_build_object('tema', s.questions -> i ->> 'tema', 'ok', false);
        end if;
      else
        v_clean := v_clean || 'null'::jsonb;
        v_blank := v_blank + 1;
        v_results := v_results || jsonb_build_object('tema', s.questions -> i ->> 'tema', 'ok', null);
      end if;
    end loop;
    v_score := round(v_ok::numeric / v_n * 10, 2);
    update public.ai_practice_sessions set answers = v_clean, results = v_results, n_correct = v_ok, n_wrong = v_bad, n_blank = v_blank, score = v_score, submitted_at = now()
    where id = s.id returning * into s;
  end if;
  return jsonb_build_object('status', 'ok', 'score', s.score, 'n_correct', s.n_correct, 'n_wrong', s.n_wrong, 'n_blank', s.n_blank, 'answers', s.answers,
    'review', (select jsonb_agg(jsonb_build_object('correcta', (e ->> 'correcta')::int, 'explicacion', e ->> 'explicacion', 'fundamento', e ->> 'fundamento', 'origen', e ->> 'origen') order by n)
               from jsonb_array_elements(s.questions) with ordinality as t (e, n)));
end $$;

revoke execute on function public.practice_who(text, text), public.ai_folder_tree(uuid), public.practice_info(text, text), public.practice_start(text, text, uuid[], int), public.practice_submit(text, text, uuid, jsonb) from public, anon, authenticated;
grant execute on function public.practice_info(text, text), public.practice_start(text, text, uuid[], int), public.practice_submit(text, text, uuid, jsonb) to anon, authenticated, service_role;
