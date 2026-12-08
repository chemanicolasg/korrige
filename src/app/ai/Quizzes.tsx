/** Exámenes en línea: el profesor los monta con preguntas del banco, comparte el enlace y ve los resultados. */
import { FormEvent, useCallback, useEffect, useMemo, useState } from "react";
import { Empty, ErrorBox, Field, Modal, Notice, Spinner, fmtDateTime, fmtNum } from "../../components/ui";
import { tr } from "../../i18n/app";
import { AiItem, CheckedQuestion, SupuestoItem } from "../../lib/ai";
import { MAX_QUIZ_QUESTIONS, Quiz, QuizAttempt, attemptsCsv, isQuizItem, itemQuestionCount, quizQuestions, quizStats, quizUrl } from "../../lib/quiz";
import { useSession } from "../AuthContext";

const LETTERS = "ABCDE";
const PENALTIES: [number, () => string][] = [
  [0, () => tr("Los errores no restan")],
  [0.25, () => tr("Cada error resta 1/4 de acierto")],
  [0.3333, () => tr("Cada error resta 1/3 de acierto")],
  [0.5, () => tr("Cada error resta 1/2 de acierto")],
];
const bar = (pct: number) => (pct < 50 ? "bg-red-600" : pct < 70 ? "bg-amber-600" : "bg-emerald-600");

function NewQuiz({ items, folderId, onCreated, onCancel }: { items: AiItem[]; folderId: string | null; onCreated: (q: Quiz) => void; onCancel: () => void }) {
  const { db, org } = useSession();
  const usable = useMemo(() => items.filter(isQuizItem), [items]);
  const [title, setTitle] = useState("");
  const [picked, setPicked] = useState<string[]>([]);
  const [penalty, setPenalty] = useState(0);
  const [minutes, setMinutes] = useState("");
  const [showResults, setShowResults] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  // en el orden en que se han marcado
  const chosen = picked.map((id) => usable.find((i) => i.id === id)).filter((i): i is AiItem => !!i);
  const total = chosen.reduce((n, i) => n + itemQuestionCount(i), 0);
  const tooMany = total > MAX_QUIZ_QUESTIONS;
  const label = (it: AiItem) => (it.kind === "supuesto" ? `${tr("Supuesto")}: ${(it.payload as SupuestoItem).titulo} (${tr("{n} preguntas", { n: itemQuestionCount(it) })})` : (it.payload as CheckedQuestion).enunciado);

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (!total || tooMany) return;
    setBusy(true);
    setError("");
    try {
      const [q] = await db.insert<Quiz>("ai_quizzes", {
        org_id: org.id,
        folder_id: folderId,
        title: title.trim(),
        penalty,
        minutes: minutes ? Math.min(600, Math.max(1, Math.trunc(Number(minutes)))) : null,
        show_results: showResults,
        questions: quizQuestions(chosen),
      });
      onCreated(q);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }
  if (!usable.length)
    return (
      <Empty title={tr("Primero genera preguntas tipo test")} action={<button className="btn" onClick={onCancel}>{tr("Volver")}</button>}>
        {tr("Un examen en línea se monta con preguntas tipo test o supuestos tipo test del banco. Genera algunos en «Generar».")}
      </Empty>
    );
  return (
    <form onSubmit={submit} className="card space-y-4 p-5" data-testid="quiz-new">
      <h2 className="text-base font-semibold">{tr("Nuevo examen en línea")}</h2>
      <Field label={tr("Título")}>
        <input className="input" value={title} onChange={(e) => setTitle(e.target.value)} maxLength={160} required placeholder={tr("Simulacro 3 · Procedimiento administrativo")} />
      </Field>
      <fieldset>
        <legend className="label">{tr("Preguntas del examen ({n} elegidas)", { n: total })}</legend>
        <div className="mb-2 flex gap-2">
          <button type="button" className="btn btn-sm" onClick={() => setPicked(usable.map((i) => i.id))}>
            {tr("Marcar todas")}
          </button>
          <button type="button" className="btn btn-sm" onClick={() => setPicked([])}>
            {tr("Quitar todas")}
          </button>
        </div>
        <ul className="max-h-80 space-y-1 overflow-auto rounded-lg border border-slate-200 p-2 text-sm">
          {usable.map((it) => (
            <li key={it.id}>
              <label className="flex items-start gap-2 rounded px-1 py-0.5 hover:bg-slate-50">
                <input type="checkbox" className="mt-1" checked={picked.includes(it.id)} onChange={(e) => setPicked((p) => (e.target.checked ? [...p, it.id] : p.filter((x) => x !== it.id)))} />
                <span className="min-w-0">
                  <span className="break-words">{label(it)}</span>
                  {it.topic && <span className="ml-2 text-xs text-slate-500">{it.topic}</span>}
                </span>
              </label>
            </li>
          ))}
        </ul>
        <span className={`mt-1 block text-xs ${tooMany ? "text-red-700" : "text-slate-500"}`}>
          {tooMany ? tr("Un examen admite como mucho {n} preguntas.", { n: MAX_QUIZ_QUESTIONS }) : tr("Salen en el orden en que las marques. El examen guarda una copia: si luego borras o cambias el banco, no le afecta.")}
        </span>
      </fieldset>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label={tr("Penalización")}>
          <select className="input" value={penalty} onChange={(e) => setPenalty(Number(e.target.value))}>
            {PENALTIES.map(([v, l]) => (
              <option key={v} value={v}>
                {l()}
              </option>
            ))}
          </select>
        </Field>
        <Field label={tr("Tiempo (minutos)")} hint={tr("Vacío = sin límite")}>
          <input type="number" className="input" min={1} max={600} value={minutes} onChange={(e) => setMinutes(e.target.value)} />
        </Field>
      </div>
      <label className="flex items-start gap-2 text-sm">
        <input type="checkbox" className="mt-1" checked={showResults} onChange={(e) => setShowResults(e.target.checked)} />
        <span>{tr("Al enviar, el alumno ve su nota, qué ha fallado, la respuesta correcta y la explicación")}</span>
      </label>
      <ErrorBox error={error} />
      <div className="flex gap-2">
        <button className="btn-primary" disabled={busy || !total || tooMany}>
          {tr("Crear examen")}
        </button>
        <button type="button" className="btn" onClick={onCancel}>
          {tr("Cancelar")}
        </button>
      </div>
    </form>
  );
}

