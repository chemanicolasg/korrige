/** Herramientas del banco de preguntas: traer los tests que la academia ya tiene y explicarlos con IA. */
import { ChangeEvent, FormEvent, useState } from "react";
import { ErrorBox, Field, Modal, Notice } from "../../components/ui";
import { tr } from "../../i18n/app";
import { AiItem, CheckedQuestion, aiErrorMessage, extractText } from "../../lib/ai";

type Call = <T>(body: Record<string, unknown>) => Promise<T>;
const MAX_IMPORT_CHARS = 60_000;
const EXPLAIN_BATCH = 25;
/** Como mucho, las que se explican con un clic (cada tanda de 25 es un uso). */
const EXPLAIN_MAX = 100;

/** Trocea un texto largo por líneas en blanco, sin partir preguntas, en partes que quepan en una llamada. */
export function splitForImport(text: string, max = MAX_IMPORT_CHARS): string[] {
  const parts: string[] = [];
  let cur = "";
  for (const block of text.split(/\n\s*\n/)) {
    if (cur && cur.length + block.length + 2 > max) {
      parts.push(cur);
      cur = "";
    }
    cur = cur ? `${cur}\n\n${block}` : block;
    while (cur.length > max) {
      parts.push(cur.slice(0, max));
      cur = cur.slice(max);
    }
  }
  if (cur.trim()) parts.push(cur);
  return parts;
}

/** Preguntas tipo test que todavía no tienen explicación. */
export const withoutExplanation = (items: AiItem[]) => items.filter((i) => i.kind === "test" && !(i.payload as CheckedQuestion).explicacion?.trim());

export function ImportQuestions({ call, folderName, onClose, onDone }: { call: Call; folderName: string; onClose: () => void; onDone: () => Promise<void> }) {
  const [text, setText] = useState("");
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const [result, setResult] = useState<{ added: number; noAnswer: number; dropped: number; notes: string[] } | null>(null);
  const parts = splitForImport(text.trim());

  async function onFile(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    setBusy(tr("Leyendo el archivo…"));
    setError("");
    try {
      setText(await extractText(file));
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy("");
    }
  }
  async function submit(e: FormEvent) {
    e.preventDefault();
    setError("");
    setResult(null);
    const r = { added: 0, noAnswer: 0, dropped: 0, notes: [] as string[] };
    try {
      for (let i = 0; i < parts.length; i++) {
        setBusy(parts.length > 1 ? tr("Importando… parte {i} de {n}", { i: i + 1, n: parts.length }) : tr("Importando… puede tardar un minuto"));
        const res = await call<{ items: AiItem[]; dropped: number; no_answer: number; notes: string[] }>({ action: "import", text: parts[i] });
        r.added += res.items.length;
        r.noAnswer += res.no_answer ?? 0;
        r.dropped += res.dropped ?? 0;
        for (const n of res.notes ?? []) if (!r.notes.includes(n)) r.notes.push(n);
      }
      setText("");
    } catch (err) {
      setError(aiErrorMessage((err as Error).message));
    } finally {
      setBusy("");
      if (r.added || r.noAnswer || r.dropped) setResult(r);
      if (r.added) await onDone();
    }
  }
  return (
    <Modal title={tr("Importar vuestras preguntas")} onClose={onClose} wide>
      <form onSubmit={submit} className="space-y-3" data-testid="bank-import">
        <p className="text-sm text-slate-600">
          {tr("Pega aquí los tests que ya tenéis, o sube el PDF o Word. Tienen que traer las respuestas: una plantilla al final, «Respuesta: b» o la opción marcada. Entran en «{folder}» tal como están escritas; después puedes pedir a la IA que les añada la explicación.", { folder: folderName })}
        </p>
        <label className="btn btn-sm cursor-pointer">
          {tr("Subir PDF o Word")}
          <input type="file" className="sr-only" accept=".pdf,.docx,.txt" onChange={onFile} />
        </label>
        <Field label={tr("Texto de los tests")} hint={text ? tr("{n} caracteres · {u} usos", { n: text.trim().length.toLocaleString("es"), u: parts.length }) : undefined}>
          <textarea className="input min-h-[14rem] font-mono text-xs" value={text} onChange={(e) => setText(e.target.value)} placeholder={"1. El termini màxim per resoldre és de:\na) Un mes.\nb) Tres mesos.\nc) Sis mesos.\nd) Un any.\nResposta: b"} />
        </Field>
        <ErrorBox error={error} />
        {result && (
          <Notice>
            {tr("Añadidas al banco: {n} preguntas.", { n: result.added })}
            {result.noAnswer > 0 && " " + tr("{n} no se han añadido porque el texto no dice cuál es la respuesta correcta.", { n: result.noAnswer })}
            {result.dropped > 0 && " " + tr("{n} estaban incompletas.", { n: result.dropped })}
            {result.notes.length > 0 && " " + result.notes.join(" ")}
          </Notice>
        )}
        <div className="flex flex-wrap gap-2">
          <button className="btn-primary" disabled={!!busy || text.trim().length < 40 || parts.length > 10}>
            {busy || tr("Importar")}
          </button>
          <button type="button" className="btn" onClick={onClose}>
            {tr("Cerrar")}
          </button>
        </div>
        {parts.length > 10 && <p className="text-xs text-red-700">{tr("Es demasiado texto para una vez: impórtalo en varias partes.")}</p>}
      </form>
    </Modal>
  );
}

