// Edge Function «quiz-grade»: corrige con IA los casos de desarrollo de un intento de examen en línea.
// La llama la página del alumno justo después de enviar (con el identificador y el token del intento)
// o un profesor de la organización para reintentar una corrección que quedó pendiente.
//
// Cada intento se corrige una sola vez y solo existe si el examen lo admitió (lista de alumnos, intentos
// máximos, tope por examen); además hay un tope diario de correcciones por organización
// (ai_access.grading_daily_limit), independiente del tope de usos del profesor.
import { createClient } from "npm:@supabase/supabase-js@2";
import {
  GRADE_SCHEMA,
  Grading,
  SYSTEM_GRADE,
  gradePrompt,
  normalizeGrading,
  quizFinalScore,
} from "../_shared/ai.ts";
import { AiError, ask, modelClient } from "../_shared/model.ts";
import { corsHeaders } from "../_shared/stripe.ts";

const ORIGINS = (
  Deno.env.get("ALLOWED_ORIGINS") ?? "https://korrige.es,https://www.korrige.es"
)
  .split(",")
  .map((s) => s.trim());
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const json = (req: Request, status: number, body: unknown) =>
  new Response(JSON.stringify(body), {
    status,
    headers: {
      ...corsHeaders(req, ORIGINS),
      "content-type": "application/json; charset=utf-8",
    },
  });

interface CaseQuestion {
  tipo?: string;
  intro?: string;
  enunciado?: string;
  solucion?: string;
  criterios?: string;
  tema?: string;
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS")
    return new Response("ok", { headers: corsHeaders(req, ORIGINS) });
  if (req.method !== "POST")
    return json(req, 405, { ok: false, error: "method" });
  let body: { attempt_id?: string; token?: string };
  try {
    body = await req.json();
  } catch {
    return json(req, 400, { ok: false, error: "json" });
  }
  const attemptId = String(body?.attempt_id ?? "");
  const token = String(body?.token ?? "");
  if (!UUID.test(attemptId))
    return json(req, 400, { ok: false, error: "attempt_id" });

  const admin = createClient(
    Deno.env.get("SUPABASE_URL")!,
    Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,
    { auth: { persistSession: false } },
  );
  const { data: attempt } = await admin
    .from("ai_quiz_attempts")
    .select("*")
    .eq("id", attemptId)
    .maybeSingle();
  if (!attempt) return json(req, 404, { ok: false, error: "not_found" });

  // quién llama: el alumno (con el token del intento) o un miembro de la organización
  let allowed = UUID.test(token) && token === attempt.token;
  if (!allowed) {
    const auth = req.headers.get("authorization");
    if (auth) {
      const db = createClient(
        Deno.env.get("SUPABASE_URL")!,
        Deno.env.get("SUPABASE_ANON_KEY")!,
        {
          global: { headers: { Authorization: auth } },
          auth: { persistSession: false },
        },
      );
      const { data } = await db.rpc("has_ai", { p_org: attempt.org_id });
      allowed = data === true;
    }
  }
  if (!allowed) return json(req, 404, { ok: false, error: "not_found" });

  const view = async () => {
    const { data } = await admin.rpc("quiz_attempt", {
      p_attempt: attemptId,
      p_token: attempt.token,
    });
    return data;
  };
  // ya corregido, o corregido y a la espera de que el profesor publique la nota
  if (attempt.status === "corregido" || attempt.status === "revision")
    return json(req, 200, { ok: true, result: await view() });

  const key = Deno.env.get("ANTHROPIC_API_KEY");
  if (!key) return json(req, 503, { ok: false, error: "ai_not_configured" });

  // se reserva el intento: si otra petición ya lo está corrigiendo, esta no hace nada.
  // Una corrección que lleva más de 5 minutos «en curso» se da por perdida y se puede repetir.
  const stale = new Date(Date.now() - 5 * 60 * 1000).toISOString();
  const { data: claimed } = await admin
    .from("ai_quiz_attempts")
    .update({ status: "corrigiendo", status_at: new Date().toISOString() })
    .eq("id", attemptId)
    .or(`status.eq.pendiente,and(status.eq.corrigiendo,status_at.lt.${stale})`)
    .select("id");
  if (!claimed?.length)
    return json(req, 409, { ok: false, error: "grading_in_progress" });
  const release = () =>
    admin
      .from("ai_quiz_attempts")
      .update({ status: "pendiente", status_at: new Date().toISOString() })
      .eq("id", attemptId);

