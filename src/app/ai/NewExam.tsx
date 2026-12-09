/**
 * Nuevo examen, en tres preguntas: qué preguntas lleva, quién lo hace y (plegadas) las opciones.
 * Sustituye al formulario antiguo de filtros y al «simulacro en un clic»: el simulacro es,
 * sencillamente, la primera manera de elegir las preguntas.
 */
import { FormEvent, useMemo, useState } from "react";
import { Empty, ErrorBox, Field, Notice } from "../../components/ui";
import { tr } from "../../i18n/app";
import { AiFolder, AiItem, CaseItem, CheckedQuestion, SupuestoItem, folderSubtree, foldersInOrder } from "../../lib/ai";
import { pickRandom } from "../../lib/official";
import { MAX_QUIZ_CASES, MAX_QUIZ_QUESTIONS, Quiz, Student, isQuizItem, itemQuestionCount, quizQuestions } from "../../lib/quiz";
import { useSession } from "../AuthContext";
import { FillBank, topicOfItem } from "./StudentTools";

export const PENALTIES: [number, () => string][] = [
  [0, () => tr("Los errores no restan")],
  [0.25, () => tr("Cada error resta 1/4 de acierto")],
  [0.3333, () => tr("Cada error resta 1/3 de acierto")],
  [0.5, () => tr("Cada error resta 1/2 de acierto")],
];

type Mode = "curso" | "temas" | "mano";

function Choice({ checked, onChange, title, text, testid, children }: { checked: boolean; onChange: () => void; title: string; text: string; testid: string; children?: React.ReactNode }) {
  return (
    <div className={`rounded-xl border p-4 ${checked ? "border-brand-600 bg-brand-50" : "border-slate-200 bg-white"}`}>
      <label className="flex cursor-pointer items-start gap-3">
        <input type="radio" className="mt-1" checked={checked} onChange={onChange} data-testid={testid} />
        <span>
          <span className="block font-medium text-ink">{title}</span>
          <span className="block text-sm text-slate-600">{text}</span>
        </span>
      </label>
      {checked && children && <div className="mt-3 pl-7">{children}</div>}
    </div>
  );
}

