/** Ficha del alumno, portal del alumno de un curso y simulacro en un clic. */
import { FormEvent, useCallback, useEffect, useMemo, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { Empty, ErrorBox, Field, Notice, Spinner, fmtDateTime, fmtNum } from "../../components/ui";
import { tr } from "../../i18n/app";
import { AiFolder, AiItem, foldersInOrder } from "../../lib/ai";
import { pickRandom } from "../../lib/official";
import { PracticeSession, Quiz, QuizAttempt, Student, practiceUrl, quizQuestions, studentStats } from "../../lib/quiz";
import { useSession } from "../AuthContext";

const tone = (score: number) => (score < 5 ? "bg-red-600" : score < 6.5 ? "bg-amber-600" : "bg-emerald-600");
const bar = (pct: number) => (pct < 50 ? "bg-red-600" : pct < 70 ? "bg-amber-600" : "bg-emerald-600");
/** Tema de una pregunta del banco: el nombre de su carpeta, salvo que esté suelta en el curso. */
export const topicOfItem = (folders: AiFolder[], rootId: string | null) => (it: AiItem) => (it.folder_id && it.folder_id !== rootId ? (folders.find((f) => f.id === it.folder_id)?.name ?? "") : "");

/** Todo lo que ha hecho un alumno: exámenes, práctica libre, evolución y temas flojos. */
export function StudentProfile({ student, quizzes, onBack }: { student: Student; quizzes: Quiz[]; onBack: () => void }) {
  const { db } = useSession();
  const [data, setData] = useState<{ attempts: QuizAttempt[]; sessions: PracticeSession[] } | null>(null);
  const [error, setError] = useState("");
  const load = useCallback(async () => {
    try {
      const [attempts, sessions] = await Promise.all([
        db.select<QuizAttempt>("ai_quiz_attempts", { student_id: student.id }, { order: "submitted_at", asc: false, limit: 500 }),
        db.select<PracticeSession>("ai_practice_sessions", { student_id: student.id }, { order: "created_at", asc: false, limit: 500 }),
      ]);
      setData({ attempts, sessions });
      setError("");
    } catch (e) {
      setError((e as Error).message);
    }
  }, [db, student.id]);
  useEffect(() => void load(), [load]);
  const s = useMemo(() => (data ? studentStats(quizzes, data.attempts, data.sessions) : null), [quizzes, data]);
  const kpi = (label: string, value: string) => (
    <div className="card min-w-0 p-4">
      <p className="label-mono text-slate-500">{label}</p>
      <p className="mt-1 text-2xl font-semibold text-ink">{value}</p>
    </div>
  );
  return (
    <div className="space-y-4" data-testid="student-profile">
      <div className="flex flex-wrap items-center gap-2">
        <button className="btn btn-sm" onClick={onBack}>
          ← {tr("Alumnos")}
        </button>
        <h2 className="mr-auto text-lg font-semibold">
          {student.name} {student.group_label && <span className="badge ml-1 bg-slate-100 align-middle text-slate-700">{student.group_label}</span>}
        </h2>
        <span className="text-sm text-slate-500">
          {tr("Código personal")}: <span className="font-mono tracking-widest text-ink">{student.pin}</span>
        </span>
      </div>
      <ErrorBox error={error} onRetry={load} />
      {!s || !data ? (
        !error && <Spinner />
      ) : !s.timeline.length ? (
        <Empty title={tr("Todavía no ha hecho nada")}>{tr("Cuando haga un examen en línea o un test de práctica, aquí verás sus notas, su evolución y los temas que más le cuestan.")}</Empty>
      ) : (
        <>
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            {kpi(tr("Exámenes hechos"), String(s.exams))}
            {kpi(tr("Media en exámenes"), s.avgExams === null ? "—" : fmtNum(s.avgExams, 2))}
            {kpi(tr("Test de práctica"), String(s.practice))}
            {kpi(tr("Media en práctica"), s.avgPractice === null ? "—" : fmtNum(s.avgPractice, 2))}
          </div>
          <section className="card p-5">
            <h3 className="font-semibold">{tr("Evolución")}</h3>
            <p className="mt-1 text-xs text-slate-500">{tr("Cada barra es un examen o un test de práctica, del más antiguo al más reciente. Las de borde oscuro son exámenes.")}</p>
            <div className="mt-3 flex h-28 items-end gap-1" role="img" aria-label={tr("Notas a lo largo del tiempo")}>
              {s.timeline.slice(-40).map((x, i) => (
                <div key={i} className={`w-full max-w-[1.5rem] rounded-t ${tone(x.score)} ${x.kind === "examen" ? "ring-2 ring-inset ring-slate-900/40" : "opacity-80"}`} style={{ height: `${Math.max(4, x.score * 10)}%` }} title={`${fmtDateTime(x.at)} · ${x.kind === "examen" ? x.title : tr("Práctica")} · ${fmtNum(x.score, 2)}`} />
              ))}
            </div>
          </section>
          <div className="grid gap-4 lg:grid-cols-2">
            <section className="card p-5">
              <h3 className="font-semibold">{tr("Temas, de peor a mejor")}</h3>
              {!s.topics.length ? (
                <p className="mt-2 text-sm text-slate-500">{tr("Aún no hay bastantes respuestas por tema (hacen falta al menos 3 en un tema).")}</p>
              ) : (
                <ul className="mt-3 space-y-2 text-sm">
                  {s.topics.slice(0, 12).map((t) => (
                    <li key={t.topic}>
                      <div className="flex justify-between gap-3">
                        <span className="min-w-0 break-words">
                          {t.topic} <span className="text-xs text-slate-500">({t.ok}/{t.n})</span>
                        </span>
                        <b className="tabular-nums">{fmtNum(t.pct, 0)} %</b>
                      </div>
                      <div className="mt-1 h-2 rounded bg-slate-100">
                        <div className={`h-2 rounded ${bar(t.pct)}`} style={{ width: `${Math.max(2, t.pct)}%` }} />
                      </div>
                    </li>
                  ))}
                </ul>
              )}
              {s.avgCases !== null && (
                <p className="mt-4 text-sm text-slate-700">
                  {tr("Media en casos de desarrollo")}: <b>{fmtNum(s.avgCases, 2)}</b>
                </p>
              )}
            </section>
            <section className="card overflow-x-auto p-5">
              <h3 className="font-semibold">{tr("Últimas notas")}</h3>
              <table className="mt-3 w-full">
                <tbody className="divide-y divide-slate-100">
                  {[...s.timeline].reverse().slice(0, 15).map((x, i) => (
                    <tr key={i}>
                      <td className="td text-slate-600">{fmtDateTime(x.at)}</td>
                      <td className="td">{x.kind === "examen" ? x.title : tr("Práctica ({n} preguntas)", { n: x.questions })}</td>
                      <td className={`td text-right font-semibold tabular-nums ${x.score < 5 ? "text-red-700" : "text-emerald-700"}`}>{fmtNum(x.score, 2)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </section>
          </div>
        </>
      )}
    </div>
  );
}

/** Abre o cierra el portal del alumno de un curso y da los enlaces. */
export function PortalBox({ course, students, folders, items, onChanged }: { course: AiFolder; students: Student[]; folders: AiFolder[]; items: AiItem[]; onChanged: () => Promise<void> }) {
  const { db } = useSession();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [copied, setCopied] = useState("");
  const url = course.practice_code ? practiceUrl(course.practice_code) : "";
  async function toggle() {
    setBusy(true);
    setError("");
    try {
      await db.update("ai_folders", { id: course.id }, { practice: !course.practice });
      await onChanged();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  // temas del curso con preguntas tipo test: el profesor decide cuáles se pueden practicar
  const topics = useMemo(() => {
    const count = new Map<string, number>();
    for (const i of items) if (i.kind === "test" && i.folder_id) count.set(i.folder_id, (count.get(i.folder_id) ?? 0) + 1);
    return foldersInOrder(folders, course.id).filter((x) => count.has(x.folder.id)).map((x) => ({ ...x.folder, group: x.group, n: count.get(x.folder.id) as number }));
  }, [folders, items, course.id]);
  const groups = useMemo(() => [...new Set(topics.map((x) => x.group))], [topics]);
  const active = topics.filter((x) => !x.practice_off).length;
  const set = async (id: string, patch: Record<string, unknown>) => {
    setError("");
    try {
      await db.update("ai_folders", { id }, patch);
      await onChanged();
    } catch (e) {
      setError((e as Error).message);
    }
  };
  /** Abre el portal con el alumno de vista previa (no sale en listas ni cuenta en resultados). */
  const preview = async () => {
    setError("");
    // la pestaña se abre ya, dentro del clic, para que el navegador no la bloquee
    const tab = window.open("", "_blank");
    try {
      const r = await db.rpc<{ status: string; code?: string; pin?: string }>("practice_preview", { p_course: course.id });
      if (r.status !== "ok" || !r.code || !r.pin) throw new Error(tr("No se ha podido abrir la vista previa. Comprueba que el portal está abierto."));
      const url = `${practiceUrl(r.code, r.pin)}?vista=1`;
      if (tab) tab.location.href = url;
      else location.href = url;
    } catch (e) {
      tab?.close();
      setError((e as Error).message);
    }
  };
  const copy = async (what: string, text: string) => {
    await navigator.clipboard.writeText(text);
    setCopied(what);
    setTimeout(() => setCopied(""), 2000);
  };
  return (
    <section className="card p-5" data-testid="portal-box">
      <div className="flex flex-wrap items-center gap-3">
        <h3 className="mr-auto font-semibold">
          {tr("Portal del alumno")} <span className={`badge ml-1 align-middle ${course.practice ? "bg-emerald-100 text-emerald-800" : "bg-slate-200 text-slate-700"}`}>{course.practice ? tr("Abierto") : tr("Cerrado")}</span>
        </h3>
        <button className={course.practice ? "btn btn-sm" : "btn-primary btn-sm"} disabled={busy} onClick={() => void toggle()}>
          {course.practice ? tr("Cerrar el portal") : tr("Abrir el portal")}
        </button>
      </div>
      <p className="mt-1 text-sm text-slate-600">{tr("Con el portal abierto, cada alumno del curso entra con su código personal: ve los exámenes que tiene pendientes y puede practicar con test al azar de los temas que elija, con las preguntas del banco del curso.")}</p>
      <ErrorBox error={error} />
      <label className="mt-3 flex flex-wrap items-center gap-2 text-sm">
        <span className="font-medium">{tr("Idioma del curso")}</span>
        <select className="input w-auto py-1.5" value={course.lang ?? ""} onChange={(e) => void set(course.id, { lang: e.target.value || null })} data-testid="course-lang">
          <option value="">{tr("Automático (el del navegador del alumno)")}</option>
          <option value="ca">Català</option>
          <option value="es">Castellano</option>
          <option value="en">English</option>
        </select>
        <span className="text-xs text-slate-500">{tr("Es el idioma de las páginas del alumno (él puede cambiarlo) y el de las preguntas que genere la IA en este curso.")}</span>
      </label>
      {course.practice && topics.length > 0 && (
        <details className="mt-4" data-testid="portal-topics" open={active < topics.length}>
          <summary className="cursor-pointer text-sm font-medium">
            {tr("Temas que pueden practicar")} <span className="font-normal text-slate-500">· {active === topics.length ? tr("todos") : tr("{a} de {n}", { a: active, n: topics.length })}</span>
          </summary>
          <p className="mt-1 text-xs text-slate-500">{tr("Desmarca un tema para que sus preguntas no salgan en la práctica libre (por ejemplo, si aún no lo habéis dado).")}</p>
          {groups.map((g) => (
            <div key={g} className="mt-2">
              {g && <p className="text-xs font-semibold uppercase tracking-wide text-slate-500">{g}</p>}
              <ul className="mt-1 grid gap-1 text-sm sm:grid-cols-2">
                {topics.filter((f) => f.group === g).map((f) => (
                  <li key={f.id}>
                    <label className="flex items-start gap-2">
                      <input type="checkbox" className="mt-1" checked={!f.practice_off} onChange={(e) => void set(f.id, { practice_off: !e.target.checked })} />
                      <span>
                        {f.name} <span className="text-xs text-slate-500">({f.n})</span>
                      </span>
                    </label>
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </details>
      )}
      {course.practice && url && (
        <div className="mt-3 flex flex-wrap items-center gap-2 rounded-lg bg-slate-50 px-3 py-2 text-sm">
          <a href={url} target="_blank" rel="noreferrer" className="break-all font-mono text-brand-800 underline">
            {url.replace(/^https?:\/\//, "")}
          </a>
          <button className="btn btn-sm" onClick={() => void copy("link", url)}>
            {copied === "link" ? tr("Copiado") : tr("Copiar enlace")}
          </button>
          <button className="btn btn-sm" onClick={() => void preview()} data-testid="portal-preview" title={tr("Abre el portal tal como lo ve un alumno. Lo que hagas ahí no cuenta en los resultados.")}>
            {tr("Ver como alumno")}
          </button>
          <button className="btn btn-sm" disabled={!students.length} onClick={() => void copy("all", students.map((s) => `${s.name}\t${practiceUrl(course.practice_code as string, s.pin)}`).join("\n"))}>
            {copied === "all" ? tr("Copiado") : tr("Copiar enlaces personales")}
          </button>
        </div>
      )}
    </section>
  );
}

/** Simulacro en un clic: un examen con preguntas al azar del banco, con el formato del examen oficial. */
export function MockForm({ items, folders, folderId, course, students, onCreated, onCancel }: { items: AiItem[]; folders: AiFolder[]; folderId: string | null; course: AiFolder | null; students: Student[]; onCreated: (q: Quiz) => void | Promise<void>; onCancel: () => void }) {
  const { db, org } = useSession();
  const fmt = course?.exam_format ?? {};
  const tests = useMemo(() => items.filter((i) => i.kind === "test"), [items]);
  const official = tests.filter((i) => (i.payload as { origen_id?: string }).origen_id);
  const [n, setN] = useState(String(fmt.questions ?? 30));
  const [minutes, setMinutes] = useState(fmt.minutes ? String(fmt.minutes) : "");
  const [penalty, setPenalty] = useState(fmt.penalty ?? 0);
  const [onlyOfficial, setOnlyOfficial] = useState(false);
  const [title, setTitle] = useState(() => tr("Simulacro · {fecha}", { fecha: new Date().toLocaleDateString() }));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const pool = onlyOfficial ? official : tests;
  const want = Math.min(100, Math.max(1, Math.trunc(Number(n)) || 1));
  async function submit(e: FormEvent) {
    e.preventDefault();
    if (!pool.length) return;
    setBusy(true);
    setError("");
    try {
      const mins = minutes ? Math.min(600, Math.max(1, Math.trunc(Number(minutes)))) : null;
      const chosen = pickRandom(pool, want);
      const [q] = await db.insert<Quiz>("ai_quizzes", {
        org_id: org.id,
        folder_id: folderId,
        title: title.trim() || tr("Simulacro"),
        penalty,
        minutes: mins,
        show_results: true,
        // con alumnos en el curso, el simulacro es solo para ellos y con un intento
        access: students.length ? "roster" : "open",
        max_attempts: students.length ? 1 : null,
        questions: quizQuestions(chosen, topicOfItem(folders, course?.id ?? null)),
      });
      // el curso recuerda el formato para el próximo simulacro
      if (course) await db.update("ai_folders", { id: course.id }, { exam_format: { questions: want, minutes: mins ?? undefined, penalty } }).catch(() => undefined);
      await onCreated(q);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }
  if (!tests.length)
    return (
      <Empty title={tr("No hay preguntas tipo test en el banco")} action={<FillBank folderId={folderId} onCancel={onCancel} />}>
        {tr("Añade un examen oficial o genera preguntas, y podrás montar un simulacro con un clic.")}
      </Empty>
    );
  return (
    <form onSubmit={submit} className="card max-w-2xl space-y-4 p-5" data-testid="mock-form">
      <h2 className="text-base font-semibold">{tr("Simulacro en un clic")}</h2>
      <p className="text-sm text-slate-600">{tr("Se eligen al azar preguntas tipo test del banco de este nivel y se crea el examen, listo para enviar. El curso recuerda el formato para la próxima vez.")}</p>
      <Field label={tr("Título")}>
        <input className="input" value={title} onChange={(e) => setTitle(e.target.value)} maxLength={160} required />
      </Field>
      <div className="grid gap-3 sm:grid-cols-3">
        <Field label={tr("Preguntas")} hint={tr("{n} disponibles", { n: pool.length })}>
          <input type="number" className="input" min={1} max={100} value={n} onChange={(e) => setN(e.target.value)} required />
        </Field>
        <Field label={tr("Tiempo (minutos)")} hint={tr("Vacío = sin límite")}>
          <input type="number" className="input" min={1} max={600} value={minutes} onChange={(e) => setMinutes(e.target.value)} />
        </Field>
        <Field label={tr("Penalización")}>
          <select className="input" value={penalty} onChange={(e) => setPenalty(Number(e.target.value))}>
            <option value={0}>{tr("Los errores no restan")}</option>
            <option value={0.25}>{tr("Cada error resta 1/4 de acierto")}</option>
            <option value={0.3333}>{tr("Cada error resta 1/3 de acierto")}</option>
            <option value={0.5}>{tr("Cada error resta 1/2 de acierto")}</option>
          </select>
        </Field>
      </div>
      {official.length > 0 && official.length < tests.length && (
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" checked={onlyOfficial} onChange={(e) => setOnlyOfficial(e.target.checked)} />
          {tr("Solo preguntas de exámenes oficiales ({n})", { n: official.length })}
        </label>
      )}
      {pool.length < want && <Notice tone="warn">{tr("En el banco solo hay {n} preguntas: el simulacro saldrá con esas.", { n: pool.length })}</Notice>}
      <p className="text-xs text-slate-500">{students.length ? tr("Será solo para los {n} alumnos del curso, con un intento cada uno. Lo verán en su portal.", { n: students.length }) : tr("Lo podrá hacer cualquiera con el enlace. Añade alumnos al curso para controlar quién entra.")}</p>
      <ErrorBox error={error} />
      <div className="flex gap-2">
        <button className="btn-primary" disabled={busy || !pool.length}>
          {busy ? tr("Creando…") : tr("Crear simulacro")}
        </button>
        <button type="button" className="btn" onClick={onCancel}>
          {tr("Cancelar")}
        </button>
      </div>
    </form>
  );
}

/** Salidas de una pantalla que necesita preguntas y no las hay: añadir oficiales o generar. */
export function FillBank({ folderId, onCancel }: { folderId: string | null; onCancel: () => void }) {
  const [, setParams] = useSearchParams();
  const to = (tab: string, ver?: string) => setParams({ tab, ...(folderId ? { carpeta: folderId } : {}), ...(ver ? { ver } : {}) }, { replace: true });
  return (
    <>
      <button className="btn-primary" onClick={() => to("panel", "oficiales")}>
        {tr("Añadir exámenes oficiales")}
      </button>
      <button className="btn" onClick={() => to("generar")}>
        {tr("Generar con IA")}
      </button>
      <button className="btn" onClick={onCancel}>
        {tr("Volver")}
      </button>
    </>
  );
}