  try {
    const [{ data: quiz }, { data: access }, { count }] = await Promise.all([
      admin
        .from("ai_quizzes")
        .select("id, org_id, folder_id, title, questions, case_weight, review_cases")
        .eq("id", attempt.quiz_id)
        .single(),
      admin
        .from("ai_access")
        .select("grading_daily_limit")
        .eq("org_id", attempt.org_id)
        .maybeSingle(),
      admin
        .from("ai_usage")
        .select("id", { count: "exact", head: true })
        .eq("org_id", attempt.org_id)
        .eq("action", "quiz_grade")
        .gte("created_at", new Date(Date.now() - 24 * 3600 * 1000).toISOString()),
    ]);
    if (!quiz || !access) {
      await release();
      return json(req, 403, { ok: false, error: "forbidden" });
    }
    const questions = quiz.questions as CaseQuestion[];
    const done = (attempt.cases ?? []) as {
      q: number;
      nota: number;
      payload: Grading | null;
    }[];
    const todo = questions
      .map((q, i) => ({ q, i }))
      .filter(
        ({ q, i }) => q.tipo === "desarrollo" && !done.some((d) => d.q === i),
      );
    if ((count ?? 0) + todo.length > access.grading_daily_limit) {
      await release();
      return json(req, 429, { ok: false, error: "ai_quota" });
    }

    const client = modelClient(key);
    const graded = await Promise.all(
      todo.map(async ({ q, i }) => {
        const { data: usage } = await admin
          .from("ai_usage")
          .insert({ org_id: attempt.org_id, action: "quiz_grade" })
          .select("id")
          .single();
        const caseText = `${q.intro ?? ""}\n\nCuestiones:\n${q.enunciado ?? ""}${q.solucion ? `\n\nSolución de referencia:\n${q.solucion}` : ""}`;
        const out = await ask<Grading>(
          client,
          SYSTEM_GRADE,
          [
            {
              type: "text",
              text: gradePrompt(
                caseText,
                q.criterios ?? "",
                String(attempt.answers[i] ?? ""),
              ),
            },
          ],
          GRADE_SCHEMA,
        );
        if (usage)
          await admin
            .from("ai_usage")
            .update({
              ok: true,
              model: out.model,
              input_tokens: out.input,
              output_tokens: out.output,
            })
            .eq("id", usage.id);
        const g = normalizeGrading(out.data);
        return { q: i, nota: g.nota, payload: g, question: q };
      }),
    );

    const cases = [
      ...done,
      ...graded.map(({ q, nota, payload }) => ({ q, nota, payload })),
    ].sort((a, b) => a.q - b.q);
    const score = quizFinalScore(
      attempt.test_score === null ? null : Number(attempt.test_score),
      cases.map((c) => Number(c.nota)),
      Number(quiz.case_weight),
    );
    const { error } = await admin
      .from("ai_quiz_attempts")
      .update({
        cases,
        score,
        // si el profesor quiere revisar los casos, el alumno no ve la nota hasta que la publique
        status: quiz.review_cases && graded.length ? "revision" : "corregido",
        status_at: new Date().toISOString(),
      })
      .eq("id", attemptId);
    if (error) throw new Error(error.message);
    // las correcciones también alimentan «Resultados» (errores por tipo y por tema)
    if (graded.length)
      await admin.from("ai_gradings").insert(
        graded.map(({ q, payload, question }) => ({
          org_id: attempt.org_id,
          folder_id: quiz.folder_id,
          created_by: null,
          student_label: attempt.student_label,
          group_label: attempt.group_label,
          topic: (question.tema || payload.tema || "").slice(0, 200),
          case_title: `${quiz.title} · ${(question.intro ?? "").split("\n")[0]}`.slice(0, 200),
          answer: String(attempt.answers[q] ?? ""),
          score: payload.nota,
          payload,
        })),
      );
    return json(req, 200, { ok: true, result: await view() });
  } catch (e) {
    await release();
    if (e instanceof AiError)
      return json(req, e.status, { ok: false, error: e.code });
    console.error("quiz-grade: error inesperado", (e as Error).message);
    return json(req, 500, { ok: false, error: "ai_failed" });
  }
});
