/** Herramientas del banco de preguntas: traer los tests que la academia ya tiene y explicarlos con IA. */
import { ChangeEvent, FormEvent, useState } from "react";
import { ErrorBox, Field, Modal, Notice } from "../../components/ui";
import { tr } from "../../i18n/app";
import { AiFolder, AiItem, CheckedQuestion, aiErrorMessage, extractText, foldersInOrder } from "../../lib/ai";
import { useSession } from "../AuthContext";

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

/**
 * Editar un elemento del banco. En una pregunta tipo test se cambia todo (enunciado, opciones,
 * respuesta correcta, fundamento y explicación); en cualquier elemento, el tema en el que está.
 */
export function EditItem({ item, folders, rootId, onClose, onSaved }: { item: AiItem; folders: AiFolder[]; rootId: string | null; onClose: () => void; onSaved: () => Promise<void> }) {
  const { db } = useSession();
  const isTest = item.kind === "test";
  const q = item.payload as CheckedQuestion;
  const [enunciado, setEnunciado] = useState(isTest ? q.enunciado : "");
  const [opciones, setOpciones] = useState<string[]>(isTest ? q.opciones : []);
  const [correcta, setCorrecta] = useState(isTest ? q.correcta : 0);
  const [fundamento, setFundamento] = useState(isTest ? (q.fundamento ?? "") : "");
  const [explicacion, setExplicacion] = useState(isTest ? (q.explicacion ?? "") : "");
  const [folder, setFolder] = useState(item.folder_id ?? "");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  // temas del mismo curso (o de toda la organización si el elemento está fuera de un curso)
  const places = foldersInOrder(folders, rootId);
  const root = folders.find((f) => f.id === rootId);
  const clean = opciones.map((o) => o.trim());
  const valid = !isTest || (enunciado.trim().length > 0 && clean.length >= 2 && clean.every(Boolean) && correcta < clean.length);
  async function save(e: FormEvent) {
    e.preventDefault();
    if (!valid) return;
    setBusy(true);
    setError("");
    try {
      const patch: Record<string, unknown> = { folder_id: folder || null };
      if (isTest) {
        const touched = enunciado.trim() !== q.enunciado || correcta !== q.correcta || clean.join("\u0001") !== q.opciones.join("\u0001");
        // al tocar la pregunta, el aviso de la IA queda atendido; la cita ya no se da por comprobada
        const { revisar: _r, ...rest } = q;
        patch.payload = { ...rest, enunciado: enunciado.trim(), opciones: clean, correcta, fundamento: fundamento.trim(), explicacion: explicacion.trim(), ...(touched ? { editada: true } : {}) };
      }
      await db.update("ai_items", { id: item.id }, patch);
      await onSaved();
      onClose();
    } catch (err) {
      setError((err as Error).message);
      setBusy(false);
    }
  }
  return (
    <Modal title={isTest ? tr("Editar pregunta") : tr("Cambiar de tema")} onClose={onClose} wide>
      <form onSubmit={save} className="space-y-3" data-testid="bank-edit">
        {isTest && (
          <>
            {q.revisar && (
              <p className="rounded bg-red-50 px-2 py-1 text-sm text-red-800">
                <b>{tr("Revisar")}:</b> {q.revisar}
              </p>
            )}
            <Field label={tr("Enunciado")}>
              <textarea className="input min-h-[5rem]" value={enunciado} onChange={(e) => setEnunciado(e.target.value)} required />
            </Field>
            <fieldset className="space-y-2">
              <legend className="label">{tr("Opciones (marca la correcta)")}</legend>
              {opciones.map((o, j) => (
                <div key={j} className="flex items-center gap-2">
                  <input type="radio" name="correcta" checked={correcta === j} onChange={() => setCorrecta(j)} aria-label={tr("Opción {l} correcta", { l: "abcdef"[j] })} />
                  <span className="font-mono text-sm">{"abcdef"[j]})</span>
                  <input className="input" value={o} onChange={(e) => setOpciones(opciones.map((x, k) => (k === j ? e.target.value : x)))} required />
                  {opciones.length > 2 && (
                    <button
                      type="button"
                      className="text-xs text-red-700 hover:underline"
                      onClick={() => {
                        setOpciones(opciones.filter((_, k) => k !== j));
                        setCorrecta(correcta === j ? 0 : correcta > j ? correcta - 1 : correcta);
                      }}
                    >
                      {tr("Quitar")}
                    </button>
                  )}
                </div>
              ))}
              {opciones.length < 5 && (
                <button type="button" className="btn btn-sm" onClick={() => setOpciones([...opciones, ""])}>
                  + {tr("Añadir opción")}
                </button>
              )}
            </fieldset>
            <Field label={tr("Fundamento")} hint={tr("El artículo o epígrafe en que se basa.")}>
              <input className="input" value={fundamento} onChange={(e) => setFundamento(e.target.value)} />
            </Field>
            <Field label={tr("Explicación")} hint={tr("Lo que lee el alumno al corregir.")}>
              <textarea className="input min-h-[4rem]" value={explicacion} onChange={(e) => setExplicacion(e.target.value)} />
            </Field>
          </>
        )}
        <Field label={tr("Tema en el que está")}>
          <select className="input" value={folder} onChange={(e) => setFolder(e.target.value)} data-testid="bank-edit-folder">
            <option value={rootId ?? ""}>{root ? tr("{curso} (sin tema)", { curso: root.name }) : tr("Sin curso")}</option>
            {places.map((x) => (
              <option key={x.folder.id} value={x.folder.id}>
                {"\u00A0\u00A0\u00A0".repeat(x.depth - 1) + x.folder.name}
              </option>
            ))}
          </select>
        </Field>
        <ErrorBox error={error} />
        <div className="flex gap-2">
          <button className="btn-primary" disabled={busy || !valid}>
            {tr("Guardar")}
          </button>
          <button type="button" className="btn" onClick={onClose}>
            {tr("Cancelar")}
          </button>
        </div>
      </form>
    </Modal>
  );
}
