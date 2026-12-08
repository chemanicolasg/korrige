-- Korrige · exámenes en línea: identidad del alumno, intentos y casos de desarrollo corregidos por IA
--   · Lista de alumnos de la organización, cada uno con un código personal que vale para todos sus exámenes.
--   · Cada examen decide quién entra (cualquiera con el enlace, o solo los de la lista) y cuántos intentos hay.
--   · Un examen puede llevar casos de desarrollo: el alumno escribe la respuesta, la función «quiz-grade»
--     la corrige con IA al enviar y el alumno ve la valoración (si el profesor lo permite).

-- ---------------------------------------------------------------------------
-- Lista de alumnos
-- ---------------------------------------------------------------------------
create table public.ai_students (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.organizations (id) on delete cascade,
  name text not null check (char_length(btrim(name)) between 1 and 80),
  group_label text not null default '' check (char_length(group_label) <= 80),
  -- código personal: lo genera la base de datos
  pin text not null default '',
  created_at timestamptz not null default now(),
  unique (org_id, pin)
);
create index ai_students_org_idx on public.ai_students (org_id, group_label, name);

create function public.ai_students_before_insert() returns trigger
language plpgsql security definer set search_path = public, extensions as $$
declare
  v_alphabet constant text := 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  v_bytes bytea;
  v_pin text;
begin
  if (select count(*) from public.ai_students s where s.org_id = new.org_id) >= 2000 then
    raise exception 'Has alcanzado el máximo de 2000 alumnos' using errcode = 'check_violation';
  end if;
  loop
    v_bytes := gen_random_bytes(6);
    v_pin := '';
    for i in 0..5 loop
      v_pin := v_pin || substr(v_alphabet, (get_byte(v_bytes, i) % 32) + 1, 1);
    end loop;
    exit when not exists (select 1 from public.ai_students s where s.org_id = new.org_id and s.pin = v_pin);
  end loop;
  new.pin := v_pin;
  new.name := btrim(new.name);
  new.group_label := btrim(new.group_label);
  new.created_at := now();
  return new;
end $$;
create trigger ai_students_before_insert before insert on public.ai_students
for each row execute function public.ai_students_before_insert();
revoke execute on function public.ai_students_before_insert() from public, anon, authenticated;

alter table public.ai_students enable row level security;
create policy ai_students_select on public.ai_students for select to authenticated using (public.has_ai(org_id));
create policy ai_students_insert on public.ai_students for insert to authenticated with check (public.has_ai(org_id));
create policy ai_students_update on public.ai_students for update to authenticated using (public.has_ai(org_id)) with check (public.has_ai(org_id));
create policy ai_students_delete on public.ai_students for delete to authenticated using (public.has_ai(org_id));
revoke all on public.ai_students from anon, authenticated;
grant select, insert, delete on public.ai_students to authenticated;
grant update (name, group_label) on public.ai_students to authenticated;
grant all on public.ai_students to service_role;

-- ---------------------------------------------------------------------------
-- Exámenes: acceso, intentos y peso de los casos
-- ---------------------------------------------------------------------------
alter table public.ai_quizzes
  -- 'open': cualquiera con el enlace escribe su nombre; 'roster': solo alumnos de la lista, con su código
  add column access text not null default 'open' check (access in ('open', 'roster')),
  -- con 'roster': grupo que puede entrar ('' = todos)
  add column group_filter text not null default '' check (char_length(group_filter) <= 80),
  -- con 'roster': intentos por alumno (null = sin límite)
  add column max_attempts int check (max_attempts between 1 and 20),
  -- parte de la nota que corresponde a los casos de desarrollo cuando el examen también lleva tipo test
  add column case_weight numeric(3, 2) not null default 0.5 check (case_weight between 0 and 1);
grant update (access, group_filter, max_attempts) on public.ai_quizzes to authenticated;

