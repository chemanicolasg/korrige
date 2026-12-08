-- Marca de la organización: un color (y el logotipo que ya se guarda en exam_defaults) que se
-- aplican al panel del profesor y a las páginas del alumno (portal y exámenes en línea).
alter table public.organizations add column if not exists brand_color text check (brand_color is null or brand_color ~ '^#[0-9a-f]{6}$');
grant update (brand_color) on public.organizations to authenticated;

create or replace function public.org_brand(p_org uuid) returns jsonb
language sql stable security definer set search_path = public as $$
  select case when o.brand_color is null and coalesce(o.exam_defaults ->> 'logo', '') = '' then null
    else jsonb_build_object('color', o.brand_color, 'logo', nullif(o.exam_defaults ->> 'logo', '')) end
  from public.organizations o where o.id = p_org
$$;
revoke execute on function public.org_brand(uuid) from public, anon, authenticated;

-- las dos funciones públicas del alumno devuelven la marca junto al nombre de la organización
do $$
declare
  def text;
  fn text;
  old text;
begin
  for fn, old in select * from (values
    ('quiz_public', $o$'org', (select o.name from public.organizations o where o.id = q.org_id)$o$),
    ('practice_info', $o$'org', (select o.name from public.organizations o where o.id = (w.course).org_id)$o$)) as v (a, b)
  loop
    select pg_get_functiondef(p.oid) into def from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and p.proname = fn;
    if position(old in def) = 0 then raise exception '% no tiene la forma esperada', fn; end if;
    if position('org_brand' in def) = 0 then
      execute replace(def, old, old || format($n$, 'brand', public.org_brand(%s)$n$, case fn when 'quiz_public' then 'q.org_id' else '(w.course).org_id' end));
    end if;
  end loop;
end $$;
