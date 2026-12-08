-- Korrige · alumnos matriculados por curso
--   La lista de alumnos es de la organización (un alumno, un código personal), pero cada curso
--   tiene sus matriculados. Un examen en línea «solo para la lista» creado dentro de un curso
--   admite únicamente a los alumnos matriculados en ese curso.

-- Curso al que pertenece una carpeta (su antecesor de primer nivel)
create function public.ai_folder_root(p_folder uuid) returns uuid
language plpgsql stable security definer set search_path = public as $$
declare
  v_id uuid := p_folder;
  v_parent uuid;
begin
  for i in 1..10 loop
    select f.parent_id into v_parent from public.ai_folders f where f.id = v_id;
    if not found then
      return null;
    end if;
    exit when v_parent is null;
    v_id := v_parent;
  end loop;
  return v_id;
end $$;
revoke execute on function public.ai_folder_root(uuid) from public, anon, authenticated;

create table public.ai_enrollments (
  student_id uuid not null references public.ai_students (id) on delete cascade,
  -- el curso (carpeta de primer nivel)
  folder_id uuid not null references public.ai_folders (id) on delete cascade,
  org_id uuid not null references public.organizations (id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (student_id, folder_id)
);
create index ai_enrollments_folder_idx on public.ai_enrollments (folder_id);

create function public.ai_enrollments_before_insert() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if not exists (select 1 from public.ai_students s where s.id = new.student_id and s.org_id = new.org_id)
     or not exists (select 1 from public.ai_folders f where f.id = new.folder_id and f.org_id = new.org_id and f.parent_id is null) then
    raise exception 'El alumno y el curso deben ser de esta organización' using errcode = 'check_violation';
  end if;
  return new;
end $$;
create trigger ai_enrollments_before_insert before insert on public.ai_enrollments
for each row execute function public.ai_enrollments_before_insert();
revoke execute on function public.ai_enrollments_before_insert() from public, anon, authenticated;

alter table public.ai_enrollments enable row level security;
create policy ai_enrollments_select on public.ai_enrollments for select to authenticated using (public.has_ai(org_id));
create policy ai_enrollments_insert on public.ai_enrollments for insert to authenticated with check (public.has_ai(org_id));
create policy ai_enrollments_delete on public.ai_enrollments for delete to authenticated using (public.has_ai(org_id));
revoke all on public.ai_enrollments from anon, authenticated;
grant select, insert, delete on public.ai_enrollments to authenticated;
grant all on public.ai_enrollments to service_role;

-- Cada examen recuerda su curso (se calcula al crearlo)
alter table public.ai_quizzes add column course_id uuid references public.ai_folders (id) on delete set null;
update public.ai_quizzes set course_id = public.ai_folder_root(folder_id) where folder_id is not null;

create function public.ai_quizzes_set_course() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  new.course_id := case when new.folder_id is null then null else public.ai_folder_root(new.folder_id) end;
  return new;
end $$;
create trigger ai_quizzes_set_course before insert on public.ai_quizzes
for each row execute function public.ai_quizzes_set_course();
revoke execute on function public.ai_quizzes_set_course() from public, anon, authenticated;

-- quiz_public y quiz_submit: con lista de alumnos, además del código (y del grupo, si se eligió),
-- el alumno tiene que estar matriculado en el curso del examen. Se añade esa condición a las dos
-- funciones sin reescribirlas enteras.
do $do$
declare
  v_fn regprocedure;
  v_def text;
  v_old constant text := 'and (q.group_filter = '''' or lower(x.group_label) = lower(q.group_filter))';
  v_new constant text := v_old || ' and (q.course_id is null or exists (select 1 from public.ai_enrollments en where en.student_id = x.id and en.folder_id = q.course_id))';
begin
  foreach v_fn in array array['public.quiz_public(text,text)'::regprocedure, 'public.quiz_submit(text,text,text,jsonb,text)'::regprocedure] loop
    v_def := pg_get_functiondef(v_fn);
    if position(v_old in v_def) = 0 then
      raise exception 'No se encuentra la condición de grupo en %', v_fn;
    end if;
    if position('ai_enrollments' in v_def) = 0 then
      execute replace(v_def, v_old, v_new);
    end if;
  end loop;
end $do$;
