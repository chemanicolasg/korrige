-- Korrige · cursos creados desde el catálogo de programas oficiales
--   Un curso puede traer muchos temas de golpe (el programa de un A1 pasa de 180), así que sube
--   el tope de carpetas por organización. Cada curso o tema puede fijar además cuántas opciones
--   tienen sus preguntas tipo test por defecto (3 en un curso de permiso de conducir, por ejemplo).
alter table public.ai_folders add column n_options smallint check (n_options between 3 and 5);
grant update (n_options) on public.ai_folders to authenticated;

create or replace function public.ai_folders_before_insert() returns trigger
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
  if (select count(*) from public.ai_folders f where f.org_id = new.org_id) >= 3000 then
    raise exception 'Has alcanzado el máximo de 3000 carpetas' using errcode = 'check_violation';
  end if;
  return new;
end $$;
