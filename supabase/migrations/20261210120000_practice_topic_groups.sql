-- Portal del alumno: cada tema lleva la parte del programa de la que cuelga («group»), para que
-- «Tema 1» de cada parte salga bajo su parte y no mezclado con los demás.
do $$
declare
  def text;
  old1 text := $o$jsonb_agg(jsonb_build_object('id', t.id, 'name', t.name, 'n', t.n))$o$;
  new1 text := $n$jsonb_agg(jsonb_build_object('id', t.id, 'name', t.name, 'n', t.n, 'group', t.grp))$n$;
  old2 text := $o$select f.id, f.name, count(*) as n$o$;
  new2 text := $n$select f.id, f.name, count(*) as n, coalesce((select p.name from public.ai_folders p where p.id = f.parent_id and p.id <> (w.course).id), '') as grp$n$;
  old3 text := $o$group by f.id, f.name$o$;
  new3 text := $n$group by f.id, f.name, f.parent_id$n$;
begin
  select pg_get_functiondef(p.oid) into def from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and p.proname = 'practice_info';
  if position(old1 in def) = 0 or position(old2 in def) = 0 or position(old3 in def) = 0 then
    raise exception 'practice_info no tiene la forma esperada';
  end if;
  execute replace(replace(replace(def, old1, new1), old2, new2), old3, new3);
end $$;