function ShareBox({ quiz }: { quiz: Quiz }) {
  const [copied, setCopied] = useState(false);
  const url = quizUrl(quiz.code);
  return (
    <div className="flex flex-wrap items-center gap-2 rounded-lg bg-slate-50 px-3 py-2 text-sm">
      <span className="text-slate-600">{tr("Enlace para los alumnos:")}</span>
      <a href={url} target="_blank" rel="noreferrer" className="break-all font-mono text-brand-800 underline">
        {url.replace(/^https?:\/\//, "")}
      </a>
      <button
        className="btn btn-sm"
        onClick={async () => {
          await navigator.clipboard.writeText(url);
          setCopied(true);
          setTimeout(() => setCopied(false), 2000);
        }}
      >
        {copied ? tr("Copiado") : tr("Copiar enlace")}
      </button>
    </div>
  );
}

function QuizDetail({ quiz, onBack, onChanged }: { quiz: Quiz; onBack: () => void; onChanged: () => Promise<void> }) {
  const { db } = useSession();
  const [attempts, setAttempts] = useState<QuizAttempt[] | null>(null);
  const [error, setError] = useState("");
  const [open, setOpen] = useState<QuizAttempt | null>(null);
  const load = useCallback(async () => {
    try {
      setAttempts(await db.select<QuizAttempt>("ai_quiz_attempts", { quiz_id: quiz.id }, { order: "submitted_at", asc: false, limit: 1000 }));
      setError("");
    } catch (e) {
      setError((e as Error).message);
    }
  }, [db, quiz.id]);
  useEffect(() => void load(), [load]);
  const s = useMemo(() => quizStats(quiz, attempts ?? []), [quiz, attempts]);

  async function act(fn: () => Promise<unknown>) {
    try {
      await fn();
      await onChanged();
      await load();
    } catch (e) {
      setError((e as Error).message);
    }
  }
  function download() {
    const url = URL.createObjectURL(new Blob(["﻿" + attemptsCsv(quiz, attempts ?? [])], { type: "text/csv;charset=utf-8" }));
    const a = document.createElement("a");
    a.href = url;
    a.download = `korrige-${quiz.code}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  }
  const hardest = s.questions.map((q, i) => ({ ...q, i })).sort((a, b) => a.pct - b.pct).slice(0, 5);
  return (
    <div className="space-y-4" data-testid="quiz-detail">
      <div className="flex flex-wrap items-center gap-2">
        <button className="btn btn-sm" onClick={onBack}>
          ← {tr("Exámenes")}
        </button>
        <h2 className="mr-auto text-lg font-semibold">
          {quiz.title} <span className={`badge ml-1 align-middle ${quiz.open ? "bg-emerald-100 text-emerald-800" : "bg-slate-200 text-slate-700"}`}>{quiz.open ? tr("Abierto") : tr("Cerrado")}</span>
        </h2>
        <button className="btn btn-sm" onClick={() => void load()}>
          {tr("Actualizar")}
        </button>
        <button className="btn btn-sm" onClick={() => void act(() => db.update("ai_quizzes", { id: quiz.id }, { open: !quiz.open }))}>
          {quiz.open ? tr("Cerrar examen") : tr("Reabrir examen")}
        </button>
        <button className="btn btn-sm" disabled={!attempts?.length} onClick={download}>
          {tr("Descargar CSV")}
        </button>
      </div>
      <ShareBox quiz={quiz} />
      <p className="text-xs text-slate-500">
        {tr("{n} preguntas", { n: quiz.questions.length })} · {PENALTIES.find(([v]) => Math.abs(v - Number(quiz.penalty)) < 0.01)?.[1]() ?? ""} · {quiz.minutes ? tr("{n} minutos", { n: quiz.minutes }) : tr("Sin límite de tiempo")} · {quiz.show_results ? tr("El alumno ve la corrección") : tr("El alumno no ve la corrección")}
      </p>
      <ErrorBox error={error} onRetry={load} />
      {!attempts ? (
        <Spinner />
      ) : !attempts.length ? (
        <Empty title={tr("Todavía no ha contestado nadie")}>{tr("Envía el enlace a tus alumnos. Aquí verás la nota de cada uno y en qué preguntas y temas falla más el grupo.")}</Empty>
      ) : (
        <>
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            {(
              [
                [tr("Han contestado"), String(s.n)],
                [tr("Nota media"), fmtNum(s.avg, 2)],
                [tr("Por debajo de 5"), `${s.below} (${fmtNum((s.below / s.n) * 100, 0)} %)`],
                [tr("Tema más flojo"), s.topics[0] ? `${s.topics[0].topic} · ${fmtNum(s.topics[0].pct, 0)} %` : "—"],
              ] as [string, string][]
            ).map(([k, v]) => (
              <div key={k} className="card min-w-0 p-4">
                <p className="label-mono text-slate-500">{k}</p>
                <p className={`mt-1 break-words font-semibold text-ink ${v.length > 14 ? "text-base" : "text-2xl"}`}>{v}</p>
              </div>
            ))}
          </div>
          <div className="grid gap-4 lg:grid-cols-2">
            <section className="card p-5">
              <h3 className="font-semibold">{tr("Aciertos por tema")}</h3>
              <ul className="mt-3 space-y-2 text-sm">
                {s.topics.map((t) => (
                  <li key={t.topic}>
                    <div className="flex justify-between gap-3">
                      <span className="min-w-0 break-words">
                        {t.topic} <span className="text-xs text-slate-500">({t.questions})</span>
                      </span>
                      <b className="tabular-nums">{fmtNum(t.pct, 0)} %</b>
                    </div>
                    <div className="mt-1 h-2 rounded bg-slate-100">
                      <div className={`h-2 rounded ${bar(t.pct)}`} style={{ width: `${Math.max(2, t.pct)}%` }} />
                    </div>
                  </li>
                ))}
              </ul>
            </section>
            <section className="card p-5">
              <h3 className="font-semibold">{tr("Preguntas más falladas")}</h3>
              <ul className="mt-3 space-y-3 text-sm">
                {hardest.map((q) => (
                  <li key={q.i}>
                    <div className="flex justify-between gap-3">
                      <span className="min-w-0 break-words">
                        <b>{q.i + 1}.</b> {quiz.questions[q.i].enunciado}
                      </span>
                      <b className="shrink-0 tabular-nums">{fmtNum(q.pct, 0)} %</b>
                    </div>
                    {q.topWrong !== null && (
                      <p className="mt-0.5 text-xs text-slate-500">
                        {tr("Lo que más se marca por error:")} {LETTERS[q.topWrong].toLowerCase()}) {quiz.questions[q.i].opciones[q.topWrong]}
                      </p>
                    )}
                  </li>
                ))}
              </ul>
            </section>
          </div>
          <section className="card overflow-x-auto p-5">
            <h3 className="font-semibold">{tr("Alumnos")}</h3>
            <table className="mt-3 w-full">
              <thead className="border-b border-slate-200">
                <tr>
                  {[tr("Alumno"), tr("Grupo"), tr("Nota"), tr("Aciertos"), tr("Errores"), tr("En blanco"), tr("Enviado"), ""].map((h, i) => (
                    <th key={i} className="th">
                      {h}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {attempts.map((a) => (
                  <tr key={a.id}>
                    <td className="td">
                      <button className="text-left font-medium text-brand-800 hover:underline" onClick={() => setOpen(a)}>
                        {a.student_label}
                      </button>
                    </td>
                    <td className="td text-slate-600">{a.group_label || "—"}</td>
                    <td className={`td font-semibold tabular-nums ${Number(a.score) < 5 ? "text-red-700" : "text-emerald-700"}`}>{fmtNum(Number(a.score), 2)}</td>
                    <td className="td tabular-nums">{a.n_correct}</td>
                    <td className="td tabular-nums">{a.n_wrong}</td>
                    <td className="td tabular-nums">{a.n_blank}</td>
                    <td className="td text-slate-600">{fmtDateTime(a.submitted_at)}</td>
                    <td className="td text-right">
                      <button className="text-xs text-red-700 hover:underline" onClick={() => confirm(tr("¿Eliminar el intento de {name}?", { name: a.student_label })) && void act(() => db.remove("ai_quiz_attempts", { id: a.id }))}>
                        {tr("Eliminar")}
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </section>
        </>
      )}
      {open && (
        <Modal title={`${open.student_label} · ${fmtNum(Number(open.score), 2)}`} onClose={() => setOpen(null)} wide>
          <ol className="max-h-[70vh] space-y-3 overflow-auto text-sm">
            {quiz.questions.map((q, i) => {
              const v = open.answers[i];
              const ok = v === q.correcta;
              return (
                <li key={i} className="border-b border-slate-100 pb-2">
                  <p className="font-medium">
                    {i + 1}. {q.enunciado}
                  </p>
                  <p className={v === null || v === undefined ? "text-amber-800" : ok ? "text-emerald-800" : "text-red-800"}>
                    {v === null || v === undefined ? tr("En blanco") : `${ok ? "✓" : "✗"} ${LETTERS[v].toLowerCase()}) ${q.opciones[v]}`}
                  </p>
                  {!ok && (
                    <p className="text-slate-600">
                      {tr("Correcta")}: {LETTERS[q.correcta].toLowerCase()}) {q.opciones[q.correcta]}
                    </p>
                  )}
                </li>
              );
            })}
          </ol>
        </Modal>
      )}
    </div>
  );
}

/**
 * @param items   preguntas del banco visibles en la carpeta abierta
 * @param inScope decide si un examen pertenece a la carpeta abierta (o a lo que cuelga de ella)
 */
export default function Quizzes({ items, folderId, inScope, goGenerate }: { items: AiItem[]; folderId: string | null; inScope: (folderId: string | null) => boolean; goGenerate: () => void }) {
  const { db, org } = useSession();
  const [quizzes, setQuizzes] = useState<Quiz[] | null>(null);
  const [counts, setCounts] = useState<Record<string, { n: number; sum: number }>>({});
  const [error, setError] = useState("");
  const [creating, setCreating] = useState(false);
  const [openId, setOpenId] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const [qs, as] = await Promise.all([db.select<Quiz>("ai_quizzes", { org_id: org.id }, { order: "created_at", asc: false }), db.select<{ quiz_id: string; score: number }>("ai_quiz_attempts", { org_id: org.id }, { columns: "quiz_id, score", limit: 20000 })]);
      const c: Record<string, { n: number; sum: number }> = {};
      for (const a of as) {
        c[a.quiz_id] ??= { n: 0, sum: 0 };
        c[a.quiz_id].n++;
        c[a.quiz_id].sum += Number(a.score);
      }
      setQuizzes(qs);
      setCounts(c);
      setError("");
    } catch (e) {
      setError((e as Error).message);
    }
  }, [db, org.id]);
  useEffect(() => void load(), [load]);

  const shown = (quizzes ?? []).filter((q) => inScope(q.folder_id));
  const current = quizzes?.find((q) => q.id === openId);
  if (!quizzes) return error ? <ErrorBox error={error} onRetry={load} /> : <Spinner />;
  if (current) return <QuizDetail quiz={current} onBack={() => setOpenId(null)} onChanged={load} />;
  if (creating)
    return (
      <NewQuiz
        items={items}
        folderId={folderId}
        onCancel={() => setCreating(false)}
        onCreated={async (q) => {
          setCreating(false);
          await load();
          setOpenId(q.id);
        }}
      />
    );
  async function remove(q: Quiz) {
    if (!confirm(tr("¿Eliminar «{title}» con todos sus resultados? El enlace dejará de funcionar.", { title: q.title }))) return;
    try {
      await db.remove("ai_quizzes", { id: q.id });
      await load();
    } catch (e) {
      setError((e as Error).message);
    }
  }
  return (
    <div className="space-y-4" data-testid="ai-quizzes">
      <ErrorBox error={error} />
      <Notice>{tr("Monta un examen con preguntas del banco y envía el enlace a tus alumnos. Lo contestan desde el móvil o el ordenador, sin crear cuenta, y se corrige solo.")}</Notice>
      <div className="flex items-center justify-between gap-3">
        <h2 className="text-base font-semibold">{tr("Exámenes en línea ({n})", { n: shown.length })}</h2>
        <button className="btn-primary" onClick={() => (items.some(isQuizItem) ? setCreating(true) : goGenerate())}>
          {items.some(isQuizItem) ? tr("Nuevo examen") : tr("Generar preguntas primero")}
        </button>
      </div>
      {!shown.length ? (
        <p className="text-sm text-slate-500">{tr("Todavía no hay exámenes en línea aquí.")}</p>
      ) : (
        <ul className="space-y-3">
          {shown.map((q) => (
            <li key={q.id} className="card p-4">
              <div className="flex flex-wrap items-center gap-2">
                <button className="mr-auto text-left font-semibold text-brand-800 hover:underline" onClick={() => setOpenId(q.id)}>
                  {q.title}
                </button>
                <span className={`badge ${q.open ? "bg-emerald-100 text-emerald-800" : "bg-slate-200 text-slate-700"}`}>{q.open ? tr("Abierto") : tr("Cerrado")}</span>
                <button className="btn btn-sm" onClick={() => setOpenId(q.id)}>
                  {tr("Ver resultados")}
                </button>
                <button className="btn-ghost btn-sm text-red-700" onClick={() => void remove(q)}>
                  {tr("Eliminar")}
                </button>
              </div>
              <p className="mt-1 text-xs text-slate-500">
                {tr("{n} preguntas", { n: q.questions.length })} · {tr("{n} respuestas", { n: counts[q.id]?.n ?? 0 })}
                {counts[q.id]?.n ? ` · ${tr("media {x}", { x: fmtNum(counts[q.id].sum / counts[q.id].n, 2) })}` : ""}
              </p>
              <div className="mt-2">
                <ShareBox quiz={q} />
              </div>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
