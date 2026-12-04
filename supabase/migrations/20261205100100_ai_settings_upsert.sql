-- La app guarda las instrucciones generales con «insert … on conflict do update», que necesita
-- permiso de update también en org_id; la política ai_settings_update impide apuntar a otra organización.
grant update (org_id, instructions, updated_at) on public.ai_settings to authenticated;
