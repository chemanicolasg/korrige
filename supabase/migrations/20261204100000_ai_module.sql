-- Korrige · módulo de IA (prototipo para academias)
--   · Generar preguntas tipo test y casos prácticos a partir de un temario subido.
--   · Corregir respuestas de desarrollo con una valoración razonada.
--   · Clasificar los resultados por tema y por tipo de error.
-- El módulo solo existe para las organizaciones con una fila en ai_access, que
-- activa el servicio a mano. Las llamadas al modelo las hace la Edge Function «ai».

-- Acceso por organización y tope diario de usos. Solo lo escribe el servicio.
create table public.ai_access (
  org_id uuid primary key references public.organizations (id) on delete cascade,
  daily_limit int not null default 30 check (daily_limit >= 0),
  created_at timestamptz not null default now()
);

create function public.has_ai(p_org uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select public.is_org_member(p_org) and exists (select 1 from public.ai_access a where a.org_id = p_org);
$$;
revoke all on function public.has_ai(uuid) from public, anon;
grant execute on function public.has_ai(uuid) to authenticated, service_role;

-- Materiales: el temario o la normativa de un tema, y ejemplos de estilo (preguntas y casos propios).
create table public.ai_materials (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.organizations (id) on delete cascade,
  created_by uuid references public.profiles (id) on delete set null default auth.uid(),
  kind text not null check (kind in ('temario', 'estilo')),
  title text not null check (char_length(title) between 1 and 200),
  content text not null check (char_length(content) between 1 and 200000),
  created_at timestamptz not null default now()
);
create index ai_materials_org on public.ai_materials (org_id, created_at desc);

-- Preguntas tipo test y casos prácticos generados. Una fila por pregunta o caso.
create table public.ai_items (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.organizations (id) on delete cascade,
  material_id uuid references public.ai_materials (id) on delete set null,
  created_by uuid references public.profiles (id) on delete set null default auth.uid(),
  kind text not null check (kind in ('test', 'caso')),
  topic text not null default '',
  payload jsonb not null,
  created_at timestamptz not null default now()
);
create index ai_items_org on public.ai_items (org_id, created_at desc);

-- Correcciones de respuestas de desarrollo.
create table public.ai_gradings (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.organizations (id) on delete cascade,
  item_id uuid references public.ai_items (id) on delete set null,
  created_by uuid references public.profiles (id) on delete set null default auth.uid(),
  student_label text not null default '' check (char_length(student_label) <= 80),
  group_label text not null default '' check (char_length(group_label) <= 80),
  topic text not null default '',
  case_title text not null default '',
  answer text not null check (char_length(answer) between 1 and 60000),
  score numeric(4, 2) not null check (score >= 0 and score <= 10),
  payload jsonb not null,
  created_at timestamptz not null default now()
);
create index ai_gradings_org on public.ai_gradings (org_id, created_at desc);

-- Registro de usos (para el tope diario y el coste). Solo del servicio.
create table public.ai_usage (
  id bigint generated always as identity primary key,
  org_id uuid not null references public.organizations (id) on delete cascade,
  user_id uuid,
  action text not null,
  model text,
  input_tokens int not null default 0,
  output_tokens int not null default 0,
  ok boolean not null default false,
  created_at timestamptz not null default now()
);
create index ai_usage_org_day on public.ai_usage (org_id, created_at desc);

alter table public.ai_access enable row level security;
alter table public.ai_materials enable row level security;
alter table public.ai_items enable row level security;
alter table public.ai_gradings enable row level security;
alter table public.ai_usage enable row level security; -- sin políticas: solo service_role

revoke all on public.ai_access, public.ai_materials, public.ai_items, public.ai_gradings, public.ai_usage from anon, authenticated;
grant select on public.ai_access to authenticated;
grant select, insert, delete on public.ai_materials, public.ai_items, public.ai_gradings to authenticated;
grant all on public.ai_access, public.ai_materials, public.ai_items, public.ai_gradings, public.ai_usage to service_role;
grant usage, select on all sequences in schema public to service_role;

create policy ai_access_select on public.ai_access for select to authenticated using (public.is_org_member(org_id));

create policy ai_materials_select on public.ai_materials for select to authenticated using (public.has_ai(org_id));
create policy ai_materials_insert on public.ai_materials for insert to authenticated with check (public.has_ai(org_id) and created_by = auth.uid());
create policy ai_materials_delete on public.ai_materials for delete to authenticated using (public.has_ai(org_id));

create policy ai_items_select on public.ai_items for select to authenticated using (public.has_ai(org_id));
create policy ai_items_insert on public.ai_items for insert to authenticated with check (public.has_ai(org_id) and created_by = auth.uid());
create policy ai_items_delete on public.ai_items for delete to authenticated using (public.has_ai(org_id));

create policy ai_gradings_select on public.ai_gradings for select to authenticated using (public.has_ai(org_id));
create policy ai_gradings_insert on public.ai_gradings for insert to authenticated with check (public.has_ai(org_id) and created_by = auth.uid());
create policy ai_gradings_delete on public.ai_gradings for delete to authenticated using (public.has_ai(org_id));

-- Usos de las últimas 24 horas y tope de la organización (para mostrarlo en la aplicación).
create function public.ai_quota(p_org uuid) returns jsonb
language sql stable security definer set search_path = '' as $$
  select case when public.has_ai(p_org) then jsonb_build_object(
    'limit', (select a.daily_limit from public.ai_access a where a.org_id = p_org),
    'used', (select count(*) from public.ai_usage u where u.org_id = p_org and u.created_at > now() - interval '24 hours')
  ) else null end;
$$;
revoke all on function public.ai_quota(uuid) from public, anon;
grant execute on function public.ai_quota(uuid) to authenticated, service_role;