export default function NewExam({ items, folders, course, students, initialMode, onCreated, onCancel }: { items: AiItem[]; folders: AiFolder[]; course: AiFolder | null; students: Student[]; initialMode?: Mode; onCreated: (q: Quiz) => void | Promise<void>; onCancel: () => void }) {
  const { db, org } = useSession();
  const courseId = course?.id ?? null;
  const fmt = course?.exam_format ?? null;
  const usable = useMemo(() => items.filter(isQuizItem), [items]);
  const tests = useMemo(() => usable.filter((i) => i.kind === "test"), [usable]);
  const today = new Date().toLocaleDateString();

  // 1) qué preguntas
  const [mode, setMode] = useState<Mode>(initialMode ?? "curso");
  const [count, setCount] = useState(String(Math.min(fmt?.questions ?? 20, MAX_QUIZ_QUESTIONS)));
  const [topicIds, setTopicIds] = useState<string[]>([]);
  const [picked, setPicked] = useState<string[]>([]);
  const [listFolder, setListFolder] = useState("");
  // temas del curso que tienen preguntas tipo test, en el orden del programa
  const topics = useMemo(() => {
    const n = new Map<string, number>();
    for (const i of tests) if (i.folder_id && i.folder_id !== courseId) n.set(i.folder_id, (n.get(i.folder_id) ?? 0) + 1);
    return foldersInOrder(folders, courseId)
      .filter((x) => n.has(x.folder.id))
      .map((x) => ({ id: x.folder.id, name: x.folder.name, group: x.group, n: n.get(x.folder.id) as number }));
  }, [tests, folders, courseId]);
  const groupsOfTopics = useMemo(() => [...new Set(topics.map((t) => t.group))], [topics]);
  const pool = mode === "temas" ? tests.filter((i) => !!i.folder_id && topicIds.includes(i.folder_id)) : tests;
  const want = Math.max(1, Math.min(MAX_QUIZ_QUESTIONS, Math.trunc(Number(count)) || 0));
  const inList = useMemo(() => (listFolder ? folderSubtree(folders, listFolder) : null), [folders, listFolder]);
  const listed = usable.filter((i) => !inList || (!!i.folder_id && inList.has(i.folder_id)));
  const manual = picked.map((id) => usable.find((i) => i.id === id)).filter((i): i is AiItem => !!i);
  const manualTotal = manual.reduce((n, i) => n + itemQuestionCount(i), 0);
  const nCases = mode === "mano" ? manual.filter((i) => i.kind === "caso").length : 0;
  const total = mode === "mano" ? manualTotal : Math.min(want, pool.length);
  const nTest = total - nCases;
  const tooMany = mode === "mano" && (manualTotal > MAX_QUIZ_QUESTIONS || nCases > MAX_QUIZ_CASES);
  const label = (it: AiItem) => (it.kind === "caso" ? `${tr("Caso de desarrollo")}: ${(it.payload as CaseItem).titulo}` : it.kind === "supuesto" ? `${tr("Supuesto")}: ${(it.payload as SupuestoItem).titulo} (${tr("{n} preguntas", { n: itemQuestionCount(it) })})` : (it.payload as CheckedQuestion).enunciado);

  // 2) quién
  const [access, setAccess] = useState<"open" | "roster">(students.length ? "roster" : "open");

  // 3) opciones
  const [title, setTitle] = useState("");
  // si el curso tiene el formato del examen oficial, el examen nace con él
  const [minutes, setMinutes] = useState(fmt?.minutes ? String(fmt.minutes) : "");
  const [penalty, setPenalty] = useState(fmt?.penalty ?? 0);
  const [maxAttempts, setMaxAttempts] = useState("1");
  const [groupFilter, setGroupFilter] = useState("");
  const [showResults, setShowResults] = useState(true);
  const [caseWeight, setCaseWeight] = useState(50);
  const [reviewCases, setReviewCases] = useState(true);
  const [askContact, setAskContact] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const groups = useMemo(() => [...new Set(students.map((x) => x.group_label).filter(Boolean))].sort(), [students]);
  const official = !!fmt?.questions && want === fmt.questions && Number(minutes || 0) === (fmt.minutes ?? 0) && Math.abs(penalty - (fmt.penalty ?? 0)) < 0.01;
  const useOfficial = () => {
    if (!fmt) return;
    setMode("curso");
    setCount(String(Math.min(fmt.questions ?? 20, MAX_QUIZ_QUESTIONS)));
    setMinutes(fmt.minutes ? String(fmt.minutes) : "");
    setPenalty(fmt.penalty ?? 0);
  };
  const defaultTitle = mode === "curso" ? tr("Simulacro · {fecha}", { fecha: today }) : tr("Examen · {fecha}", { fecha: today });

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (!total || tooMany) return;
    setBusy(true);
    setError("");
    try {
      const chosen = mode === "mano" ? manual : pickRandom(pool, want);
      const [q] = await db.insert<Quiz>("ai_quizzes", {
        org_id: org.id,
        folder_id: courseId,
        title: (title.trim() || defaultTitle).slice(0, 160),
        penalty,
        minutes: minutes ? Math.min(600, Math.max(1, Math.trunc(Number(minutes)))) : null,
        show_results: showResults,
        access,
        ask_contact: access === "open" && askContact,
        group_filter: access === "roster" ? groupFilter : "",
        max_attempts: access === "roster" && maxAttempts ? Math.min(20, Math.max(1, Math.trunc(Number(maxAttempts)))) : null,
        case_weight: caseWeight / 100,
        review_cases: nCases > 0 && reviewCases,
        questions: quizQuestions(chosen, topicOfItem(folders, courseId)),
      });
      await onCreated(q);
    } catch (err) {
      setError((err as Error).message);
      setBusy(false);
    }
  }

  if (!usable.length)
    return (
      <Empty title={tr("Primero hacen falta preguntas")} action={<FillBank folderId={courseId} onCancel={onCancel} />}>
        {tr("Un examen se monta con las preguntas del curso. Añade algunas en «Preguntas» y vuelve aquí.")}
      </Empty>
    );

  const summary = [
    tr("{n} preguntas", { n: total }),
    minutes ? tr("{n} minutos", { n: minutes }) : tr("Sin límite de tiempo"),
    PENALTIES.find(([v]) => Math.abs(v - penalty) < 0.01)?.[1]() ?? "",
    access === "roster" ? (maxAttempts === "1" ? tr("1 intento por alumno") : maxAttempts ? tr("{n} intentos por alumno", { n: maxAttempts }) : tr("Intentos sin límite")) : "",
  ].filter(Boolean);

  return (
    <form onSubmit={submit} className="mx-auto max-w-3xl space-y-6" data-testid="quiz-new">
      <h2 className="text-xl font-semibold">{tr("Nuevo examen")}</h2>

      <section className="space-y-3">
        <h3 className="text-base font-semibold">
          <span className="mr-2 inline-flex h-6 w-6 items-center justify-center rounded-full bg-brand-700 text-xs text-white">1</span>
          {tr("¿Qué preguntas lleva?")}
        </h3>
        <Choice checked={mode === "curso"} onChange={() => setMode("curso")} testid="exam-mode-curso" title={tr("Al azar, de todo el curso")} text={tr("Un simulacro: preguntas tipo test de todos los temas, elegidas al azar.")}>
          <div className="flex flex-wrap items-end gap-3">
            <label className="block text-sm">
              {tr("¿Cuántas?")}
              <input type="number" className="input mt-1 w-24" min={1} max={MAX_QUIZ_QUESTIONS} value={count} onChange={(e) => setCount(e.target.value)} aria-label={tr("Preguntas")} />
            </label>
            <span className="pb-2 text-xs text-slate-500">{tr("Hay {n} en el curso.", { n: tests.length })}</span>
          </div>
        </Choice>
        {topics.length > 0 && (
          <Choice checked={mode === "temas"} onChange={() => setMode("temas")} testid="exam-mode-temas" title={tr("Al azar, de los temas que elija")} text={tr("Para un test de lo que habéis dado esta semana.")}>
            {groupsOfTopics.map((g) => (
              <div key={g} className="mb-2">
                {g && <p className="text-xs font-semibold uppercase tracking-wide text-slate-500">{g}</p>}
                <ul className="mt-1 grid gap-1 text-sm sm:grid-cols-2">
                  {topics
                    .filter((t) => t.group === g)
                    .map((t) => (
                      <li key={t.id}>
                        <label className="flex items-start gap-2">
                          <input type="checkbox" className="mt-1" checked={topicIds.includes(t.id)} onChange={(e) => setTopicIds((p) => (e.target.checked ? [...p, t.id] : p.filter((x) => x !== t.id)))} />
                          <span>
                            {t.name} <span className="text-xs text-slate-500">({t.n})</span>
                          </span>
                        </label>
                      </li>
                    ))}
                </ul>
              </div>
            ))}
            <div className="mt-2 flex flex-wrap items-end gap-3">
              <label className="block text-sm">
                {tr("¿Cuántas?")}
                <input type="number" className="input mt-1 w-24" min={1} max={MAX_QUIZ_QUESTIONS} value={count} onChange={(e) => setCount(e.target.value)} />
              </label>
              <span className="pb-2 text-xs text-slate-500">{topicIds.length ? tr("Hay {n} en esos temas.", { n: pool.length }) : tr("Marca al menos un tema.")}</span>
            </div>
          </Choice>
        )}
        <Choice checked={mode === "mano"} onChange={() => setMode("mano")} testid="exam-mode-mano" title={tr("Las elijo yo, una a una")} text={tr("También para incluir supuestos prácticos o casos de desarrollo.")}>
          {topics.length > 0 && (
            <label className="mb-2 block text-sm">
              {tr("Ver las de")}{" "}
              <select className="input ml-1 inline-block w-auto py-1.5" value={listFolder} onChange={(e) => setListFolder(e.target.value)}>
                <option value="">{tr("todo el curso")}</option>
                {topics.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.name}
                  </option>
                ))}
              </select>
            </label>
          )}
          <ul className="max-h-80 space-y-1 overflow-auto rounded-lg border border-slate-200 bg-white p-2 text-sm">
            {listed.map((it) => (
              <li key={it.id}>
                <label className="flex items-start gap-2 rounded px-1 py-0.5 hover:bg-slate-50">
                  <input type="checkbox" className="mt-1" checked={picked.includes(it.id)} onChange={(e) => setPicked((p) => (e.target.checked ? [...p, it.id] : p.filter((x) => x !== it.id)))} />
                  <span className="min-w-0 break-words">{label(it)}</span>
                </label>
              </li>
            ))}
          </ul>
          <p className={`mt-1 text-xs ${tooMany ? "text-red-700" : "text-slate-500"}`}>
            {tooMany ? tr("Un examen admite como mucho {n} preguntas y {c} casos de desarrollo.", { n: MAX_QUIZ_QUESTIONS, c: MAX_QUIZ_CASES }) : tr("{n} elegidas. Salen en el orden en que las marques.", { n: manualTotal })}
          </p>
        </Choice>
        {mode !== "mano" && want > pool.length && pool.length > 0 && <p className="text-xs text-amber-800">{tr("Solo hay {n} preguntas: el examen tendrá {n}.", { n: pool.length })}</p>}
      </section>

      <section className="space-y-3">
        <h3 className="text-base font-semibold">
          <span className="mr-2 inline-flex h-6 w-6 items-center justify-center rounded-full bg-brand-700 text-xs text-white">2</span>
          {tr("¿Quién lo hace?")}
        </h3>
        <Choice checked={access === "roster"} onChange={() => setAccess("roster")} testid="exam-who-roster" title={tr("Los alumnos del curso ({n})", { n: students.length })} text={tr("Cada uno entra con su código personal: sabes quién contesta y cuántas veces.")}>
          {!students.length && <p className="text-sm text-amber-800">{tr("Todavía no hay alumnos en el curso. Puedes crear el examen y añadirlos después en «Alumnos».")}</p>}
        </Choice>
        <Choice checked={access === "open"} onChange={() => setAccess("open")} testid="exam-who-open" title={tr("Cualquiera con el enlace")} text={tr("Escribe su nombre y lo hace. No se comprueba quién es ni cuántas veces entra.")}>
          <label className="flex items-start gap-2 text-sm" data-testid="quiz-ask-contact">
            <input type="checkbox" className="mt-1" checked={askContact} onChange={(e) => setAskContact(e.target.checked)} />
            <span>
              {tr("Pedir correo y teléfono antes de empezar (test gratuito para captar interesados)")}
              <span className="block text-xs text-slate-500">{tr("Quien lo haga acepta que le contactéis y ve su corrección al momento. Sois responsables de esos datos: usadlos solo para lo que han aceptado.")}</span>
            </span>
          </label>
        </Choice>
      </section>

      <section className="space-y-3">
        <h3 className="text-base font-semibold">
          <span className="mr-2 inline-flex h-6 w-6 items-center justify-center rounded-full bg-brand-700 text-xs text-white">3</span>
          {tr("Opciones")}
        </h3>
        {fmt?.questions && (
          <p className="text-sm text-slate-700">
            {tr("Formato del examen oficial: {q} preguntas, {m} minutos.", { q: fmt.questions, m: fmt.minutes ?? "—" })}{" "}
            {official ? (
              <span className="badge bg-emerald-100 text-emerald-800">✓ {tr("Aplicado")}</span>
            ) : (
              <button type="button" className="btn btn-sm" onClick={useOfficial} data-testid="exam-official">
                {tr("Usar este formato")}
              </button>
            )}
          </p>
        )}
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label={tr("Nombre del examen")}>
            <input className="input" value={title} onChange={(e) => setTitle(e.target.value)} maxLength={160} placeholder={defaultTitle} />
          </Field>
          <Field label={tr("Tiempo (minutos)")} hint={tr("Vacío = sin límite")}>
            <input type="number" className="input" min={1} max={600} value={minutes} onChange={(e) => setMinutes(e.target.value)} />
          </Field>
          <Field label={tr("Penalización")}>
            <select className="input" value={penalty} onChange={(e) => setPenalty(Number(e.target.value))}>
              {PENALTIES.map(([v, l]) => (
                <option key={v} value={v}>
                  {l()}
                </option>
              ))}
            </select>
          </Field>
          {access === "roster" && (
            <Field label={tr("Intentos por alumno")} hint={tr("Vacío = sin límite")}>
              <input type="number" className="input" min={1} max={20} value={maxAttempts} onChange={(e) => setMaxAttempts(e.target.value)} />
            </Field>
          )}
          {access === "roster" && groups.length > 0 && (
            <Field label={tr("Grupo")}>
              <select className="input" value={groupFilter} onChange={(e) => setGroupFilter(e.target.value)}>
                <option value="">{tr("Todos los grupos")}</option>
                {groups.map((g) => (
                  <option key={g}>{g}</option>
                ))}
              </select>
            </Field>
          )}
        </div>
        <label className="flex items-start gap-2 text-sm">
          <input type="checkbox" className="mt-1" checked={showResults} onChange={(e) => setShowResults(e.target.checked)} />
          <span>{tr("Al enviar, el alumno ve su nota, qué ha fallado, la respuesta correcta y la explicación")}</span>
        </label>
        {nCases > 0 && (
          <div className="space-y-3 rounded-xl border border-slate-200 p-4">
            <Notice>{tr("Los casos de desarrollo los corrige la IA en cuanto el alumno envía el examen, con la solución y los criterios del caso. Tarda alrededor de un minuto por alumno.")}</Notice>
            <label className="flex items-start gap-2 text-sm" data-testid="quiz-review-cases">
              <input type="checkbox" className="mt-1" checked={reviewCases} onChange={(e) => setReviewCases(e.target.checked)} />
              <span>
                {tr("Revisar yo la corrección de los casos antes de que el alumno vea su nota")}
                <span className="block text-xs text-slate-500">{tr("La IA corrige al momento, pero el alumno solo ve la nota y la valoración cuando tú la publicas; antes puedes cambiar la nota. Si lo desmarcas, la ve nada más enviar.")}</span>
              </span>
            </label>
            {nTest > 0 && (
              <Field label={tr("Peso de los casos de desarrollo en la nota (%)")} hint={tr("El resto es la parte tipo test.")}>
                <input type="number" className="input w-28" min={0} max={100} step={5} value={caseWeight} onChange={(e) => setCaseWeight(Math.min(100, Math.max(0, Number(e.target.value))))} />
              </Field>
            )}
          </div>
        )}
      </section>

      <ErrorBox error={error} />
      <div className="sticky bottom-0 -mx-4 flex flex-wrap items-center gap-3 border-t border-slate-200 bg-bone-100 px-4 py-3">
        <p className="mr-auto text-sm text-slate-600" data-testid="exam-summary">
          {summary.join(" · ")}
        </p>
        <button type="button" className="btn" onClick={onCancel}>
          {tr("Cancelar")}
        </button>
        <button className="btn-primary" disabled={busy || !total || tooMany || (mode === "temas" && !topicIds.length)} data-testid="exam-create">
          {tr("Crear examen")}
        </button>
      </div>
    </form>
  );
}
