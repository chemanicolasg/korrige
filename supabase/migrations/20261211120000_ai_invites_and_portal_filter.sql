-- 1) El portal del alumno no lista los tests de captación (examen abierto que pide contacto):
--    son para gente de fuera, no para los matriculados.
do $$
declare
  def text;
  old text := $o$where q.course_id = (w.course).id and q.open$o$;
begin
  select pg_get_functiondef(p.oid) into def from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and p.proname = 'practice_info';
  if position(old in def) = 0 then raise exception 'practice_info no tiene la forma esperada'; end if;
  if position('not q.ask_contact' in def) = 0 then
    execute replace(def, old, old || ' and not q.ask_contact');
  end if;
end $$;

-- 2) Invitaciones al asistente: se apunta el correo de quien va a registrarse y, cuando esa persona
--    crea su organización, se le activa el asistente y se le pone su marca sin intervención manual.
create table if not exists public.ai_invites (
  email text primary key check (email = lower(btrim(email)) and email like '%_@_%'),
  brand_color text check (brand_color is null or brand_color ~ '^#[0-9a-f]{6}$'),
  logo text check (logo is null or (logo like 'data:image/%' and octet_length(logo) < 300000)),
  daily_limit int check (daily_limit is null or daily_limit between 0 and 1000),
  note text not null default '',
  used_org uuid references public.organizations (id) on delete set null,
  used_at timestamptz,
  created_at timestamptz not null default now()
);
alter table public.ai_invites enable row level security;
revoke all on public.ai_invites from anon, authenticated;
grant all on public.ai_invites to service_role;

create or replace function public.ai_invites_apply() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  i public.ai_invites;
begin
  select v.* into i from public.ai_invites v
  where v.used_org is null and v.email = (select lower(btrim(p.email)) from public.profiles p where p.id = new.owner_id);
  if not found then
    return new;
  end if;
  insert into public.ai_access (org_id, daily_limit) values (new.id, coalesce(i.daily_limit, 30)) on conflict (org_id) do nothing;
  update public.organizations o
  set brand_color = coalesce(i.brand_color, o.brand_color),
      exam_defaults = case when i.logo is null then o.exam_defaults else coalesce(o.exam_defaults, '{}'::jsonb) || jsonb_build_object('logo', i.logo) end
  where o.id = new.id;
  update public.ai_invites set used_org = new.id, used_at = now() where email = i.email;
  return new;
end $$;
revoke execute on function public.ai_invites_apply() from public, anon, authenticated;

drop trigger if exists ai_invites_apply on public.organizations;
create trigger ai_invites_apply after insert on public.organizations
for each row execute function public.ai_invites_apply();
