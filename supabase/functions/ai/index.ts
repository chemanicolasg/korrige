// Edge Function «ai»: módulo de IA de Korrige (generar preguntas y casos, corregir casos).
// Solo responde a miembros de una organización con el módulo activado (tabla ai_access).
//
// Secretos: ANTHROPIC_API_KEY (obligatorio). Opcionales: ANTHROPIC_WORKSPACE_ID, AI_MODEL, AI_EFFORT, ALLOWED_ORIGINS.
// SUPABASE_URL, SUPABASE_ANON_KEY y SUPABASE_SERVICE_ROLE_KEY los inyecta Supabase.
import Anthropic from "npm:@anthropic-ai/sdk@^1";
import { createClient } from "npm:@supabase/supabase-js@2";
import {
  CASE_SCHEMA,
  CLASSIFY_SCHEMA,
  EXPLAIN_SCHEMA,
  IMPORT_SCHEMA,
  SYSTEM_EXPLAIN,
  SYSTEM_IMPORT,
  applyExplanations,
  explainPrompt,
  importPrompt,
  readImported,
  CaseItem,
  FolderNode,
  GRADE_SCHEMA,
  Grading,
  MAX_CONTEXT_CHARS,
  MAX_STYLE_CHARS,
  SUPUESTO_SCHEMA,
  SYSTEM_CLASSIFY,
  SYSTEM_GENERATE,
  SupuestoItem,
  SYSTEM_GRADE,
  TEST_SCHEMA,
  TestQuestion,
  caseAsText,
  checkQuestions,
  classifyPrompt,
  folderChain,
  generatePrompt,
  gradePrompt,
  leafTopics,
  readAssignments,
  normalizeGrading,
  parseRequest,
  standingInstructions,
} from "../_shared/ai.ts";
import { AiError, ask, modelClient } from "../_shared/model.ts";
import { corsHeaders } from "../_shared/stripe.ts";

const ORIGINS = (
  Deno.env.get("ALLOWED_ORIGINS") ?? "https://korrige.es,https://www.korrige.es"
)
  .split(",")
  .map((s) => s.trim());
const json = (req: Request, status: number, body: unknown) =>
  new Response(JSON.stringify(body), {
    status,
    headers: {
      ...corsHeaders(req, ORIGINS),
      "content-type": "application/json; charset=utf-8",
    },
  });

