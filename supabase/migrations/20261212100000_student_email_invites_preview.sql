-- Correo del alumno (opcional) para enviarle su acceso, registro de envíos (tope diario) y
-- «ver como alumno»: un alumno de vista previa por organización que no sale en las listas.
alter table public.ai_students
  add column if not exists email text check (email is null or (char_length(email) <= 200 and email ~ '^[^@[:space:]]+@[^@[:space:]]+\.[^@[:space:]]+$')),
  add column if not exists invited_at timestamptz,
  add column if not exists preview boolean not null default false;
grant update (email) on public.ai_students to authenticated;
create unique index if not exists ai_students_one_preview_idx on public.ai_students (org_id) where preview;

-- registro de correos de acceso enviados: solo lo escribe el servicio (borrar al alumno no lo reinicia)
create table if not exists public.ai_student_invite_sends (
  id bigint generated always as identity primary key,
  org_id uuid not null references public.organizations (id) on delete cascade,
  student_id uuid references public.ai_students (id) on delete set null,
  email text not null,
  sent_by uuid,
  sent_at timestamptz not null default now()
);
create index if not exists ai_student_invite_sends_org_idx on public.ai_student_invite_sends (org_id, sent_at desc);
alter table public.ai_student_invite_sends enable row level security;
revoke all on public.ai_student_invite_sends from anon, authenticated;
grant all on public.ai_student_invite_sends to service_role;

/** Correos de acceso que la organización puede enviar todavía hoy (tope: 50 cada 24 horas). */
create or replace function public.student_invites_left(p_org uuid) returns int
language sql stable security definer set search_path = public as $$
  select case when public.is_org_member(p_org)
    then greatest(0, 50 - (select count(*)::int from public.ai_student_invite_sends s where s.org_id = p_org and s.sent_at > now() - interval '24 hours'))
    else 0 end
$$;
revoke execute on function public.student_invites_left(uuid) from public, anon;
grant execute on function public.student_invites_left(uuid) to authenticated, service_role;

/**
 * Ver el portal como alumno: prepara el alumno de vista previa de la organización (lo crea si no
 * existe, lo matricula en el curso y borra lo que hiciera en la vista previa anterior) y devuelve
 * el código del portal y su código personal.
 */
create or replace function public.practice_preview(p_course uuid) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  c public.ai_folders;
  s public.ai_students;
begin
  select * into c from public.ai_folders f where f.id = p_course and f.parent_id is null;
  if not found or not public.is_org_member(c.org_id) then
    return jsonb_build_object('status', 'not_found');
  end if;
  if not c.practice or c.practice_code is null then
    return jsonb_build_object('status', 'closed');
  end if;
  select * into s from public.ai_students x where x.org_id = c.org_id and x.preview;
  if not found then
    insert into public.ai_students (org_id, name, group_label, preview) values (c.org_id, 'Vista previa', '', true) returning * into s;
  end if;
  delete from public.ai_quiz_attempts a where a.student_id = s.id;
  delete from public.ai_practice_sessions p where p.student_id = s.id;
  insert into public.ai_enrollments (org_id, student_id, folder_id)
  select c.org_id, s.id, c.id where not exists (select 1 from public.ai_enrollments e where e.student_id = s.id and e.folder_id = c.id);
  return jsonb_build_object('status', 'ok', 'code', c.practice_code, 'pin', s.pin);
end $$;
revoke execute on function public.practice_preview(uuid) from public, anon;
grant execute on function public.practice_preview(uuid) to authenticated, service_role;
