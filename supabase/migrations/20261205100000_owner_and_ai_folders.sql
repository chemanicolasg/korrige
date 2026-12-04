-- Korrige · propietario de la organización, tope de administradores y carpetas del asistente de IA
--   · Cada organización tiene un propietario (uno de sus administradores) y, como mucho, 3 administradores.
--     El propietario no se puede quitar ni degradar: antes hay que traspasar la propiedad.
--   · El asistente de IA se organiza en un árbol: curso → tema → carpeta → subcarpeta.
--     Cada nivel guarda sus materiales y unas instrucciones que se aplican a todo lo que cuelga de él.

-- ---------------------------------------------------------------------------
-- Propietario y administradores
-- ---------------------------------------------------------------------------
alter table public.organizations add column owner_id uuid references public.profiles (id) on delete set null;
update public.organizations o set owner_id = coalesce(
  (select m.user_id from public.memberships m where m.org_id = o.id and m.role = 'admin' and m.user_id = o.created_by),
  (select m.user_id from public.memberships m where m.org_id = o.id and m.role = 'admin' order by m.created_at limit 1)
);

create function public.is_org_owner(p_org uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.organizations o where o.id = p_org and o.owner_id = auth.uid());
$$;

create or replace function public.create_organization(p_name text) returns uuid
language plpgsql security definer set search_path = public as $$
declare
  v_org uuid;
begin
  if auth.uid() is null then
    raise exception 'No autenticado' using errcode = 'insufficient_privilege';
  end if;
  if (select count(*) from public.memberships where user_id = auth.uid() and role = 'admin') >= 5 then
    raise exception 'Has alcanzado el máximo de organizaciones que puedes administrar' using errcode = 'check_violation';
  end if;
  insert into public.organizations (name, created_by, owner_id) values (trim(p_name), auth.uid(), auth.uid()) returning id into v_org;
  insert into public.memberships (org_id, user_id, role) values (v_org, auth.uid(), 'admin');
  insert into public.audit_log (org_id, user_id, action, details)
  values (v_org, auth.uid(), 'organizacion_creada', jsonb_build_object('nombre', trim(p_name)));
  return v_org;
end $$;

-- Como mucho 3 administradores (el propietario cuenta)
create function public.memberships_admin_limit() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.role = 'admin' and (tg_op = 'INSERT' or old.role <> 'admin')
     and (select count(*) from public.memberships m where m.org_id = new.org_id and m.role = 'admin' and m.user_id <> new.user_id) >= 3 then
    raise exception 'Una organización puede tener como mucho 3 administradores' using errcode = 'check_violation';
  end if;
  return new;
end $$;
create trigger memberships_admin_limit before insert or update on public.memberships
for each row execute function public.memberships_admin_limit();

-- El propietario no se puede quitar ni degradar mientras lo sea
create function public.memberships_keep_owner() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if (tg_op = 'DELETE' or new.role <> 'admin')
     and exists (select 1 from public.organizations o where o.id = old.org_id and o.owner_id = old.user_id) then
    raise exception 'El propietario no se puede quitar: traspasa antes la propiedad a otro administrador' using errcode = 'check_violation';
  end if;
  if tg_op = 'DELETE' then
    return old;
  end if;
  return new;
end $$;
create trigger memberships_keep_owner before update or delete on public.memberships
for each row execute function public.memberships_keep_owner();

-- Las invitaciones como administrador también cuentan para el tope
create function public.invitations_admin_limit() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.role = 'admin'
     and (select count(*) from public.memberships m where m.org_id = new.org_id and m.role = 'admin')
       + (select count(*) from public.invitations i where i.org_id = new.org_id and i.role = 'admin' and i.accepted_at is null and i.id <> new.id) >= 3 then
    raise exception 'Una organización puede tener como mucho 3 administradores' using errcode = 'check_violation';
  end if;
  return new;
end $$;
create trigger invitations_admin_limit before insert on public.invitations
for each row execute function public.invitations_admin_limit();

-- Si al aceptar ya no queda sitio de administrador, entra como profesor
create or replace function public.accept_invitations() returns int
language plpgsql security definer set search_path = public as $$
declare
  v_email text := public.current_verified_email();
  v_inv record;
  v_role public.org_role;
  v_n int := 0;
begin
  if v_email is null then
    return 0;
  end if;
  for v_inv in select * from public.invitations where email = v_email and accepted_at is null loop
    v_role := v_inv.role;
    if v_role = 'admin' and (select count(*) from public.memberships m where m.org_id = v_inv.org_id and m.role = 'admin') >= 3 then
      v_role := 'profesor';
    end if;
    insert into public.memberships (org_id, user_id, role)
    values (v_inv.org_id, auth.uid(), v_role)
    on conflict (org_id, user_id) do nothing;
    update public.invitations set accepted_at = now() where id = v_inv.id;
    insert into public.audit_log (org_id, user_id, action, details)
    values (v_inv.org_id, auth.uid(), 'invitacion_aceptada', jsonb_build_object('email', v_email, 'rol', v_role));
    v_n := v_n + 1;
  end loop;
  return v_n;
end $$;

-- Traspasa la propiedad a otro administrador de la organización (solo el propietario)
create function public.transfer_org_ownership(p_org uuid, p_user uuid) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not public.is_org_owner(p_org) then
    raise exception 'Solo el propietario puede traspasar la organización' using errcode = 'insufficient_privilege';
  end if;
  if not exists (select 1 from public.memberships m where m.org_id = p_org and m.user_id = p_user and m.role = 'admin') then
    raise exception 'El nuevo propietario tiene que ser administrador de la organización' using errcode = 'check_violation';
  end if;
  update public.organizations set owner_id = p_user where id = p_org;
  insert into public.audit_log (org_id, user_id, action, details)
  values (p_org, auth.uid(), 'propiedad_traspasada', jsonb_build_object('nuevo_propietario', p_user));
