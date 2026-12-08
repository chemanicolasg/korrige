-- Korrige · exámenes en línea para alumnos (portal del alumno)
--   El profesor monta un examen con preguntas tipo test del banco y lo comparte con un enlace
--   (korrige.es/e/CÓDIGO). El alumno entra sin cuenta, escribe su nombre o alias, contesta y envía.
--   La corrección se hace en el servidor: la página del alumno nunca recibe las respuestas
--   correctas antes de enviar.

create table public.ai_quizzes (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.organizations (id) on delete cascade,
  folder_id uuid references public.ai_folders (id) on delete set null,
  created_by uuid default auth.uid() references public.profiles (id) on delete set null,
  title text not null check (char_length(btrim(title)) between 1 and 160),
  code text not null default '' unique,
  open boolean not null default true,
  -- al enviar, el alumno ve qué ha fallado, la respuesta correcta y la explicación
  show_results boolean not null default true,
  -- fracción de acierto que resta cada error (0 = no resta; 0.3333 = un tercio)
  penalty numeric(5, 4) not null default 0 check (penalty >= 0 and penalty <= 1),
  minutes int check (minutes between 1 and 600),
  -- copia de las preguntas en el momento de crear el examen:
  -- [{ intro, enunciado, opciones[], correcta, fundamento, explicacion, tema }]
  questions jsonb not null check (jsonb_typeof(questions) = 'array' and jsonb_array_length(questions) between 1 and 100 and octet_length(questions::text) < 600000),
  created_at timestamptz not null default now()
);
create index ai_quizzes_org_idx on public.ai_quizzes (org_id, created_at desc);

create table public.ai_quiz_attempts (
  id uuid primary key default gen_random_uuid(),
  quiz_id uuid not null references public.ai_quizzes (id) on delete cascade,
  org_id uuid not null references public.organizations (id) on delete cascade,
  student_label text not null check (char_length(student_label) between 1 and 80),
  group_label text not null default '' check (char_length(group_label) <= 80),
  -- posición marcada en cada pregunta (null = en blanco)
  answers jsonb not null,
  n_correct int not null,
  n_wrong int not null,
  n_blank int not null,
  score numeric(4, 2) not null check (score between 0 and 10),
  submitted_at timestamptz not null default now()
);
create index ai_quiz_attempts_quiz_idx on public.ai_quiz_attempts (quiz_id, submitted_at desc);

-- Código del enlace: 8 caracteres sin letras ni cifras que se confundan
create function public.ai_quizzes_before_insert() returns trigger
language plpgsql security definer set search_path = public, extensions as $$
declare
  v_alphabet constant text := 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  v_bytes bytea;
  v_code text;
begin
  loop
    v_bytes := gen_random_bytes(8);
    v_code := '';
    for i in 0..7 loop
      v_code := v_code || substr(v_alphabet, (get_byte(v_bytes, i) % 32) + 1, 1);
    end loop;
    exit when not exists (select 1 from public.ai_quizzes q where q.code = v_code);
  end loop;
  new.code := v_code;
  new.created_at := now();
  if (select count(*) from public.ai_quizzes q where q.org_id = new.org_id) >= 500 then
    raise exception 'Has alcanzado el máximo de 500 exámenes en línea' using errcode = 'check_violation';
  end if;
  return new;
end $$;
create trigger ai_quizzes_before_insert before insert on public.ai_quizzes
for each row execute function public.ai_quizzes_before_insert();
create trigger ai_quizzes_folder_org before insert or update on public.ai_quizzes
for each row execute function public.ai_folder_same_org();
revoke execute on function public.ai_quizzes_before_insert() from public, anon, authenticated;

alter table public.ai_quizzes enable row level security;
alter table public.ai_quiz_attempts enable row level security;

create policy ai_quizzes_select on public.ai_quizzes for select to authenticated using (public.has_ai(org_id));
create policy ai_quizzes_insert on public.ai_quizzes for insert to authenticated with check (public.has_ai(org_id) and created_by = auth.uid());
create policy ai_quizzes_update on public.ai_quizzes for update to authenticated using (public.has_ai(org_id)) with check (public.has_ai(org_id));
create policy ai_quizzes_delete on public.ai_quizzes for delete to authenticated using (public.has_ai(org_id));
-- los intentos solo los escribe la función quiz_submit
create policy ai_quiz_attempts_select on public.ai_quiz_attempts for select to authenticated using (public.has_ai(org_id));
create policy ai_quiz_attempts_delete on public.ai_quiz_attempts for delete to authenticated using (public.has_ai(org_id));