Deno.serve(async (req) => {
  if (req.method === "OPTIONS")
    return new Response("ok", { headers: corsHeaders(req, ORIGINS) });
  if (req.method !== "POST")
    return json(req, 405, { ok: false, error: "method" });
  const auth = req.headers.get("authorization");
  if (!auth) return json(req, 401, { ok: false, error: "auth" });

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return json(req, 400, { ok: false, error: "json" });
  }
  const parsed = parseRequest(body);
  if (!parsed.ok) return json(req, 400, { ok: false, error: parsed.error });
  const r = parsed.req;

  // todo se lee y se guarda con la sesión de quien llama: RLS decide qué puede ver
  const db = createClient(
    Deno.env.get("SUPABASE_URL")!,
    Deno.env.get("SUPABASE_ANON_KEY")!,
    {
      global: { headers: { Authorization: auth } },
      auth: { persistSession: false },
    },
  );
  const { data: userData } = await db.auth.getUser();
  const userId = userData?.user?.id;
  if (!userId) return json(req, 401, { ok: false, error: "auth" });
  const { data: allowed } = await db.rpc("has_ai", { p_org: r.org_id });
  if (!allowed) return json(req, 403, { ok: false, error: "forbidden" });

  const key = Deno.env.get("ANTHROPIC_API_KEY");
  if (!key) return json(req, 503, { ok: false, error: "ai_not_configured" });

  // tope diario por organización; el uso se anota antes de llamar (los intentos fallidos también cuentan)
  const admin = createClient(
    Deno.env.get("SUPABASE_URL")!,
    Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,
    { auth: { persistSession: false } },
  );
  const dayAgo = new Date(Date.now() - 24 * 3600 * 1000).toISOString();
  const [{ data: access }, { count, error: countError }] = await Promise.all([
    admin
      .from("ai_access")
      .select("daily_limit")
      .eq("org_id", r.org_id)
      .maybeSingle(),
    admin
      .from("ai_usage")
      .select("id", { count: "exact", head: true })
      .eq("org_id", r.org_id)
      // las correcciones de exámenes de alumnos tienen su propio tope
      .neq("action", "quiz_grade")
      .gte("created_at", dayAgo),
  ]);
  if (countError || !access)
    return json(req, 503, { ok: false, error: "ai_failed" });
  if ((count ?? 0) >= access.daily_limit)
    return json(req, 429, { ok: false, error: "ai_quota" });
  const { data: usage, error: usageError } = await admin
    .from("ai_usage")
    .insert({
      org_id: r.org_id,
      user_id: userId,
      action: r.action === "generate" ? `generate_${r.kind}` : r.action,
    })
    .select("id")
    .single();
  if (usageError) return json(req, 503, { ok: false, error: "ai_failed" });
  const settle = (model: string, input: number, output: number) =>
    admin
      .from("ai_usage")
      .update({ ok: true, model, input_tokens: input, output_tokens: output })
      .eq("id", usage.id);

  const client = modelClient(key);
  try {
    if (r.action === "classify") {
      // repartir preguntas tipo test entre los temas que cuelgan de una carpeta
      const [{ data: rows }, { data: folderRows }] = await Promise.all([
        db.from("ai_items").select("id, org_id, kind, payload").in("id", r.item_ids),
        db.from("ai_folders").select("id, parent_id, name, instructions").eq("org_id", r.org_id),
      ]);
      const items = (rows ?? []).filter((i) => i.org_id === r.org_id && i.kind === "test");
      const topics = leafTopics((folderRows ?? []) as FolderNode[], r.folder_id);
      if (!items.length) return json(req, 404, { ok: false, error: "item_not_found" });
      if (topics.length < 2) return json(req, 400, { ok: false, error: "no_topics" });
      const out = await ask<{ asignaciones: { pregunta: number; tema: number }[] }>(
        client,
        SYSTEM_CLASSIFY,
        [
          {
            type: "text",
            text: classifyPrompt(
              topics.map((t) => ({
                name: t.name,
                // de las instrucciones del tema interesan sus epígrafes, no la coletilla
                text: t.instructions.replace(/^Epígrafes del programa oficial de este tema:\s*/i, "").split("\n")[0],
              })),
              items.map((i) => {
                const q = i.payload as TestQuestion;
                return { enunciado: q.enunciado, correcta: q.opciones?.[q.correcta] ?? "" };
              }),
            ),
          },
        ],
        CLASSIFY_SCHEMA,
      );
      await settle(out.model, out.input, out.output);
      const map = readAssignments(out.data.asignaciones, items.length, topics.length);
      // un cambio por tema, no uno por pregunta
      const byTopic = new Map<string, string[]>();
      for (const [q, t] of map) byTopic.set(topics[t].id, [...(byTopic.get(topics[t].id) ?? []), items[q].id]);
      for (const [folder, ids] of byTopic) {
        const { error } = await db.from("ai_items").update({ folder_id: folder }).in("id", ids);
        if (error) return json(req, 500, { ok: false, error: "save_failed" });
      }
      return json(req, 200, { ok: true, moved: map.size, unassigned: items.length - map.size });
    }
    if (r.action === "import") {
      // pasar al banco preguntas que la academia ya tiene escritas
      if (r.folder_id) {
        const { data: f } = await db.from("ai_folders").select("id, org_id").eq("id", r.folder_id).maybeSingle();
        if (!f || f.org_id !== r.org_id) return json(req, 404, { ok: false, error: "folder_not_found" });
      }
      const out = await ask<{ preguntas: Parameters<typeof readImported>[0]; avisos: string[] }>(
        client,
        SYSTEM_IMPORT,
        [{ type: "text", text: importPrompt(r.text) }],
        IMPORT_SCHEMA,
      );
      const { questions, dropped, noAnswer } = readImported(out.data.preguntas ?? []);
      await settle(out.model, out.input, out.output);
      if (!questions.length) return json(req, 422, { ok: false, error: noAnswer ? "import_no_answers" : "ai_empty" });
      const { data: rows, error } = await db
        .from("ai_items")
        .insert(questions.map((q) => ({ org_id: r.org_id, folder_id: r.folder_id, material_id: null, kind: "test", topic: q.tema, payload: { ...q, importada: true } })))
        .select("*");
      if (error) return json(req, 500, { ok: false, error: "save_failed" });
      return json(req, 200, { ok: true, items: rows, dropped, no_answer: noAnswer, notes: out.data.avisos ?? [] });
    }
    if (r.action === "explain") {
      // añadir explicación y fundamento a preguntas del banco
      const [{ data: rows }, { data: found }] = await Promise.all([
        db.from("ai_items").select("id, org_id, kind, payload").in("id", r.item_ids),
        r.material_ids.length
          ? db.from("ai_materials").select("id, org_id, kind, title, content").in("id", r.material_ids)
          : Promise.resolve({ data: [] as { id: string; org_id: string; kind: string; title: string; content: string }[] }),
      ]);
      const items = (rows ?? []).filter((i) => i.org_id === r.org_id && i.kind === "test");
      if (!items.length) return json(req, 404, { ok: false, error: "item_not_found" });
      const materials = (found ?? []).filter((m) => m.org_id === r.org_id && m.kind === "temario").sort((a, b) => a.id.localeCompare(b.id));
      if (materials.length !== r.material_ids.length) return json(req, 404, { ok: false, error: "material_not_found" });
      const source = materials.map((m) => m.content).join("\n\n");
      if (source.length > MAX_CONTEXT_CHARS) return json(req, 413, { ok: false, error: "ai_context_too_big" });
      const questions = items.map((i) => i.payload as TestQuestion);
      const out = await ask<{ explicaciones: Parameters<typeof applyExplanations>[1] }>(
        client,
        SYSTEM_EXPLAIN,
        [
          ...materials.map((m, i) => ({
            type: "text" as const,
            text: `<temario titulo="${m.title.replace(/"/g, "'")}">\n${m.content}\n</temario>`,
            ...(i === materials.length - 1 ? { cache_control: { type: "ephemeral" as const } } : {}),
          })),
          { type: "text" as const, text: explainPrompt(questions) },
        ],
        EXPLAIN_SCHEMA,
      );
      await settle(out.model, out.input, out.output);
      const done = applyExplanations(questions, out.data.explicaciones ?? [], source);
      let explained = 0;
      let flagged = 0;
      for (let i = 0; i < items.length; i++) {
        const q = done[i];
        if (!q) continue;
        // el permiso ya se ha comprobado al leer la pregunta con la sesión de quien llama
        const { error } = await admin.from("ai_items").update({ payload: q }).eq("id", items[i].id).eq("org_id", r.org_id);
        if (error) return json(req, 500, { ok: false, error: "save_failed" });
        if (q.explicacion) explained++;
        if (q.revisar) flagged++;
      }
      return json(req, 200, { ok: true, explained, flagged, total: items.length });
    }
    if (r.action === "generate") {
      const [{ data: found }, { data: folderRows }, { data: settings }] =
        await Promise.all([
          db
            .from("ai_materials")
            .select("id, org_id, kind, title, content")
            .in("id", r.material_ids),
          db
            .from("ai_folders")
            .select("id, parent_id, name, instructions, lang")
            .eq("org_id", r.org_id),
          db
            .from("ai_settings")
            .select("instructions")
            .eq("org_id", r.org_id)
            .maybeSingle(),
        ]);
      // siempre en el mismo orden: así la caché del temario sirve entre generaciones
      const materials = (found ?? [])
        .filter((m) => m.org_id === r.org_id && m.kind === "temario")
        .sort((a, b) => a.id.localeCompare(b.id));
      if (materials.length !== r.material_ids.length)
        return json(req, 404, { ok: false, error: "material_not_found" });
      const source = materials.map((m) => m.content).join("\n\n");
      if (source.length > MAX_CONTEXT_CHARS)
        return json(req, 413, { ok: false, error: "ai_context_too_big" });
      const folders = (folderRows ?? []) as FolderNode[];
      const chain = folderChain(folders, r.folder_id);
      if (r.folder_id && !chain.length)
        return json(req, 404, { ok: false, error: "folder_not_found" });
      // idioma del curso: si el profesor lo ha fijado, las preguntas salen en ese idioma
      const language = { ca: "catalán", es: "castellano", en: "inglés" }[
        String((chain[0] as { lang?: string } | undefined)?.lang ?? "")
      ];
      const standing = [
        standingInstructions(settings?.instructions ?? "", chain),
        language
          ? `- Idioma del curso: escribe los enunciados, las opciones y las explicaciones en ${language}, aunque el temario esté en otro idioma. La cita literal se copia tal cual, en el idioma del temario.`
          : "",
      ]
        .filter(Boolean)
        .join("\n");

      // ejemplos de estilo: los de la carpeta primero, luego los de cada nivel superior y los generales
      const { data: styles } = await db
        .from("ai_materials")
        .select("title, content, folder_id, created_at")
        .eq("org_id", r.org_id)
        .eq("kind", "estilo")
        .order("created_at", { ascending: false })
        .limit(60);
      const near = [...chain].reverse().map((f) => f.id as string | null);
      near.push(null);
      let room = MAX_STYLE_CHARS;
      const style = (styles ?? [])
        .filter((s) => near.includes(s.folder_id))
        .sort((a, b) => near.indexOf(a.folder_id) - near.indexOf(b.folder_id))
        .map((s) => {
          const part = s.content.slice(0, room);
          room -= part.length;
          return part ? `### ${s.title}\n${part}` : "";
        })
        .filter(Boolean)
        .join("\n\n");

      const content: Anthropic.Beta.BetaContentBlockParam[] = [
        // el temario va primero y con caché: varias generaciones seguidas sobre lo mismo lo reutilizan
        ...materials.map((m, i) => ({
          type: "text" as const,
          text: `<temario titulo="${m.title.replace(/"/g, "'")}">\n${m.content}\n</temario>`,
          ...(i === materials.length - 1
            ? { cache_control: { type: "ephemeral" as const } }
            : {}),
        })),
        ...(style
          ? [
              {
                type: "text" as const,
                text: `<ejemplos_de_estilo>\n${style}\n</ejemplos_de_estilo>`,
              },
            ]
          : []),
        { type: "text", text: generatePrompt(r, standing) },
      ];
      const placed = {
        org_id: r.org_id,
        folder_id: r.folder_id,
        material_id: materials.length === 1 ? materials[0].id : null,
      };

      if (r.kind === "test") {
        const out = await ask<{ preguntas: TestQuestion[]; avisos: string[] }>(
          client,
          SYSTEM_GENERATE,
          content,
          TEST_SCHEMA,
        );
        const { questions, dropped } = checkQuestions(
          out.data.preguntas ?? [],
          source,
          r.options,
        );
        await settle(out.model, out.input, out.output);
        if (!questions.length)
          return json(req, 422, { ok: false, error: "ai_empty" });
        const { data: rows, error } = await db
          .from("ai_items")
          .insert(
            questions.map((q) => ({
              ...placed,
              kind: "test",
              topic: q.tema.slice(0, 200),
              payload: q,
            })),
          )
          .select("*");
        if (error) return json(req, 500, { ok: false, error: "save_failed" });
        return json(req, 200, {
          ok: true,
          items: rows,
          dropped,
          notes: out.data.avisos ?? [],
        });
      }
      if (r.kind === "supuesto") {
        const out = await ask<SupuestoItem & { avisos: string[] }>(
          client,
          SYSTEM_GENERATE,
          content,
          SUPUESTO_SCHEMA,
        );
        let dropped = 0;
        const situaciones = (out.data.situaciones ?? [])
          .map((s) => {
            const c = checkQuestions(s.preguntas ?? [], source, r.options);
            dropped += c.dropped;
            return {
              titulo: s.titulo ?? "",
              enunciado: s.enunciado ?? "",
              preguntas: c.questions,
            };
          })
          .filter((s) => s.preguntas.length);
        await settle(out.model, out.input, out.output);
        if (!situaciones.length)
          return json(req, 422, { ok: false, error: "ai_empty" });
        const payload: SupuestoItem = {
          titulo: out.data.titulo ?? "",
          contexto: out.data.contexto ?? "",
          situaciones,
          tema: out.data.tema ?? "",
        };
        const { data: rows, error } = await db
          .from("ai_items")
          .insert({
            ...placed,
            kind: "supuesto",
            topic: payload.tema.slice(0, 200),
            payload,
          })
          .select("*");
        if (error) return json(req, 500, { ok: false, error: "save_failed" });
        return json(req, 200, {
          ok: true,
          items: rows,
          dropped,
          notes: out.data.avisos ?? [],
        });
      }
      const out = await ask<{ casos: CaseItem[]; avisos: string[] }>(
        client,
        SYSTEM_GENERATE,
        content,
        CASE_SCHEMA,
      );
      const cases = (out.data.casos ?? []).filter(
        (c) => c.enunciado?.trim() && c.preguntas?.length && c.solucion?.trim(),
      );
      await settle(out.model, out.input, out.output);
      if (!cases.length)
        return json(req, 422, { ok: false, error: "ai_empty" });
      const { data: rows, error } = await db
        .from("ai_items")
        .insert(
          cases.map((c) => ({
            ...placed,
            kind: "caso",
            topic: c.tema.slice(0, 200),
            payload: c,
          })),
        )
        .select("*");
      if (error) return json(req, 500, { ok: false, error: "save_failed" });
      return json(req, 200, {
        ok: true,
        items: rows,
        dropped: 0,
        notes: out.data.avisos ?? [],
      });
    }

    // corregir un caso práctico
    let caseText = r.case_text;
    let rubric = r.rubric;
    let caseTitle = "";
    let topic = "";
    let folderId = r.folder_id;
    if (r.item_id) {
      const { data: item } = await db
        .from("ai_items")
        .select("id, org_id, kind, topic, payload, folder_id")
        .eq("id", r.item_id)
        .maybeSingle();
      if (!item || item.org_id !== r.org_id || item.kind !== "caso")
        return json(req, 404, { ok: false, error: "item_not_found" });
      const c = item.payload as CaseItem;
      ({ caseText, rubric } = caseAsText(c));
      caseTitle = c.titulo;
      topic = item.topic;
      // la corrección se guarda donde está el caso
      folderId = item.folder_id ?? folderId;
    }
    const out = await ask<Grading>(
      client,
      SYSTEM_GRADE,
      [{ type: "text", text: gradePrompt(caseText, rubric, r.answer) }],
      GRADE_SCHEMA,
    );
    const g = normalizeGrading(out.data);
    await settle(out.model, out.input, out.output);
    const { data: row, error } = await db
      .from("ai_gradings")
      .insert({
        org_id: r.org_id,
        folder_id: folderId,
        item_id: r.item_id,
        student_label: r.student_label,
        group_label: r.group_label,
        topic: (topic || g.tema || "").slice(0, 200),
        case_title: (caseTitle || caseText.split("\n")[0]).slice(0, 200),
        answer: r.answer,
        score: g.nota,
        payload: g,
      })
      .select("*")
      .single();
    if (error) return json(req, 500, { ok: false, error: "save_failed" });
    return json(req, 200, { ok: true, grading: row });
  } catch (e) {
    if (e instanceof AiError)
      return json(req, e.status, { ok: false, error: e.code });
    console.error("ai: error inesperado", (e as Error).message);
    return json(req, 500, { ok: false, error: "ai_failed" });
  }
});