/**
 * Botón que añade explicación y fundamento a las preguntas sin explicar (oficiales o importadas).
 * Si hay temario elegido, se apoya en él y cita el fragmento; si no, la explicación queda marcada
 * como «sin temario» para que el preparador la revise.
 */
export function ExplainButton({ call, items, materialIds, onDone, onMessage }: { call: Call; items: AiItem[]; materialIds: string[]; onDone: () => Promise<void>; onMessage: (ok: string, error: string) => void }) {
  const pending = withoutExplanation(items);
  const [busy, setBusy] = useState("");
  if (!pending.length) return null;
  const todo = pending.slice(0, EXPLAIN_MAX);
  async function run() {
    if (!confirm(tr("Se van a explicar {n} preguntas ({u} usos). {source} ¿Continuar?", { n: todo.length, u: Math.ceil(todo.length / EXPLAIN_BATCH), source: materialIds.length ? tr("La IA se apoyará en el temario de esta carpeta.") : tr("No hay temario en esta carpeta: las explicaciones saldrán marcadas para revisar.") }))) return;
    let explained = 0;
    let flagged = 0;
    let error = "";
    try {
      for (let i = 0; i < todo.length; i += EXPLAIN_BATCH) {
        setBusy(tr("Explicando… {d} de {t}", { d: i, t: todo.length }));
        const res = await call<{ explained: number; flagged: number }>({ action: "explain", item_ids: todo.slice(i, i + EXPLAIN_BATCH).map((x) => x.id), material_ids: materialIds });
        explained += res.explained;
        flagged += res.flagged;
      }
    } catch (err) {
      error = aiErrorMessage((err as Error).message);
    } finally {
      setBusy("");
      await onDone().catch(() => undefined);
      onMessage(explained || flagged ? tr("Explicadas {n} preguntas.", { n: explained }) + (flagged ? " " + tr("{n} llevan un aviso para que las revises: la respuesta podría no ser correcta o la norma puede haber cambiado.", { n: flagged }) : "") : "", error);
    }
  }
  return (
    <button className="btn btn-sm" disabled={!!busy} onClick={() => void run()} data-testid="bank-explain" title={tr("Añade a cada pregunta por qué es correcta la respuesta y el artículo en que se basa.")}>
      {busy || tr("Explicar con IA ({n})", { n: pending.length })}
    </button>
  );
}
