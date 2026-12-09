/**
 * Panel del asistente: lo primero que se ve. En la organización, los cursos en tarjetas
 * (una oposición, un curso). Dentro de un curso o tema, qué se puede hacer y por dónde empezar.
 */
import { ReactNode, useEffect, useMemo, useState } from "react";
import { ErrorBox } from "../../components/ui";
import { tr } from "../../i18n/app";
import { AiFolder, AiGrading, AiItem, AiMaterial, folderSubtree } from "../../lib/ai";
import { Enrollment, courseStudents, splitPreview, Student } from "../../lib/quiz";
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
  /** Renombrar o eliminar el curso (lo pinta la página). */
  manage?: ReactNode;
}
interface Extra {
  quizzes: { id: string; folder_id: string | null }[];
  attempts: { quiz_id: string; student_id?: string | null }[];
  students: Student[];
  enrollments: Enrollment[];
}


/** Uno de los tres bloques del curso: número, qué es, cuánto hay y qué se puede hacer. */
function Block({ n, title, stat, text, action, onClick, action2, onClick2, primary, testid }: { n: number; title: string; stat: string; text: string; action: string; onClick: () => void; action2?: string; onClick2?: () => void; primary: boolean; testid: string }) {
  return (
    <section className="card flex flex-col p-5" data-testid={testid}>
      <div className="flex items-center gap-3">
        <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-brand-700 text-sm font-semibold text-white">{n}</span>
        <h2 className="text-lg font-semibold">{title}</h2>
      </div>
      <p className="mt-3 text-sm font-medium text-ink">{stat}</p>
      <p className="mt-1 text-sm text-slate-600">{text}</p>
      <div className="mt-auto flex flex-wrap gap-2 pt-4">
        <button type="button" className={primary ? "btn-primary" : "btn"} onClick={onClick}>
          {action}
        </button>
        {action2 && onClick2 && (
          <button type="button" className="btn" onClick={onClick2}>
            {action2}
          </button>
        )}
      </div>
    </section>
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

/** Tonos pastel de las tarjetas de curso, en rotación. */
const TONES = ["#c9dad2", "#f4bd82", "#dccfe2", "#f6c4b3"];
function CourseCard({ tone, label, badge, title, text, onClick }: { tone: number; label: string; badge: string; title: string; text: string; onClick: () => void }) {
  return (
    <button
      type="button"
      data-testid="panel-curso"
      onClick={onClick}
      style={{ backgroundColor: TONES[tone] }}
      className="group flex min-h-[15rem] flex-col rounded-[1.75rem] p-6 text-left transition hover:-translate-y-0.5 hover:shadow-lg focus:outline-none focus-visible:ring-2 focus-visible:ring-ink"
    >
      <span className="flex w-full items-start justify-between gap-2">
        <span className="border-b border-ink/70 pb-2 text-[0.7rem] font-semibold uppercase tracking-[0.18em] text-ink">{label}</span>
        {badge && <span className="rounded-full bg-ink px-2.5 py-1 text-[0.6rem] font-semibold uppercase tracking-[0.14em] text-white">{badge}</span>}
      </span>
      <span className="mt-auto min-w-0 break-words pt-10 text-xl font-medium leading-snug tracking-tight text-ink">{title}</span>
      <span className="mt-1.5 text-sm text-ink/70">{text}</span>
      <span className="mt-5 flex h-10 w-10 items-center justify-center rounded-full bg-ink text-white transition group-hover:translate-x-1" aria-hidden>
        →
      </span>
    </button>
  );
}

export default function Panel({ folders, chain, folderId, materials, items, admin, open, go, reload, manage }: Props) {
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
  const officialModal = official && <OfficialExams folderId={folderId} folders={folders} items={items} onClose={() => setOfficial(false)} onAdded={reload} />;
  if (!current)
    return (
      <div className="space-y-6" data-testid="ai-panel">
        <ErrorBox error={error} />
        <section>
          <h2 className="sr-only">{tr("Tus cursos")}</h2>
          <div className="mt-3 grid gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
            {courses.map((f, i) => {
              const k = count(f.id);
              return (
                <CourseCard
                  key={f.id}
                  tone={i % TONES.length}
                  label={tr("{t} temas", { t: k.topics })}
                  badge={f.practice ? tr("Portal abierto") : ""}
                  title={f.name}
                  text={tr("{e} exámenes · {a} alumnos", { e: k.quizzes, a: k.students })}
                  onClick={() => open(f.id)}
                />
              );
            })}
            {admin && (
              <button
                type="button"
                data-testid="panel-nuevo-curso"
                onClick={() => setCreating(true)}
                className="group flex min-h-[15rem] flex-col rounded-[1.75rem] border-2 border-dashed border-slate-300 bg-white/60 p-6 text-left transition hover:border-slate-500 focus:outline-none focus-visible:ring-2 focus-visible:ring-ink"
              >
                <span className="self-start border-b border-ink/70 pb-2 text-[0.7rem] font-semibold uppercase tracking-[0.18em] text-ink">{tr("Nuevo curso")}</span>
                <span className="mt-auto pt-10 text-xl font-medium leading-snug tracking-tight text-ink">{tr("Crear curso")}</span>
                <span className="mt-1.5 text-sm text-slate-600">{tr("Elige una oposición del catálogo y se crea con todos sus temas, o pega el programa de la vuestra.")}</span>
                <span className="mt-5 flex h-10 w-10 items-center justify-center rounded-full border border-ink text-lg text-ink transition group-hover:bg-ink group-hover:text-white" aria-hidden>
                  +
                </span>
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
      </div>
    );

  const portalOpen = !!chain[0]?.practice;
  return (
    <div className="space-y-6" data-testid="ai-panel">
      <ErrorBox error={error} />
      <p className="text-slate-700">{tr("Un curso tiene tres cosas. Van en este orden:")}</p>
      <div className="grid gap-4 lg:grid-cols-3">
        <Block n={1} testid="panel-preguntas" title={tr("Preguntas")} stat={tr("{n} en el banco", { n: items.length })} text={tr("El banco de preguntas del curso. De aquí salen los exámenes y la práctica de los alumnos.")} action={items.length ? tr("Ver y añadir preguntas") : tr("Añadir preguntas")} primary={!items.length} onClick={() => go("generar")} />
        <Block n={2} testid="panel-examenes" title={tr("Exámenes")} stat={tr("{e} exámenes · {r} respuestas", { e: c.quizzes, r: c.answers })} text={tr("Montas un examen con preguntas del banco, envías el enlace y se corrige solo. Después ves las notas y qué falla el grupo.")} action={tr("Nuevo examen")} primary={items.length > 0 && !c.quizzes} onClick={() => go("examen-nuevo")} action2={c.quizzes ? tr("Ver exámenes y resultados") : undefined} onClick2={() => go("examenes")} />
        <Block n={3} testid="panel-alumnos" title={tr("Alumnos")} stat={`${tr("{n} alumnos", { n: c.students })} · ${portalOpen ? tr("portal abierto") : tr("portal cerrado")}`} text={tr("La lista del curso. Cada alumno entra con su código, hace los exámenes y practica en su portal.")} action={c.students ? tr("Ver alumnos") : tr("Añadir alumnos")} primary={false} onClick={() => go("alumnos")} />
      </div>
      {officialModal}
      <section className="card p-5" data-testid="panel-pasos">
        <h2 className="text-base font-semibold">{tr("Primeros pasos")}</h2>
        <ol className="mt-2 divide-y divide-slate-100">
          <Step n={1} done={items.length > 0} title={tr("Llena el banco de preguntas")} text={tr("Añade exámenes oficiales de convocatorias anteriores, o sube vuestro temario y genera preguntas con IA.")} action={tr("Exámenes oficiales")} onClick={() => setOfficial(true)} action2={tr("Generar con IA")} onClick2={() => go("generar")} />
          <Step n={2} done={c.students > 0} title={tr("Añade a tus alumnos")} text={tr("Pega la lista: cada uno recibe un código personal para entrar.")} action={tr("Añadir alumnos")} onClick={() => go("alumnos")} />
          <Step n={3} done={c.quizzes > 0} title={tr("Pon un examen")} text={tr("Elige las preguntas, el tiempo y los intentos, y envía el enlace.")} action={tr("Nuevo examen")} onClick={() => go("examen-nuevo")} />
          <Step n={4} done={!!chain[0]?.practice} title={tr("Abre el portal del alumno")} text={tr("Para que practiquen por su cuenta con test al azar y repasen sus fallos.")} action={tr("Abrir portal")} onClick={() => go("alumnos")} />
          <Step n={5} done={c.answers > 0} title={tr("Consulta los resultados")} text={tr("Notas por alumno, preguntas más falladas y temas que hay que reforzar.")} action={tr("Ver exámenes")} onClick={() => go("examenes")} />
        </ol>
      </section>
      {manage && (
        <details data-testid="panel-manage">
          <summary className="cursor-pointer text-sm text-slate-600">{tr("Cambiar el nombre del curso o eliminarlo")}</summary>
          <div className="mt-2">{manage}</div>
        </details>
      )}
    </div>
  );
}