alter table public.ai_quiz_attempts
  add column student_id uuid references public.ai_students (id) on delete set null,
  -- con esto el alumno vuelve a ver su resultado sin tener cuenta
  add column token uuid not null default gen_random_uuid(),
  -- 'pendiente': faltan casos por corregir; 'corrigiendo': la IA está en ello; 'corregido': nota definitiva
  add column status text not null default 'corregido' check (status in ('pendiente', 'corrigiendo', 'corregido')),
  add column status_at timestamptz not null default now(),
  add column test_score numeric(4, 2),
  -- por cada caso de desarrollo, en orden: { q, nota, payload } (payload = valoración de la IA)
  add column cases jsonb not null default '[]'::jsonb;
create index ai_quiz_attempts_student_idx on public.ai_quiz_attempts (student_id);

-- Tope diario de correcciones de alumnos por organización (aparte del tope de usos del profesor)
alter table public.ai_access add column grading_daily_limit int not null default 300 check (grading_daily_limit >= 0);

create or replace function public.ai_quota(p_org uuid) returns jsonb
language sql stable security definer set search_path = '' as $$
  select case when public.has_ai(p_org) then jsonb_build_object(
    'limit', (select a.daily_limit from public.ai_access a where a.org_id = p_org),
    'used', (select count(*) from public.ai_usage u where u.org_id = p_org and u.action <> 'quiz_grade' and u.created_at > now() - interval '24 hours')
  ) else null end;
$$;

-- ---------------------------------------------------------------------------
-- Funciones públicas (las únicas que usa la página del alumno)
-- ---------------------------------------------------------------------------
drop function public.quiz_public(text);
drop function public.quiz_submit(text, text, text, jsonb);

-- Resultado de un intento, tal como puede verlo el alumno
create function public.quiz_attempt_view(a public.ai_quiz_attempts, q public.ai_quizzes) returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
    'status', 'ok',
    'attempt_id', a.id,
    'token', a.token,
    'name', a.student_label,
    'pending', a.status <> 'corregido',
    'score', a.score,
    'test_score', a.test_score,
    'n_correct', a.n_correct,
    'n_wrong', a.n_wrong,
    'n_blank', a.n_blank,
    'total', a.n_correct + a.n_wrong + a.n_blank,
    'submitted_at', a.submitted_at,
    'answers', a.answers,
    'review', case when q.show_results then (
      select jsonb_agg(
        case when coalesce(e ->> 'tipo', 'test') = 'desarrollo' then
          jsonb_build_object('tipo', 'desarrollo', 'grading', (select c -> 'payload' from jsonb_array_elements(a.cases) c where (c ->> 'q')::int = n - 1 limit 1))
        else
          jsonb_build_object('tipo', 'test', 'correcta', (e ->> 'correcta')::int, 'fundamento', coalesce(e ->> 'fundamento', ''), 'explicacion', coalesce(e ->> 'explicacion', ''))
        end order by n)
      from jsonb_array_elements(q.questions) with ordinality as t (e, n)
    ) else null end
  );
$$;

-- Lo que ve el alumno al abrir el enlace. Con lista de alumnos hace falta el código personal.
create function public.quiz_public(p_code text, p_pin text default null) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare
  v_code text := upper(regexp_replace(coalesce(p_code, ''), '[^A-Za-z0-9]', '', 'g'));
  v_pin text := upper(regexp_replace(coalesce(p_pin, ''), '[^A-Za-z0-9]', '', 'g'));
  q public.ai_quizzes;
  s public.ai_students;
  a public.ai_quiz_attempts;
  v_used int := 0;
  v_out jsonb;