revoke all on public.ai_quizzes, public.ai_quiz_attempts from anon, authenticated;
grant select, insert, delete on public.ai_quizzes to authenticated;
grant update (title, open, show_results, penalty, minutes) on public.ai_quizzes to authenticated;
grant select, delete on public.ai_quiz_attempts to authenticated;
grant all on public.ai_quizzes, public.ai_quiz_attempts to service_role;

-- Lo que ve el alumno al abrir el enlace: las preguntas sin la respuesta correcta.
-- Un código inexistente y un examen borrado responden igual.
create function public.quiz_public(p_code text) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare
  v_code text := upper(regexp_replace(coalesce(p_code, ''), '[^A-Za-z0-9]', '', 'g'));
  q public.ai_quizzes;
begin
  if char_length(v_code) <> 8 then
    return jsonb_build_object('status', 'not_found');
  end if;
  select * into q from public.ai_quizzes x where x.code = v_code;
  if not found then
    return jsonb_build_object('status', 'not_found');
  end if;
  if not q.open then
    return jsonb_build_object('status', 'closed', 'title', q.title);
  end if;
  return jsonb_build_object(
    'status', 'open',
    'title', q.title,
    'org', (select o.name from public.organizations o where o.id = q.org_id),
    'minutes', q.minutes,
    'penalty', q.penalty,
    'show_results', q.show_results,
    'questions', (
      select jsonb_agg(jsonb_build_object('intro', coalesce(e ->> 'intro', ''), 'enunciado', e ->> 'enunciado', 'opciones', e -> 'opciones') order by n)
      from jsonb_array_elements(q.questions) with ordinality as t (e, n)
    )
  );
end $$;

-- Recibe las respuestas del alumno, las corrige y guarda el intento.
create function public.quiz_submit(p_code text, p_name text, p_group text, p_answers jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_code text := upper(regexp_replace(coalesce(p_code, ''), '[^A-Za-z0-9]', '', 'g'));
  v_name text := left(btrim(regexp_replace(coalesce(p_name, ''), '[[:cntrl:]]', '', 'g')), 80);
  v_group text := left(btrim(regexp_replace(coalesce(p_group, ''), '[[:cntrl:]]', '', 'g')), 80);
  q public.ai_quizzes;
  v_n int;
  v_ok int := 0;
  v_bad int := 0;
  v_blank int := 0;
  v_ans jsonb;
  v_pick int;
  v_clean jsonb := '[]'::jsonb;
  v_score numeric;
begin
  select * into q from public.ai_quizzes x where x.code = v_code;
  if not found then
    return jsonb_build_object('status', 'not_found');
  end if;
  if not q.open then
    return jsonb_build_object('status', 'closed', 'title', q.title);
  end if;
  if v_name = '' then
    return jsonb_build_object('status', 'invalid', 'error', 'name');
  end if;
  v_n := jsonb_array_length(q.questions);
  if jsonb_typeof(p_answers) is distinct from 'array' or jsonb_array_length(p_answers) <> v_n then
    return jsonb_build_object('status', 'invalid', 'error', 'answers');
  end if;
  if (select count(*) from public.ai_quiz_attempts a where a.quiz_id = q.id) >= 1000 then
    return jsonb_build_object('status', 'full');
  end if;
  for i in 0..v_n - 1 loop
    v_ans := p_answers -> i;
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
  end loop;
  v_score := round(greatest(0, (v_ok - v_bad * q.penalty) / v_n * 10), 2);
  insert into public.ai_quiz_attempts (quiz_id, org_id, student_label, group_label, answers, n_correct, n_wrong, n_blank, score)
  values (q.id, q.org_id, v_name, v_group, v_clean, v_ok, v_bad, v_blank, v_score);
  return jsonb_build_object(
    'status', 'ok',
    'score', v_score,
    'n_correct', v_ok,
    'n_wrong', v_bad,
    'n_blank', v_blank,
    'total', v_n,
    'review', case when q.show_results then (
      select jsonb_agg(jsonb_build_object('correcta', (e ->> 'correcta')::int, 'fundamento', coalesce(e ->> 'fundamento', ''), 'explicacion', coalesce(e ->> 'explicacion', '')) order by n)
      from jsonb_array_elements(q.questions) with ordinality as t (e, n)
    ) else null end
  );
end $$;

revoke execute on function public.quiz_public(text), public.quiz_submit(text, text, text, jsonb) from public, anon, authenticated;
grant execute on function public.quiz_public(text), public.quiz_submit(text, text, text, jsonb) to anon, authenticated, service_role;
