/**
 * Panel del asistente: lo primero que se ve. En la organización, los cursos en tarjetas
 * (una oposición, un curso). Dentro de un curso o tema, qué se puede hacer y por dónde empezar.
 */
import { ReactNode, useEffect, useMemo, useState } from "react";
import { ErrorBox } from "../../components/ui";
import { tr } from "../../i18n/app";
import { AiFolder, AiGrading, AiItem, AiMaterial, folderSubtree, levelName, scopeMaterials } from "../../lib/ai";
import { Enrollment, courseStudents, itemQuestionCount, splitPreview, Student } from "../../lib/quiz";
import { useSession } from "../AuthContext";
import NewCourse from "./NewCourse";
import OfficialExams from "./OfficialExams";

export type PanelTarget = "materiales" | "generar" | "examenes" | "examen-nuevo" | "simulacro" | "alumnos" | "corregir" | "resultados";

interface Props {
  folders: AiFolder[];
  chain: AiFolder[];
  folderId: string | null;
  materials: AiMaterial[];
  /** Banco y correcciones de la carpeta abierta (ya filtrados). */
  items: AiItem[];
  gradings: AiGrading[];
  admin: boolean;
  open: (id: string | null) => void;
  go: (to: PanelTarget) => void;
  reload: () => Promise<void>;
}
interface Extra {
  quizzes: { id: string; folder_id: string | null }[];
  attempts: { quiz_id: string; student_id?: string | null }[];
  students: Student[];
  enrollments: Enrollment[];
}

function Card({ title, text, stat, action, primary, onClick, testid }: { title: string; text: string; stat?: string; action: string; primary?: boolean; onClick: () => void; testid: string }) {
  return (
    <button
      type="button"
      onClick={onClick}
      data-testid={testid}
      className={`group flex h-full flex-col rounded-xl border p-5 text-left transition hover:shadow-md focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-600 ${primary ? "border-brand-700 bg-brand-700 text-white hover:bg-brand-800" : "border-slate-200 bg-white hover:border-brand-600"}`}
    >
      <span className={`text-base font-semibold ${primary ? "text-white" : "text-ink"}`}>{title}</span>
      <span className={`mt-1 text-sm ${primary ? "text-brand-50" : "text-slate-600"}`}>{text}</span>
      <span className="mt-auto flex items-end justify-between gap-3 pt-4">
        <span className={`text-xs ${primary ? "text-brand-50" : "text-slate-500"}`}>{stat}</span>
        <span className={`text-sm font-medium ${primary ? "text-white" : "text-brand-800"} group-hover:underline`}>{action} →</span>
      </span>
    </button>
  );
}

function Step({ n, done, title, text, action, onClick, action2, onClick2 }: { n: number; done: boolean; title: string; text: string; action: string; onClick: () => void; action2?: string; onClick2?: () => void }) {
  return (
    <li className="flex items-start gap-3 py-2.5">
      <span className={`mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-xs font-semibold ${done ? "bg-emerald-600 text-white" : "border border-slate-300 text-slate-600"}`} aria-hidden>
        {done ? "✓" : n}
      </span>
      <span className="min-w-0 flex-1">
        <span className={`block text-sm font-medium ${done ? "text-slate-500" : "text-ink"}`}>
          {title}
          {done && <span className="sr-only"> ({tr("hecho")})</span>}
        </span>
        <span className="block text-xs text-slate-500">{text}</span>
      </span>
      <span className="flex shrink-0 flex-wrap justify-end gap-2">
        <button type="button" className={done ? "btn btn-sm" : "btn-primary btn-sm"} onClick={onClick}>
          {action}
        </button>
        {action2 && onClick2 && (
          <button type="button" className="btn btn-sm" onClick={onClick2}>
            {action2}
          </button>
        )}
      </span>
    </li>
  );
}