begin
  if char_length(v_code) <> 8 then
    return jsonb_build_object('status', 'not_found');
  end if;
  select * into q from public.ai_quizzes x where x.code = v_code;
  if not found then
    return jsonb_build_object('status', 'not_found');
  end if;
  if q.access = 'roster' then
    if v_pin = '' then
      return jsonb_build_object('status', 'need_pin', 'title', q.title, 'org', (select o.name from public.organizations o where o.id = q.org_id));
    end if;
    select * into s from public.ai_students x
    where x.org_id = q.org_id and x.pin = v_pin and (q.group_filter = '' or lower(x.group_label) = lower(q.group_filter));
    if not found then
      return jsonb_build_object('status', 'bad_pin', 'title', q.title);
    end if;
    select count(*) into v_used from public.ai_quiz_attempts x where x.quiz_id = q.id and x.student_id = s.id;
    select * into a from public.ai_quiz_attempts x where x.quiz_id = q.id and x.student_id = s.id order by x.submitted_at desc limit 1;
  end if;
  v_out := jsonb_build_object(
    'title', q.title,
    'org', (select o.name from public.organizations o where o.id = q.org_id),
    'access', q.access,
    'student', case when s.id is not null then jsonb_build_object('name', s.name, 'group', s.group_label) else null end,
    'attempts_used', v_used,
    'max_attempts', q.max_attempts,
    'last', case when a.id is not null then public.quiz_attempt_view(a, q) else null end,
    'minutes', q.minutes,
    'penalty', q.penalty,
    'show_results', q.show_results,
    'case_weight', q.case_weight,
    'questions', (
      select jsonb_agg(jsonb_build_object('tipo', coalesce(e ->> 'tipo', 'test'), 'intro', coalesce(e ->> 'intro', ''), 'enunciado', e ->> 'enunciado', 'opciones', coalesce(e -> 'opciones', '[]'::jsonb)) order by n)
      from jsonb_array_elements(q.questions) with ordinality as t (e, n)
    )
  );
  -- sin poder contestar, las preguntas solo se devuelven a quien ya hizo el examen (para repasar su corrección)
  if not q.open or (q.access = 'roster' and q.max_attempts is not null and v_used >= q.max_attempts) then
    if a.id is null then
      v_out := v_out - 'questions';
    end if;
    return v_out || jsonb_build_object('status', case when q.open then 'no_attempts' else 'closed' end);
  end if;
  return v_out || jsonb_build_object('status', 'open');
end $$;

-- Recibe las respuestas, corrige el tipo test y guarda el intento.
-- Si hay casos de desarrollo queda «pendiente» hasta que los corrija la función quiz-grade.
create function public.quiz_submit(p_code text, p_name text, p_group text, p_answers jsonb, p_pin text default null) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_code text := upper(regexp_replace(coalesce(p_code, ''), '[^A-Za-z0-9]', '', 'g'));
  v_pin text := upper(regexp_replace(coalesce(p_pin, ''), '[^A-Za-z0-9]', '', 'g'));
  v_name text := left(btrim(regexp_replace(coalesce(p_name, ''), '[[:cntrl:]]', '', 'g')), 80);
  v_group text := left(btrim(regexp_replace(coalesce(p_group, ''), '[[:cntrl:]]', '', 'g')), 80);
  q public.ai_quizzes;
  s public.ai_students;
  a public.ai_quiz_attempts;
  v_total int;
  v_n int := 0;
  v_cases int := 0;
  v_ok int := 0;
  v_bad int := 0;
  v_blank int := 0;
  v_ans jsonb;
  v_text text;
  v_pick int;
  v_clean jsonb := '[]'::jsonb;
  v_case_rows jsonb := '[]'::jsonb;
  v_pending boolean := false;
  v_test numeric;
  v_score numeric;
