// Llamadas al modelo de IA, compartidas por las funciones «ai» y «quiz-grade».
// Secretos: ANTHROPIC_API_KEY (obligatorio). Opcionales: ANTHROPIC_WORKSPACE_ID, AI_MODEL, AI_EFFORT.
import Anthropic from "npm:@anthropic-ai/sdk@^1";

const MODEL = Deno.env.get("AI_MODEL") ?? "claude-opus-5-5";
const EFFORT = (Deno.env.get("AI_EFFORT") ?? "medium") as
  | "low"
  | "medium"
  | "high";

/** Cliente del modelo. Una clave sin espacio de trabajo asignado necesita que se le indique cuál usar. */
export function modelClient(key: string): Anthropic {
  const workspace = Deno.env.get("ANTHROPIC_WORKSPACE_ID");
  return new Anthropic({
    apiKey: key,
    ...(workspace
      ? { defaultHeaders: { "anthropic-workspace-id": workspace } }
      : {}),
  });
}

export class AiError extends Error {
  constructor(
    public code: string,
    public status = 502,
  ) {
    super(code);
  }
}

/** Una llamada al modelo con salida JSON que cumple el esquema. Devuelve el objeto y el consumo. */
export async function ask<T>(
  client: Anthropic,
  system: string,
  content: Anthropic.Beta.BetaContentBlockParam[],
  schema: unknown,
): Promise<{ data: T; model: string; input: number; output: number }> {
  let msg: Anthropic.Beta.BetaMessage;
  try {
    // en streaming: las respuestas largas no chocan con el tiempo de espera de HTTP
    msg = await client.beta.messages
      .stream({
        model: MODEL,
        max_tokens: 32000,
        // si el modelo declina por sus filtros de seguridad, la API reintenta con el modelo de reserva
        betas: ["server-side-fallback-2026-07-01"],
        fallbacks: "default",
        system,
        messages: [{ role: "user", content }],
        output_config: {
          effort: EFFORT,
          format: {
            type: "json_schema",
            schema: schema as Record<string, unknown>,
          },
        },
      })
      .finalMessage();
  } catch (e) {
    if (e instanceof Anthropic.AuthenticationError)
      throw new AiError("ai_not_configured", 503);
    if (e instanceof Anthropic.RateLimitError)
      throw new AiError("ai_busy", 503);
    if (e instanceof Anthropic.BadRequestError) {
      console.error("ai: petición rechazada", e.message);
      throw new AiError("ai_bad_request", 502);
    }
    if (e instanceof Anthropic.APIError) {
      console.error("ai: error de la API", e.status, e.message);
      throw new AiError("ai_failed", 502);
    }
    throw e;
  }
  if (msg.stop_reason === "refusal") throw new AiError("ai_refused", 422);
  if (msg.stop_reason === "max_tokens") throw new AiError("ai_too_long", 422);
  const textBlock = msg.content.find(
    (b): b is Anthropic.Beta.BetaTextBlock => b.type === "text",
  );
  if (!textBlock) throw new AiError("ai_empty", 502);
  let data: T;
  try {
    data = JSON.parse(textBlock.text) as T;
  } catch {
    throw new AiError("ai_empty", 502);
  }
  const u = msg.usage;
  return {
    data,
    model: msg.model,
    input:
      (u.input_tokens ?? 0) +
      (u.cache_read_input_tokens ?? 0) +
      (u.cache_creation_input_tokens ?? 0),
    output: u.output_tokens ?? 0,
  };
}
