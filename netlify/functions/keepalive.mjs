// Acceso diario a la base de datos. El plan gratuito de Supabase pausa un proyecto que pasa unos
// días sin actividad, y con él dejan de funcionar el inicio de sesión y el portal de los alumnos.
// Esta función programada hace cada día una consulta mínima (un examen que no existe) para que
// eso no ocurra. Es un parche: no sustituye a las copias de seguridad de un plan de pago.
export default async () => {
  const url = process.env.VITE_SUPABASE_URL;
  const key = process.env.VITE_SUPABASE_ANON_KEY;
  if (!url || !key) {
    console.error('keepalive: faltan VITE_SUPABASE_URL o VITE_SUPABASE_ANON_KEY');
    return new Response('sin configurar', { status: 500 });
  }
  const res = await fetch(`${url}/rest/v1/rpc/quiz_public`, {
    method: 'POST',
    headers: { apikey: key, Authorization: `Bearer ${key}`, 'content-type': 'application/json' },
    body: JSON.stringify({ p_code: 'KEEPAL1V' }),
  });
  console.log('keepalive: la base de datos responde', res.status);
  return new Response(res.ok ? 'ok' : 'error', { status: res.ok ? 200 : 502 });
};

// todos los días a las 05:17 UTC
export const config = { schedule: '17 5 * * *' };
