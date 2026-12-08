-- Nuevo tipo de material generado: supuesto práctico tipo test (un caso con situaciones y preguntas de opción múltiple)
alter table public.ai_items drop constraint ai_items_kind_check;
alter table public.ai_items add constraint ai_items_kind_check check (kind in ('test', 'caso', 'supuesto'));