end $$;

revoke execute on function public.memberships_admin_limit(), public.memberships_keep_owner(), public.invitations_admin_limit() from public, anon, authenticated;
revoke execute on function public.is_org_owner(uuid), public.transfer_org_ownership(uuid, uuid) from public, anon;
grant execute on function public.is_org_owner(uuid), public.transfer_org_ownership(uuid, uuid) to authenticated, service_role;

-- ---------------------------------------------------------------------------
-- Carpetas del asistente de IA
-- ---------------------------------------------------------------------------
create table public.ai_folders (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.organizations (id) on delete cascade,
  parent_id uuid references public.ai_folders (id) on delete cascade,
  name text not null check (char_length(btrim(name)) between 1 and 80),
  instructions text not null default '' check (char_length(instructions) <= 4000),
  created_by uuid default auth.uid() references public.profiles (id) on delete set null,
  created_at timestamptz not null default now()
);
create index ai_folders_org_idx on public.ai_folders (org_id);
create unique index ai_folders_sibling_name_idx on public.ai_folders (org_id, coalesce(parent_id, '00000000-0000-0000-0000-000000000000'::uuid), lower(btrim(name)));

-- Instrucciones generales de la organización (valen para todos los cursos)
create table public.ai_settings (
  org_id uuid primary key references public.organizations (id) on delete cascade,
  instructions text not null default '' check (char_length(instructions) <= 4000),
  updated_at timestamptz not null default now()
);

-- La carpeta madre es de la misma organización; 4 niveles y 300 carpetas como mucho
create function public.ai_folders_before_insert() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  v_parent uuid := new.parent_id;
  v_depth int := 1;
  v_org uuid;
begin
  while v_parent is not null loop
    select f.org_id, f.parent_id into v_org, v_parent from public.ai_folders f where f.id = v_parent;
    if v_org is distinct from new.org_id then
      raise exception 'La carpeta no pertenece a esta organización' using errcode = 'check_violation';
    end if;
    v_depth := v_depth + 1;
  end loop;
  if v_depth > 4 then
    raise exception 'No se pueden anidar más de 4 niveles' using errcode = 'check_violation';
  end if;
  if (select count(*) from public.ai_folders f where f.org_id = new.org_id) >= 300 then
    raise exception 'Has alcanzado el máximo de 300 carpetas' using errcode = 'check_violation';
  end if;
  return new;
end $$;
create trigger ai_folders_before_insert before insert on public.ai_folders
for each row execute function public.ai_folders_before_insert();

alter table public.ai_materials add column folder_id uuid references public.ai_folders (id) on delete cascade;
alter table public.ai_materials add column chars int generated always as (char_length(content)) stored;
alter table public.ai_items add column folder_id uuid references public.ai_folders (id) on delete set null;
alter table public.ai_gradings add column folder_id uuid references public.ai_folders (id) on delete set null;
create index ai_materials_folder_idx on public.ai_materials (folder_id);
create index ai_items_folder_idx on public.ai_items (folder_id);
create index ai_gradings_folder_idx on public.ai_gradings (folder_id);

-- Lo que se guarda en una carpeta es de la organización de esa carpeta
create function public.ai_folder_same_org() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.folder_id is not null
     and not exists (select 1 from public.ai_folders f where f.id = new.folder_id and f.org_id = new.org_id) then
    raise exception 'La carpeta no pertenece a esta organización' using errcode = 'check_violation';
  end if;
  return new;
end $$;
create trigger ai_materials_folder_org before insert or update on public.ai_materials for each row execute function public.ai_folder_same_org();
create trigger ai_items_folder_org before insert or update on public.ai_items for each row execute function public.ai_folder_same_org();
create trigger ai_gradings_folder_org before insert or update on public.ai_gradings for each row execute function public.ai_folder_same_org();
revoke execute on function public.ai_folders_before_insert(), public.ai_folder_same_org() from public, anon, authenticated;

alter table public.ai_folders enable row level security;
alter table public.ai_settings enable row level security;

-- Todos los miembros ven y usan el árbol; lo organizan los administradores
create policy ai_folders_select on public.ai_folders for select to authenticated
  using (public.has_ai(org_id));
create policy ai_folders_insert on public.ai_folders for insert to authenticated
  with check (public.has_ai(org_id) and public.is_org_admin(org_id));
create policy ai_folders_update on public.ai_folders for update to authenticated
  using (public.has_ai(org_id) and public.is_org_admin(org_id))
  with check (public.has_ai(org_id) and public.is_org_admin(org_id));
create policy ai_folders_delete on public.ai_folders for delete to authenticated
  using (public.has_ai(org_id) and public.is_org_admin(org_id));

create policy ai_settings_select on public.ai_settings for select to authenticated
  using (public.has_ai(org_id));
create policy ai_settings_insert on public.ai_settings for insert to authenticated
  with check (public.has_ai(org_id) and public.is_org_admin(org_id));
create policy ai_settings_update on public.ai_settings for update to authenticated
  using (public.has_ai(org_id) and public.is_org_admin(org_id))
  with check (public.has_ai(org_id) and public.is_org_admin(org_id));

revoke all on public.ai_folders, public.ai_settings from anon, authenticated;
grant select, insert, delete on public.ai_folders to authenticated;
grant update (name, instructions) on public.ai_folders to authenticated;
grant select, insert on public.ai_settings to authenticated;
grant update (instructions, updated_at) on public.ai_settings to authenticated;
grant all on public.ai_folders, public.ai_settings to service_role;
