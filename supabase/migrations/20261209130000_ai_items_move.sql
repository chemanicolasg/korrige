-- Las preguntas del banco se pueden cambiar de carpeta (por ejemplo, al repartir un examen oficial
-- entre los temas del curso). Solo la carpeta: el contenido de una pregunta no se edita.
create policy ai_items_update on public.ai_items for update to authenticated
  using (public.has_ai(org_id)) with check (public.has_ai(org_id));
grant update (folder_id) on public.ai_items to authenticated;