begin
  select * into q from public.ai_quizzes x where x.code = v_code;
  if not found then
    return jsonb_build_object('status', 'not_found');
  end if;
  if not q.open then
    return jsonb_build_object('status', 'closed', 'title', q.title);
  end if;
  if q.access = 'roster' then
    select * into s from public.ai_students x
    where v_pin <> '' and x.org_id = q.org_id and x.pin = v_pin and (q.group_filter = '' or lower(x.group_label) = lower(q.group_filter));
    if not found then
      return jsonb_build_object('status', 'bad_pin', 'title', q.title);
    end if;
    -- dos envíos a la vez del mismo alumno no pueden saltarse el tope
    perform pg_advisory_xact_lock(hashtextextended(q.id::text || s.id::text, 0));
    if q.max_attempts is not null
       and (select count(*) from public.ai_quiz_attempts x where x.quiz_id = q.id and x.student_id = s.id) >= q.max_attempts then
      return jsonb_build_object('status', 'no_attempts');
    end if;
    v_name := s.name;
    v_group := s.group_label;
  elsif v_name = '' then
    return jsonb_build_object('status', 'invalid', 'error', 'name');
  end if;
  v_total := jsonb_array_length(q.questions);
  if jsonb_typeof(p_answers) is distinct from 'array' or jsonb_array_length(p_answers) <> v_total or octet_length(p_answers::text) > 400000 then
    return jsonb_build_object('status', 'invalid', 'error', 'answers');
  end if;
  if (select count(*) from public.ai_quiz_attempts x where x.quiz_id = q.id) >= 1000 then
    return jsonb_build_object('status', 'full');
  end if;
  for i in 0..v_total - 1 loop
    v_ans := p_answers -> i;
    if coalesce(q.questions -> i ->> 'tipo', 'test') = 'desarrollo' then
      v_cases := v_cases + 1;
      v_text := case when jsonb_typeof(v_ans) = 'string' then left(btrim(replace(v_ans #>> '{}', chr(0), '')), 20000) else '' end;
      v_clean := v_clean || to_jsonb(v_text);
      if char_length(v_text) < 20 then
        -- sin respuesta (o casi): cero, sin gastar una corrección
        v_case_rows := v_case_rows || jsonb_build_object('q', i, 'nota', 0, 'payload', null);
      else
        v_pending := true;
      end if;
    else
      v_n := v_n + 1;
      if jsonb_typeof(v_ans) = 'number' and (v_ans #>> '{}') ~ '^[0-9]$'
         and (v_ans #>> '{}')::int < jsonb_array_length(q.questions -> i -> 'opciones') then
        v_pick := (v_ans #>> '{}')::int;
        v_clean := v_clean || to_jsonb(v_pick);
        if v_pick = (q.questions -> i ->> 'correcta')::int then
          v_ok := v_ok + 1;
        else
          v_bad := v_bad + 1;
        end if;
      else
        v_clean := v_clean || 'null'::jsonb;
        v_blank := v_blank + 1;
      end if;
    end if;
  end loop;
  v_test := case when v_n > 0 then round(greatest(0, (v_ok - v_bad * q.penalty) / v_n * 10), 2) else null end;
  -- nota provisional: los casos sin corregir cuentan cero hasta que llegue su nota
  v_score := case
    when v_cases = 0 then v_test
    when v_n = 0 then 0
    else round(v_test * (1 - q.case_weight), 2)
  end;
  insert into public.ai_quiz_attempts (quiz_id, org_id, student_id, student_label, group_label, answers, n_correct, n_wrong, n_blank, score, test_score, cases, status)
  values (q.id, q.org_id, s.id, v_name, v_group, v_clean, v_ok, v_bad, v_blank, v_score, v_test, v_case_rows, case when v_pending then 'pendiente' else 'corregido' end)
  returning * into a;
  return public.quiz_attempt_view(a, q);
end $$;

-- El alumno consulta su intento (por ejemplo, para ver la corrección de un caso cuando termine)
create function public.quiz_attempt(p_attempt uuid, p_token uuid) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare
  a public.ai_quiz_attempts;
  q public.ai_quizzes;
begin
  select * into a from public.ai_quiz_attempts x where x.id = p_attempt and x.token = p_token;
  if not found then
    return jsonb_build_object('status', 'not_found');
  end if;
  select * into q from public.ai_quizzes x where x.id = a.quiz_id;
  return public.quiz_attempt_view(a, q);
end $$;

revoke execute on function public.quiz_attempt_view(public.ai_quiz_attempts, public.ai_quizzes), public.quiz_public(text, text), public.quiz_submit(text, text, text, jsonb, text), public.quiz_attempt(uuid, uuid) from public, anon, authenticated;
grant execute on function public.quiz_public(text, text), public.quiz_submit(text, text, text, jsonb, text), public.quiz_attempt(uuid, uuid) to anon, authenticated, service_role;
grant execute on function public.quiz_attempt_view(public.ai_quiz_attempts, public.ai_quizzes) to service_role;