export default function Panel({ folders, chain, folderId, materials, items, gradings, admin, open, go, reload }: Props) {
  const { db, org } = useSession();
  const [extra, setExtra] = useState<Extra>({ quizzes: [], attempts: [], students: [], enrollments: [] });
  const [creating, setCreating] = useState(false);
  const [official, setOfficial] = useState(() => new URLSearchParams(location.search).get("ver") === "oficiales");
  const [error, setError] = useState("");
  useEffect(() => {
    let alive = true;
    Promise.all([
      db.select<Extra["quizzes"][number]>("ai_quizzes", { org_id: org.id }, { columns: "id, folder_id", limit: 2000 }),
      db.select<Extra["attempts"][number]>("ai_quiz_attempts", { org_id: org.id }, { columns: "quiz_id, student_id", limit: 20000 }),
      db.select<Student>("ai_students", { org_id: org.id }, { limit: 2000 }),
      db.select<Enrollment>("ai_enrollments", { org_id: org.id }, { columns: "student_id, folder_id", limit: 20000 }),
    ])
      .then(([quizzes, attempts, all, enrollments]) => {
        const { real, previewIds } = splitPreview(all);
        if (alive) setExtra({ quizzes, attempts: attempts.filter((a) => !a.student_id || !previewIds.has(a.student_id)), students: real, enrollments });
      })
      .catch((e) => alive && setError((e as Error).message));
    return () => {
      alive = false;
    };
  }, [db, org.id]);

  /** Recuento de lo que hay en una carpeta y en todo lo que cuelga de ella (null = toda la organización). */
  const count = useMemo(
    () => (id: string | null) => {
      const sub = folderSubtree(folders, id);
      const inside = (f: string | null) => !id || (!!f && sub.has(f));
      const quizIds = new Set(extra.quizzes.filter((q) => inside(q.folder_id)).map((q) => q.id));
      const course = id ? (folders.find((f) => f.id === id && !f.parent_id) ?? null) : null;
      return {
        topics: folders.filter((f) => f.parent_id === id).length,
        docs: materials.filter((m) => inside(m.folder_id)).length,
        quizzes: quizIds.size,
        answers: extra.attempts.filter((a) => quizIds.has(a.quiz_id)).length,
        students: courseStudents(extra.students, extra.enrollments, id ? (course?.id ?? chain[0]?.id) : null).length,
      };
    },
    [folders, materials, extra, chain],
  );

  const courses = folders.filter((f) => !f.parent_id).sort((a, b) => a.name.localeCompare(b.name, "es", { numeric: true }));
  const c = count(folderId);
  const current = chain[chain.length - 1];
  const hasSyllabus = useMemo(() => {
    const sc = scopeMaterials(materials, folders, folderId);
    return [...sc.own, ...sc.below, ...sc.inherited].some((m) => m.kind === "temario");
  }, [materials, folders, folderId]);
  const officialCount = useMemo(
    () => items.reduce((n, i) => n + ((i.payload as { origen_id?: string }).origen_id ? itemQuestionCount(i) : 0), 0),
    [items],
  );
  const officialModal = official && <OfficialExams folderId={folderId} folders={folders} items={items} onClose={() => setOfficial(false)} onAdded={reload} />;
  const grid = (children: ReactNode) => <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">{children}</div>;

  const actions = grid(
    <>
      <Card testid="panel-nuevo-examen" primary title={tr("Nuevo examen en línea")} text={tr("Elige preguntas del banco y envía el enlace a tus alumnos. Se corrige solo.")} action={tr("Crear examen")} onClick={() => go("examen-nuevo")} />
      <Card testid="panel-simulacro" title={tr("Simulacro en un clic")} text={tr("Un examen con preguntas al azar del banco y el formato del examen oficial, listo para enviar.")} action={tr("Crear simulacro")} onClick={() => go("simulacro")} />
      <Card testid="panel-examenes" title={tr("Exámenes realizados")} text={tr("Consulta quién ha contestado, las notas y en qué falla más el grupo.")} stat={tr("{e} exámenes · {r} respuestas", { e: c.quizzes, r: c.answers })} action={tr("Ver exámenes")} onClick={() => go("examenes")} />
      <Card testid="panel-generar" title={tr("Generar preguntas y casos")} text={tr("Preguntas tipo test, supuestos y casos prácticos a partir de vuestro temario.")} stat={tr("{n} en el banco", { n: items.length })} action={tr("Generar")} onClick={() => go("generar")} />
      <Card testid="panel-oficiales" title={tr("Exámenes oficiales")} text={tr("Añade al banco exámenes reales de oposiciones anteriores, con sus respuestas.")} stat={tr("{n} preguntas oficiales en el banco", { n: officialCount })} action={tr("Ver exámenes oficiales")} onClick={() => setOfficial(true)} />
      <Card testid="panel-materiales" title={tr("Temario e instrucciones")} text={tr("Sube el temario y los ejemplos, y deja escrito cómo queréis las preguntas.")} stat={tr("{n} documentos", { n: c.docs })} action={tr("Abrir materiales")} onClick={() => go("materiales")} />
      <Card testid="panel-alumnos" title={current ? tr("Alumnos del curso") : tr("Alumnos")} text={tr("La lista de alumnos, la ficha de cada uno y su portal para practicar.")} stat={tr("{n} alumnos", { n: c.students })} action={tr("Ver alumnos")} onClick={() => go("alumnos")} />
      <Card testid="panel-corregir" title={tr("Corregir un caso práctico")} text={tr("Pega o sube la respuesta de un alumno a un caso de desarrollo y la IA la corrige con vuestros criterios.")} action={tr("Corregir")} onClick={() => go("corregir")} />
      <Card testid="panel-resultados" title={tr("Errores frecuentes")} text={tr("Qué falla cada alumno y el grupo en los casos prácticos, por tema y tipo de error.")} stat={tr("{n} correcciones", { n: gradings.length })} action={tr("Ver resultados")} onClick={() => go("resultados")} />
    </>,
  );

  if (!current)
    return (
      <div className="space-y-6" data-testid="ai-panel">
        <ErrorBox error={error} />
        <section>
          <h2 className="text-lg font-semibold">{tr("Tus cursos")}</h2>
          <p className="mt-1 text-sm text-slate-600">{tr("Un curso por cada oposición o grupo que preparáis. Cada curso tiene su temario, sus temas, sus exámenes y sus alumnos.")}</p>
          <div className="mt-3 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {courses.map((f) => {
              const k = count(f.id);
              return (
                <Card
                  key={f.id}
                  testid="panel-curso"
                  title={f.name}
                  text={tr("{t} temas · {d} documentos", { t: k.topics, d: k.docs })}
                  stat={tr("{e} exámenes · {a} alumnos", { e: k.quizzes, a: k.students })}
                  action={tr("Abrir curso")}
                  onClick={() => open(f.id)}
                />
              );
            })}
            {admin && (
              <button
                type="button"
                data-testid="panel-nuevo-curso"
                onClick={() => setCreating(true)}
                className="flex h-full flex-col rounded-xl border border-dashed border-slate-400 bg-white p-5 text-left hover:border-brand-600"
              >
                <span className="text-base font-semibold text-ink">+ {tr("Nuevo curso")}</span>
                <span className="mt-1 text-sm text-slate-600">{tr("Elige una oposición del catálogo y se crea con todos sus temas, o pega el programa de la vuestra.")}</span>
                <span className="mt-auto pt-4 text-sm font-medium text-brand-800">{tr("Crear curso")} →</span>
              </button>
            )}
          </div>
          {!courses.length && !admin && <p className="mt-3 text-sm text-slate-500">{tr("Todavía no hay cursos. Un administrador puede crear el primero.")}</p>}
        </section>
        {officialModal}
        {creating && (
          <NewCourse
            onClose={() => setCreating(false)}
            onCreated={async (id) => {
              setCreating(false);
              await reload();
              open(id);
            }}
          />
        )}
        {courses.length > 0 && (
          <section>
            <h2 className="text-lg font-semibold">{tr("Toda la organización")}</h2>
            <p className="mb-3 mt-1 text-sm text-slate-600">{tr("Lo mismo, pero juntando todos los cursos. Para trabajar en uno concreto, ábrelo arriba.")}</p>
            {actions}
          </section>
        )}
      </div>
    );

  const depth = chain.length;
  return (
    <div className="space-y-6" data-testid="ai-panel">
      <ErrorBox error={error} />
      <section>
        <h2 className="text-lg font-semibold">
          <span className="mr-2 text-sm font-normal text-slate-500">{levelName(depth)}</span>
          {current.name}
        </h2>
        <p className="mb-3 mt-1 text-sm text-slate-600">{tr("¿Qué quieres hacer?")}</p>
        {actions}
      </section>
      {officialModal}
      <section className="card p-5" data-testid="panel-pasos">
        <h2 className="text-base font-semibold">{tr("Primeros pasos")}</h2>
        <ol className="mt-2 divide-y divide-slate-100">
          <Step n={1} done={items.length > 0} title={tr("Llena el banco de preguntas")} text={tr("Añade exámenes oficiales de convocatorias anteriores, o sube vuestro temario y genera preguntas con IA.")} action={tr("Exámenes oficiales")} onClick={() => setOfficial(true)} action2={hasSyllabus ? tr("Generar con IA") : tr("Subir temario")} onClick2={() => go(hasSyllabus ? "generar" : "materiales")} />
          <Step n={2} done={c.students > 0} title={tr("Añade a tus alumnos")} text={tr("Pega la lista: cada uno recibe un código personal para entrar.")} action={tr("Añadir alumnos")} onClick={() => go("alumnos")} />
          <Step n={3} done={c.quizzes > 0} title={tr("Pon un examen o un simulacro")} text={tr("Elige las preguntas, el tiempo y los intentos, y envía el enlace.")} action={tr("Crear examen")} onClick={() => go("examen-nuevo")} action2={tr("Simulacro")} onClick2={() => go("simulacro")} />
          <Step n={4} done={!!chain[0]?.practice} title={tr("Abre el portal del alumno")} text={tr("Para que practiquen por su cuenta con test al azar y repasen sus fallos.")} action={tr("Abrir portal")} onClick={() => go("alumnos")} />
          <Step n={5} done={c.answers > 0} title={tr("Consulta los resultados")} text={tr("Notas por alumno, preguntas más falladas y temas que hay que reforzar.")} action={tr("Ver exámenes")} onClick={() => go("examenes")} />
        </ol>
      </section>
    </div>
  );
}
