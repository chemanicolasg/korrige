import {
  ChangeEvent,
  FormEvent,
  ReactNode,
  useCallback,
  useEffect,
  useMemo,
  useState,
} from "react";
import { Navigate, useSearchParams } from "react-router-dom";
import {
  Empty,
  ErrorBox,
  Field,
  Modal,
  Notice,
  Spinner,
  fmtDate,
  fmtNum,
} from "../../components/ui";
import { tr, trn } from "../../i18n/app";
import {
  AiFolder,
  AiGrading,
  AiItem,
  AiMaterial,
  AiQuota,
  CaseItem,
  CheckedQuestion,
  Level,
  MATERIAL_COLUMNS,
  MAX_CONTEXT_CHARS,
  MAX_MATERIAL_CHARS,
  SupuestoItem,
  aiErrorMessage,
  folderChain,
  folderSubtree,
  levelName,
  scopeMaterials,
  aiStats,
  errorLabel,
  extractText,
  itemsAsCsv,
  itemsAsText,
  level,
  ItemSource,
  itemSource,
} from "../../lib/ai";
import { useSession } from "../AuthContext";
import { EditItem, ExplainButton, ImportQuestions } from "./BankTools";
import OfficialExams from "./OfficialExams";
import Panel, { PanelTarget } from "./Panel";
import Quizzes from "./Quizzes";

type Tab =
  | "panel"
  | "materiales"
  | "generar"
  | "examenes"
  | "corregir"
  | "resultados";
type What = "teorica" | "practica" | "supuesto" | "caso";
const LETTERS = "ABCDE";
const TONE: Record<
  Level,
  {
    bar: string;
    tag: string;
    border: string;
    label: () => string;
    icon: string;
  }
> = {
  good: {
    bar: "bg-emerald-600",
    tag: "bg-emerald-100 text-emerald-800",
    border: "border-t-emerald-600",
    label: () => tr("Bien"),
    icon: "▲",
  },
  warn: {
    bar: "bg-amber-600",
    tag: "bg-amber-100 text-amber-900",
    border: "border-t-amber-600",
    label: () => tr("Atención"),
    icon: "●",
  },
  crit: {
    bar: "bg-red-600",
    tag: "bg-red-100 text-red-800",
    border: "border-t-red-600",
    label: () => tr("Reforzar"),
    icon: "▼",
  },
};

function Tag({ lv, children }: { lv: Level; children?: ReactNode }) {
  const t = TONE[lv];
  return (
    <span className={`badge whitespace-nowrap ${t.tag}`}>
      {t.icon} {children ?? t.label()}
    </span>
  );
}

interface Ctx {
  /** Todos los materiales de la organización (sin el texto). */
  materials: AiMaterial[];
  /** Preguntas y correcciones de la carpeta abierta y de lo que cuelga de ella. */
  items: AiItem[];
  gradings: AiGrading[];
  folders: AiFolder[];
  /** Carpeta abierta (null = la organización entera). */
  folderId: string | null;
  /** Camino desde el curso hasta la carpeta abierta. */
  chain: AiFolder[];
  /** Instrucciones generales de la organización. */
  orgInstructions: string;
  admin: boolean;
  /** ¿Pertenece a la carpeta abierta (o a lo que cuelga de ella)? */
  inScope: (folderId: string | null) => boolean;
  open: (id: string | null) => void;
  reload: () => Promise<void>;
  call: <T>(body: Record<string, unknown>) => Promise<T>;
}

// ---------------------------------------------------------------------------
// Tutorial
// ---------------------------------------------------------------------------

const STEPS = (): { title: string; text: string; tip: string }[] => [
  {
    title: tr("Un curso por cada oposición"),
    text: tr("Crea el curso eligiendo la oposición en el catálogo: sale con todos sus temas oficiales. Dentro de cada curso hay tres pestañas: Preguntas, Exámenes y Alumnos."),
    tip: tr("Cada curso tiene su banco de preguntas, sus exámenes y sus propios alumnos."),
  },
  {
    title: tr("1. Preguntas: el banco del curso"),
    text: tr("Aquí se guardan todas las preguntas. Se añaden de tres maneras: de un examen oficial, de vuestros propios tests o nuevas con IA a partir de vuestro temario."),
    tip: tr("Las preguntas generadas son un borrador: revísalas antes de dárselas a los alumnos."),
  },
  {
    title: tr("2. Exámenes"),
    text: tr("«Nuevo examen» pregunta tres cosas: qué preguntas lleva (al azar de todo el curso, de unos temas, o elegidas a mano), quién lo hace y las opciones. Envías el enlace y se corrige solo."),
    tip: tr("Al abrir un examen ves la nota de cada alumno, los temas flojos del grupo y las preguntas más falladas."),
  },
  {
    title: tr("3. Alumnos"),
    text: tr("Pega la lista del curso. Cada alumno recibe un código personal con el que entra, sin crear cuenta. Si abres su portal, además practica por su cuenta y repasa sus fallos."),
    tip: tr("Puedes enviarles el acceso por correo y ver el portal tú mismo con «Ver como alumno»."),
  },
];

function AiTutorial({ onClose }: { onClose: () => void }) {
  const steps = useMemo(STEPS, []);
  const [i, setI] = useState(0);
  const s = steps[i];
  const last = i === steps.length - 1;
  return (
    <Modal title={tr("Cómo funciona el asistente de IA")} onClose={onClose}>
      <div data-testid="ai-tutorial">
        <p className="label-mono text-brand-700">
          {tr("Paso {n} de {total}", { n: i + 1, total: steps.length })}
        </p>
        <h3 className="display mt-2 text-2xl text-ink">{s.title}</h3>
        <p className="mt-3 text-[15px] leading-relaxed text-slate-700">
          {s.text}
        </p>
        <p className="mt-3 border-l-[3px] border-brand-700 bg-brand-50 px-4 py-2.5 text-sm text-slate-700">
          {s.tip}
        </p>
        <div className="mt-5 flex flex-wrap items-center justify-between gap-3">
          <button
            className="text-sm text-slate-500 underline-offset-4 hover:underline"
            onClick={onClose}
          >
            {tr("Saltar tutorial")}
          </button>
          <div className="flex gap-2">
            {i > 0 && (
              <button className="btn" onClick={() => setI(i - 1)}>
                {tr("Anterior")}
              </button>
            )}
            <button
              className="btn-primary"
              autoFocus
              onClick={() => (last ? onClose() : setI(i + 1))}
            >
              {last ? tr("Empezar") : tr("Siguiente")}
            </button>
          </div>
        </div>
      </div>
    </Modal>
  );
}

// ---------------------------------------------------------------------------
// Materiales
// ---------------------------------------------------------------------------

function MaterialForm({
  kind,
  folderId,
  onSaved,
}: {
  kind: AiMaterial["kind"];
  folderId: string | null;
  onSaved: () => Promise<void>;
}) {
  const { db, org } = useSession();
  const [title, setTitle] = useState("");
  const [content, setContent] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  /** Pegar el texto a mano es la alternativa a subir el archivo: sus campos solo salen si se pide. */
  const [paste, setPaste] = useState(false);
  const [saved, setSaved] = useState<{ title: string; chars: number } | null>(null);
  const tooLong = content.length > MAX_MATERIAL_CHARS;
  const manual = paste || !!content;

  async function onFile(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    setBusy(true);
    setError("");
    setSaved(null);
    try {
      const text = (await extractText(file)).trim();
      const name = title.trim() || file.name.replace(/\.[^.]+$/, "").slice(0, 200);
      if (text && text.length <= MAX_MATERIAL_CHARS && !content.trim()) {
        // un archivo que se lee bien se guarda directamente: no hace falta pulsar «Guardar»
        await db.insert("ai_materials", { org_id: org.id, folder_id: folderId, kind, title: name, content: text });
        setTitle("");
        setSaved({ title: name, chars: text.length });
        await onSaved();
      } else {
        // demasiado largo (o ya había texto escrito): se deja en el formulario para recortarlo
        setContent(text);
        if (!title.trim()) setTitle(name);
      }
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }
  async function submit(e: FormEvent) {
    e.preventDefault();
    if (tooLong) return;
    setBusy(true);
    setError("");
    try {
      await db.insert("ai_materials", {
        org_id: org.id,
        folder_id: folderId,
        kind,
        title: title.trim(),
        content: content.trim(),
      });
      setSaved({ title: title.trim(), chars: content.trim().length });
      setTitle("");
      setContent("");
      setPaste(false);
      await onSaved();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <form onSubmit={submit} className="space-y-3">
      <div className="flex flex-wrap items-center gap-3">
        <label className={`${manual ? "btn" : "btn-primary"} cursor-pointer`} data-testid="material-upload">
          {busy ? tr("Leyendo…") : tr("Subir PDF o Word")}
          <input
            type="file"
            className="sr-only"
            accept=".pdf,.docx,.txt,.md,application/pdf,text/plain"
            onChange={onFile}
            disabled={busy}
          />
        </label>
        {!manual && (
          <button type="button" className="text-sm text-brand-800 underline" onClick={() => setPaste(true)} data-testid="material-paste">
            {tr("o pegar el texto a mano")}
          </button>
        )}
      </div>
      {!manual && kind === "temario" && (
        <p className="text-xs text-slate-500">{tr("Al subir el archivo se lee su texto y se guarda solo, con el nombre del archivo como título: no hay que rellenar nada más.")}</p>
      )}
      <ErrorBox error={error} />
      {saved && (
        <div data-testid="material-saved">
          <Notice tone="ok">
            {tr("Guardado: «{t}» ({n} caracteres leídos).", { t: saved.title, n: saved.chars.toLocaleString() })}
            {kind === "temario" && <> {tr("Ya se puede usar: en «Preguntas», pulsa «Nuevas, con IA».")}</>}
          </Notice>
        </div>
      )}
      {manual && (
        <>
        <Field label={tr("Título")}>
          <input
            className="input"
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            maxLength={200}
            required
            placeholder={
              kind === "temario"
                ? tr("Tema 4. Procedimiento administrativo")
                : tr("Preguntas tipo test de ejemplo")
            }
          />
        </Field>
        <Field
          label={tr("Texto")}
          hint={
            content
              ? tr("{n} caracteres (máximo {max})", {
                  n: content.length.toLocaleString(),
                  max: MAX_MATERIAL_CHARS.toLocaleString(),
                })
              : kind === "temario"
                ? tr("El contenido completo del tema o de la norma, tal cual: de ahí salen las preguntas. No sirve un resumen ni el índice.")
                : undefined
          }
        >
          <textarea
            className="input min-h-[9rem] font-mono text-xs"
            value={content}
            onChange={(e) => setContent(e.target.value)}
            required
            minLength={kind === "temario" ? 300 : 40}
          />
        </Field>
        {tooLong && (
          <Notice tone="warn">
            {tr(
              "El texto es demasiado largo. Divídelo por temas y sube cada tema por separado: así las preguntas salen más precisas.",
            )}
          </Notice>
        )}
          <button className="btn-primary" disabled={busy || tooLong}>
            {tr("Guardar")}
          </button>
        </>
      )}
    </form>
  );
}

/** Instrucciones que la carpeta «recuerda»: se aplican a todo lo que se genere en ella y por debajo. */
function Instructions({ ctx }: { ctx: Ctx }) {
  const { db, org } = useSession();
  const current = ctx.chain[ctx.chain.length - 1];
  const saved = current ? current.instructions : ctx.orgInstructions;
  const [value, setValue] = useState(saved);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  useEffect(() => setValue(saved), [saved, ctx.folderId]);
  const above = [
    ...(current && ctx.orgInstructions.trim()
      ? [{ name: org.name, text: ctx.orgInstructions }]
      : []),
    ...ctx.chain
      .slice(0, -1)
      .filter((f) => f.instructions.trim())
      .map((f) => ({ name: f.name, text: f.instructions })),
  ];
  async function save(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError("");
    try {
      if (current)
        await db.update(
          "ai_folders",
          { id: current.id },
          { instructions: value.trim() },
        );
      else
        await db.upsert(
          "ai_settings",
          {
            org_id: org.id,
            instructions: value.trim(),
            updated_at: new Date().toISOString(),
          },
          "org_id",
        );
      await ctx.reload();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <section className="card p-5" data-testid="ai-instructions">
      <h2 className="text-base font-semibold">
        {current
          ? tr("Instrucciones de «{name}»", { name: current.name })
          : tr("Instrucciones generales")}
      </h2>
      <p className="mt-1 text-sm text-slate-600">
        {tr(
          "Cómo queréis las preguntas y los casos aquí: estilo, nivel, qué evitar. Se guardan y se aplican solas cada vez que se genere en este nivel o en los que cuelgan de él.",
        )}
      </p>
      {above.length > 0 && (
        <div className="mt-3 rounded-lg bg-slate-50 px-3 py-2 text-xs text-slate-600">
          <p className="font-medium text-slate-700">
            {tr("También se aplican las de los niveles superiores:")}
          </p>
          <ul className="mt-1 space-y-1">
            {above.map((a) => (
              <li key={a.name}>
                <span className="font-medium">{a.name}:</span> {a.text}
              </li>
            ))}
          </ul>
        </div>
      )}
      <form onSubmit={save} className="mt-3 space-y-3">
        <textarea
          className="input min-h-[6rem]"
          value={value}
          onChange={(e) => setValue(e.target.value)}
          maxLength={4000}
          readOnly={!ctx.admin}
          aria-label={tr("Instrucciones")}
          placeholder={tr(
            "Por ejemplo: «Preguntas de 4 opciones, sin negativas. Enunciados cortos, como en el examen de la Generalitat. Los casos, siempre con fechas concretas para calcular plazos».",
          )}
        />
        <ErrorBox error={error} />
        {ctx.admin ? (
          <button
            className="btn-primary"
            disabled={busy || value.trim() === saved.trim()}
          >
            {tr("Guardar instrucciones")}
          </button>
        ) : (
          <p className="text-xs text-slate-500">
            {tr("Solo los administradores pueden cambiar las instrucciones.")}
          </p>
        )}
      </form>
    </section>
  );
}

function Materials({ ctx }: { ctx: Ctx }) {
  const { db } = useSession();
  const [open, setOpen] = useState<{ title: string; content: string } | null>(
    null,
  );
  const [error, setError] = useState("");
  const scope = useMemo(
    () => scopeMaterials(ctx.materials, ctx.folders, ctx.folderId),
    [ctx.materials, ctx.folders, ctx.folderId],
  );
  const folderName = (id: string | null) =>
    ctx.folders.find((f) => f.id === id)?.name ?? tr("General");
  async function show(m: AiMaterial) {
    try {
      const [row] = await db.select<{ content: string }>(
        "ai_materials",
        { id: m.id },
        { columns: "content" },
      );
      setOpen({ title: m.title, content: row?.content ?? "" });
    } catch (e) {
      setError((e as Error).message);
    }
  }
  async function remove(m: AiMaterial) {
    if (
      !confirm(
        tr("¿Eliminar «{title}»? Las preguntas ya generadas se conservan.", {
          title: m.title,
        }),
      )
    )
      return;
    try {
      await db.remove("ai_materials", { id: m.id });
      await ctx.reload();
    } catch (e) {
      setError((e as Error).message);
    }
  }
  const row = (m: AiMaterial, mine: boolean) => (
    <li
      key={m.id}
      className="flex items-center justify-between gap-3 py-2 text-sm"
    >
      <button
        className="min-w-0 truncate text-left font-medium text-brand-800 hover:underline"
        onClick={() => void show(m)}
      >
        {m.title}
      </button>
      <span className="flex shrink-0 items-center gap-3 text-xs text-slate-500">
        {mine ? (
          <>
            {tr("{n} caracteres", { n: m.chars.toLocaleString() })}
            <button
              className="btn-ghost btn-sm text-red-700"
              onClick={() => void remove(m)}
            >
              {tr("Eliminar")}
            </button>
          </>
        ) : (
          <span className="badge bg-slate-100 text-slate-600">
            {tr("de «{name}»", { name: folderName(m.folder_id) })}
          </span>
        )}
      </span>
    </li>
  );
  const block = (kind: AiMaterial["kind"], title: string, help: string) => {
    const own = scope.own.filter((m) => m.kind === kind);
    const others = [...scope.inherited, ...scope.below].filter(
      (m) => m.kind === kind,
    );
    return (
      <section className="card p-5" data-testid={`ai-materials-${kind}`}>
        <h2 className="text-base font-semibold">{title}</h2>
        <p className="mt-1 text-sm text-slate-600">{help}</p>
        {own.length > 0 && (
          <ul className="mt-4 divide-y divide-slate-200 border-y border-slate-200">
            {own.map((m) => row(m, true))}
          </ul>
        )}
        {others.length > 0 && (
          <>
            <p className="mt-4 text-xs font-medium uppercase tracking-wide text-slate-500">
              {tr("También disponibles aquí (de otros niveles)")}
            </p>
            <ul className="mt-1 divide-y divide-slate-200 border-y border-slate-200">
              {others.map((m) => row(m, false))}
            </ul>
          </>
        )}
        <div className="mt-4">
          <MaterialForm
            kind={kind}
            folderId={ctx.folderId}
            onSaved={ctx.reload}
          />
        </div>
      </section>
    );
  };
  return (
    <div className="space-y-4">
      <ErrorBox error={error} />
      <Instructions ctx={ctx} />
      <div className="grid gap-4 lg:grid-cols-2">
        {block(
          "temario",
          tr("Temario o normativa"),
          tr(
            "El texto del que saldrán las preguntas y los casos. Un tema por documento.",
          ),
        )}
        {block(
          "estilo",
          tr("Ejemplos de estilo (opcional)"),
          tr(
            "Preguntas y casos vuestros, para que lo generado se parezca a lo que ya usáis.",
          ),
        )}
      </div>
      {open && (
        <Modal title={open.title} onClose={() => setOpen(null)} wide>
          <pre className="max-h-[70vh] overflow-auto whitespace-pre-wrap text-xs text-slate-700">
            {open.content}
          </pre>
        </Modal>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Generar
// ---------------------------------------------------------------------------

function QuestionCard({ n, q }: { n: number | string; q: CheckedQuestion }) {
  return (
    <div>
      <p className="font-medium text-ink">
        {n}. {q.enunciado}
      </p>
      <ol className="mt-2 space-y-1 text-sm">
        {q.opciones.map((o, j) => (
          <li
            key={j}
            className={`flex gap-2 rounded px-2 py-1 ${j === q.correcta ? "bg-emerald-50 font-medium text-emerald-900" : "text-slate-700"}`}
          >
            <span className="font-mono">{LETTERS[j]})</span>
            <span>
              {o}
              {j === q.correcta && (
                <span className="ml-2 text-xs font-semibold">
                  ✓ {tr("Correcta")}
                </span>
              )}
            </span>
          </li>
        ))}
      </ol>
      {q.origen || q.importada ? (
        <div className="mt-2 space-y-1.5">
          <p>
            <span className="badge bg-brand-50 text-brand-800">
              {q.origen ? `${tr("Examen oficial")} · ${q.origen}` : tr("De vuestros tests")}
            </span>
          </p>
          {q.fundamento && (
            <p className="text-sm text-slate-700">
              <b>{tr("Fundamento")}:</b> {q.fundamento}
            </p>
          )}
          {q.cita_literal && q.cita_verificada && (
            <blockquote className="border-l-[3px] border-slate-300 pl-3 text-sm italic text-slate-600">«{q.cita_literal}»</blockquote>
          )}
          {q.explicacion && <p className="text-sm text-slate-600">{q.explicacion}</p>}
          {q.explicacion_ia && (
            <p>
              {q.cita_verificada ? (
                <span className="badge bg-emerald-100 text-emerald-800">✓ {tr("Explicación de IA con cita localizada en el temario")}</span>
              ) : (
                <span className="badge bg-amber-100 text-amber-900">! {q.sin_temario ? tr("Explicación de IA sin temario: revísala") : tr("Explicación de IA: no se ha localizado una cita en el temario, revísala")}</span>
              )}
            </p>
          )}
          {q.revisar && (
            <p className="rounded bg-red-50 px-2 py-1 text-sm text-red-800">
              <b>{tr("Revisar")}:</b> {q.revisar}
            </p>
          )}
        </div>
      ) : (
        <QuestionSource q={q} />
      )}
    </div>
  );
}

/** De dónde sale una pregunta generada: fundamento, cita del temario y si se ha localizado. */
function QuestionSource({ q }: { q: CheckedQuestion }) {
  return (
    <>
      <p className="mt-2 text-sm text-slate-700">
        <b>{tr("Fundamento")}:</b> {q.fundamento}
      </p>
      {q.cita_literal && (
        <blockquote className="mt-1 border-l-[3px] border-slate-300 pl-3 text-sm italic text-slate-600">
          «{q.cita_literal}»
        </blockquote>
      )}
      <p className="mt-1.5">
        {q.cita_verificada ? (
          <span className="badge bg-emerald-100 text-emerald-800">
            ✓ {tr("Cita localizada en el temario")}
          </span>
        ) : (
          <span className="badge bg-amber-100 text-amber-900">
            ! {tr("Revisa la cita: no aparece literalmente en el temario")}
          </span>
        )}
      </p>
      {q.explicacion && (
        <p className="mt-1.5 text-sm text-slate-600">{q.explicacion}</p>
      )}
    </>
  );
}

/** Supuesto práctico tipo test: planteamiento, situaciones y las preguntas de cada una. */
function SupuestoCard({ s }: { s: SupuestoItem }) {
  let n = 0;
  return (
    <div className="space-y-3" data-testid="ai-supuesto">
      <p className="font-semibold text-ink">{s.titulo}</p>
      <p className="whitespace-pre-line text-sm text-slate-700">{s.contexto}</p>
      {s.situaciones.map((x, i) => (
        <div key={i} className="border-t border-slate-200 pt-3">
          <p className="label-mono text-slate-500">{x.titulo}</p>
          <p className="mt-1 whitespace-pre-line text-sm text-slate-700">
            {x.enunciado}
          </p>
          <div className="mt-3 space-y-4">
            {x.preguntas.map((q, j) => (
              <QuestionCard key={j} n={++n} q={q} />
            ))}
          </div>
        </div>
      ))}
    </div>
  );
}

function CaseCard({ c }: { c: CaseItem }) {
  return (
    <div className="space-y-2 text-sm text-slate-700">
      <p className="text-base font-semibold text-ink">{c.titulo}</p>
      <p className="whitespace-pre-wrap">{c.enunciado}</p>
      <ol className="list-decimal space-y-1 pl-5">
        {c.preguntas.map((p, i) => (
          <li key={i}>{p}</li>
        ))}
      </ol>
      <details>
        <summary className="cursor-pointer font-medium text-brand-800">
          {tr("Solución de referencia y criterios de corrección")}
        </summary>
        <p className="mt-2 whitespace-pre-wrap">{c.solucion}</p>
        <ul className="mt-2 list-disc pl-5">
          {c.criterios.map((k, i) => (
            <li key={i}>
              {k.criterio}{" "}
              <span className="text-slate-500">
                ({tr("{n} puntos", { n: fmtNum(k.puntos, 1) })})
              </span>
            </li>
          ))}
        </ul>
        {c.fundamentos.length > 0 && (
          <p className="mt-2">
            <b>{tr("Fundamento")}:</b> {c.fundamentos.join(" · ")}
          </p>
        )}
      </details>
    </div>
  );
}

function Generate({ ctx, goMaterials }: { ctx: Ctx; goMaterials: () => void }) {
  const { db } = useSession();
  const temarios = useMemo(() => {
    const sc = scopeMaterials(ctx.materials, ctx.folders, ctx.folderId);
    return [...sc.own, ...sc.below, ...sc.inherited].filter(
      (m) => m.kind === "temario",
    );
  }, [ctx.materials, ctx.folders, ctx.folderId]);
  /** Documentos desmarcados (por defecto se usan todos los de la carpeta). */
  const [skipped, setSkipped] = useState<string[]>([]);
  const chosen = temarios.filter((m) => !skipped.includes(m.id));
  const chosenChars = chosen.reduce((n, m) => n + m.chars, 0);
  const tooMuch = chosenChars > MAX_CONTEXT_CHARS;
  /** Lo que se genera: los tres primeros son los formatos de un examen oficial. */
  const [what, setWhat] = useState<What>("teorica");
  const kind = what === "caso" || what === "supuesto" ? what : "test";
  const [count, setCount] = useState(10);
  // las opciones por defecto las fija el curso o el tema (3 en un curso de permiso de conducir)
  const [options, setOptions] = useState(
    () => [...ctx.chain].reverse().find((f) => f.n_options)?.n_options ?? 4,
  );
  const [difficulty, setDifficulty] = useState("media");
  const [instructions, setInstructions] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notes, setNotes] = useState<string[]>([]);
  const [filter, setFilter] = useState<"todo" | "test" | "supuesto" | "caso">(
    "todo",
  );
  const [copied, setCopied] = useState(false);
  /** Cuántos elementos del banco se pintan (un examen oficial puede traer cien preguntas). */
  const [visible, setVisible] = useState(30);
  const [official, setOfficial] = useState(false);
  const [importing, setImporting] = useState(false);
  /** Formulario de «Generar con IA» abierto. */
  const [gen, setGen] = useState(false);
  const here = ctx.chain[ctx.chain.length - 1]?.name ?? tr("el banco general");
  const [editing, setEditing] = useState<AiItem | null>(null);
  // las preguntas tipo test se piden en tandas de 20 (cada tanda es un uso), hasta 100 de una vez
  const BATCH = 20;
  const max = kind === "test" ? 100 : kind === "supuesto" ? 25 : 3;
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null);
  const min = kind === "supuesto" ? 5 : 1;
  const [source, setSource] = useState<"" | ItemSource>("");
  const bySource = useMemo(() => {
    const n = { oficial: 0, propia: 0, ia: 0 };
    for (const i of ctx.items) n[itemSource(i)]++;
    return n;
  }, [ctx.items]);
  const shown = ctx.items.filter((i) => (filter === "todo" || i.kind === filter) && (!source || itemSource(i) === source));

  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError("");
    setNotes([]);
    const total = Math.max(min, Math.min(count, max));
    // lo que ya hay en el banco de esta carpeta y lo que va saliendo: para que no se repita
    const avoid = ctx.items.filter((i) => i.kind === "test").map((i) => (i.payload as { enunciado?: string }).enunciado ?? "").filter(Boolean);
    const allNotes: string[] = [];
    let made = 0;
    let dropped = 0;
    try {
      for (let left = total; left > 0; ) {
        const n = kind === "test" ? Math.min(BATCH, left) : left;
        if (total > BATCH && kind === "test") setProgress({ done: made, total });
        const res = await ctx.call<{
          items: AiItem[];
          dropped: number;
          notes: string[];
        }>({
          action: "generate",
          material_ids: chosen.map((m) => m.id),
          kind,
          practical: what === "practica",
          count: n,
          options,
          difficulty,
          instructions,
          avoid: avoid.slice(-150),
        });
        left -= n;
        made += res.items.length;
        dropped += res.dropped ?? 0;
        for (const x of res.notes ?? []) if (!allNotes.includes(x)) allNotes.push(x);
        for (const i of res.items) avoid.push((i.payload as { enunciado?: string }).enunciado ?? "");
        // si el temario ya no da para más, no se sigue gastando usos
        if (res.items.length < Math.ceil(n / 2)) break;
      }
    } catch (err) {
      setError((made ? tr("Se han generado {n} preguntas antes del error.", { n: made }) + " " : "") + aiErrorMessage((err as Error).message));
    } finally {
      setNotes([
        ...allNotes,
        ...(made && made < total && kind === "test" ? [tr("Se han generado {n} de las {t} preguntas pedidas: el temario elegido no da para más sin repetirse.", { n: made, t: total })] : []),
        ...(dropped ? [tr("Se han descartado {n} preguntas mal formadas.", { n: dropped })] : []),
      ]);
      if (made) {
        setFilter(kind);
        setGen(false);
      }
      await ctx.reload().catch(() => undefined);
      setProgress(null);
      setBusy(false);
    }
  }
  async function remove(id: string) {
    try {
      await db.remove("ai_items", { id });
      await ctx.reload();
    } catch (e) {
      setError((e as Error).message);
    }
  }
  function download(csv = false) {
    const url = URL.createObjectURL(
      new Blob([csv ? itemsAsCsv(shown) : itemsAsText(shown)], { type: `${csv ? "text/csv" : "text/plain"};charset=utf-8` }),
    );
    const a = document.createElement("a");
    a.href = url;
    a.download = csv ? "korrige-preguntas.csv" : "korrige-preguntas.txt";
    a.click();
    URL.revokeObjectURL(url);
  }
  return (
    <div className="space-y-5">
      <section data-testid="bank-add">
        <h2 className="text-lg font-semibold">{tr("Añadir preguntas")}</h2>
        <p className="text-sm text-slate-600">{tr("Hay tres maneras. Las preguntas se guardan en «{donde}».", { donde: here })}</p>
        <div className="mt-3 grid gap-3 md:grid-cols-3">
          <button type="button" className="card p-4 text-left hover:border-brand-600" onClick={() => setOfficial(true)} data-testid="bank-add-official">
            <span className="block font-semibold text-ink">{tr("De un examen oficial")}</span>
            <span className="mt-1 block text-sm text-slate-600">{tr("Preguntas reales de convocatorias anteriores, con su respuesta. Un clic.")}</span>
          </button>
          <button type="button" className="card p-4 text-left hover:border-brand-600" onClick={() => setImporting(true)} data-testid="bank-import-open">
            <span className="block font-semibold text-ink">{tr("De vuestros tests")}</span>
            <span className="mt-1 block text-sm text-slate-600">{tr("Pegáis el texto o subís el PDF con sus respuestas y pasan al banco.")}</span>
          </button>
          <button type="button" className="card p-4 text-left hover:border-brand-600" onClick={() => setGen(true)} data-testid="bank-add-ai">
            <span className="block font-semibold text-ink">{tr("Nuevas, con IA")}</span>
            <span className="mt-1 block text-sm text-slate-600">{tr("Subís un tema o una norma y la IA redacta preguntas y casos, con su respuesta y su artículo.")}</span>
          </button>
        </div>
        <p className="mt-2 text-sm text-slate-600" data-testid="bank-temario">
          {temarios.length
            ? tr("Documentos de vuestro temario subidos: {n}.", { n: temarios.length })
            : tr("Todavía no habéis subido temario.")}{" "}
          {tr("Korrige trae los exámenes oficiales y los títulos de los temas; el contenido del temario lo subís vosotros y solo lo usa la IA para redactar y explicar preguntas. Los alumnos no lo ven.")}{" "}
          <button type="button" className="font-medium text-brand-700 underline" onClick={goMaterials} data-testid="bank-temario-open">
            {tr("Ver o subir temario")}
          </button>
        </p>
      </section>
      {gen && (
        <Modal title={tr("Generar preguntas con IA")} onClose={() => setGen(false)} wide>
          <p className="mb-3 text-sm text-slate-600">
            {tr("Se guardarán en «{donde}». Para que vayan a un tema concreto, cierra y entra antes en ese tema. Lo que genera la IA es un borrador: revísalo antes de usarlo.", { donde: here })}{" "}
            <button type="button" className="text-brand-800 underline" onClick={goMaterials}>
              {tr("Instrucciones y ejemplos de estilo")}
            </button>
          </p>
          {!temarios.length ? (
            <div className="space-y-3" data-testid="ai-generate-upload">
              <Notice>{tr("Primero hace falta el texto del que saldrán las preguntas: sube el tema o la norma en PDF o Word, o pega el texto.")}</Notice>
              <MaterialForm kind="temario" folderId={ctx.folderId} onSaved={ctx.reload} />
            </div>
          ) : (
      <form
        onSubmit={submit}
        className="space-y-4"
        data-testid="ai-generate-form"
      >
        <fieldset>
          <legend className="label">
            {tr("Temario que se usa ({n} de {total})", {
              n: chosen.length,
              total: temarios.length,
            })}
          </legend>
          <ul className="max-h-48 space-y-1 overflow-auto rounded-lg border border-slate-200 p-2 text-sm">
            {temarios.map((m) => (
              <li key={m.id}>
                <label className="flex items-start gap-2">
                  <input
                    type="checkbox"
                    className="mt-1"
                    checked={!skipped.includes(m.id)}
                    onChange={(e) =>
                      setSkipped((x) =>
                        e.target.checked
                          ? x.filter((id) => id !== m.id)
                          : [...x, m.id],
                      )
                    }
                  />
                  <span className="min-w-0 break-words">{m.title}</span>
                </label>
              </li>
            ))}
          </ul>
          <span
            className={`mt-1 block text-xs ${tooMuch ? "text-red-700" : "text-slate-500"}`}
          >
            {tooMuch
              ? tr(
                  "Demasiado texto para una sola vez ({n} de {max} caracteres): desmarca algún documento.",
                  {
                    n: chosenChars.toLocaleString(),
                    max: MAX_CONTEXT_CHARS.toLocaleString(),
                  },
                )
              : tr(
                  "Las instrucciones y los ejemplos de estilo guardados se aplican solos.",
                )}
          </span>
        </fieldset>
        <Field label={tr("Qué generar")}>
          <select
            className="input"
            value={what}
            onChange={(e) => {
              const w = e.target.value as What;
              setWhat(w);
              setCount(w === "caso" ? 1 : w === "supuesto" ? 15 : 10);
            }}
          >
            <option value="teorica">{tr("Preguntas tipo test teóricas")}</option>
            <option value="practica">
              {tr("Preguntas tipo test prácticas (mini-supuesto)")}
            </option>
            <option value="supuesto">
              {tr("Supuesto práctico tipo test")}
            </option>
            <option value="caso">{tr("Caso práctico de desarrollo")}</option>
          </select>
          <span className="mt-1 block text-xs text-slate-500">
            {what === "teorica"
              ? tr("Enunciado corto y directo que pide un dato del temario.")
              : what === "practica"
                ? tr(
                    "Cada pregunta plantea una situación breve y pide aplicar la norma.",
                  )
                : what === "supuesto"
                  ? tr(
                      "Un caso con varias situaciones y sus preguntas tipo test, como el segundo ejercicio oficial.",
                    )
                  : tr(
                      "El alumno redacta la respuesta y se corrige en «Corregir».",
                    )}
          </span>
        </Field>
        <div className="grid grid-cols-2 gap-3">
          <Field
            label={kind === "supuesto" ? tr("Preguntas") : tr("Cantidad")}
            hint={kind === "test" ? tr("Máximo {n}. Cada {b} preguntas gastan un uso y tardan unos dos minutos.", { n: max, b: BATCH }) : tr("Máximo {n}", { n: max })}
          >
            <input
              type="number"
              className="input"
              min={min}
              max={max}
              value={count}
              onChange={(e) => setCount(Number(e.target.value))}
              required
            />
          </Field>
          {kind !== "caso" && (
            <Field label={tr("Opciones")}>
              <select
                className="input"
                value={options}
                onChange={(e) => setOptions(Number(e.target.value))}
              >
                {[3, 4, 5].map((n) => (
                  <option key={n}>{n}</option>
                ))}
              </select>
            </Field>
          )}
        </div>
        <Field label={tr("Dificultad")}>
          <select
            className="input"
            value={difficulty}
            onChange={(e) => setDifficulty(e.target.value)}
          >
            <option value="facil">{tr("Fácil")}</option>
            <option value="media">{tr("Media")}</option>
            <option value="dificil">{tr("Difícil")}</option>
          </select>
        </Field>
        <Field
          label={tr("Indicaciones (opcional)")}
          hint={tr(
            "Solo para esta vez. Por ejemplo: «céntrate en los plazos» o «solo el capítulo II».",
          )}
        >
          <textarea
            className="input min-h-[4.5rem]"
            value={instructions}
            onChange={(e) => setInstructions(e.target.value)}
            maxLength={1000}
          />
        </Field>
        <button
          className="btn-primary w-full"
          disabled={busy || tooMuch || !chosen.length}
        >
          {busy ? (progress ? tr("Generando… {d} de {t}", { d: progress.done, t: progress.total }) : tr("Generando… puede tardar un minuto")) : tr("Generar")}
        </button>
        <ErrorBox error={error} />
        {notes.length > 0 && (
          <Notice tone="warn">
            <ul className="list-disc pl-4">
              {notes.map((n, i) => (
                <li key={i}>{n}</li>
              ))}
            </ul>
          </Notice>
        )}
      </form>
          )}
        </Modal>
      )}
      <section>
        {!gen && <ErrorBox error={error} />}
        {!gen && notes.length > 0 && (
          <div className="mb-3">
            <Notice tone="warn">
              <ul className="list-disc pl-4">
                {notes.map((n, i) => (
                  <li key={i}>{n}</li>
                ))}
              </ul>
            </Notice>
          </div>
        )}
        <div className="flex flex-wrap items-center gap-2">
          <h2 className="mr-auto text-lg font-semibold">
            {tr("Banco de preguntas ({n})", { n: shown.length })}
            <span className="ml-2 text-sm font-normal text-slate-500">{here}</span>
          </h2>
          <select
            className="input w-auto py-1.5"
            value={filter}
            onChange={(e) => setFilter(e.target.value as typeof filter)}
            aria-label={tr("Filtrar")}
          >
            <option value="todo">{tr("Todos los tipos")}</option>
            <option value="test">{tr("Preguntas tipo test")}</option>
            <option value="supuesto">{tr("Supuestos tipo test")}</option>
            <option value="caso">{tr("Casos prácticos")}</option>
          </select>
          <select className="input w-auto py-1.5" value={source} onChange={(e) => setSource(e.target.value as typeof source)} aria-label={tr("Procedencia")} data-testid="bank-source">
            <option value="">{tr("Cualquier procedencia")}</option>
            <option value="oficial">{tr("De exámenes oficiales ({n})", { n: bySource.oficial })}</option>
            <option value="propia">{tr("De vuestros tests ({n})", { n: bySource.propia })}</option>
            <option value="ia">{tr("Generadas con IA ({n})", { n: bySource.ia })}</option>
          </select>
          <ExplainButton
            call={ctx.call}
            items={shown}
            materialIds={tooMuch ? [] : chosen.map((m) => m.id)}
            onDone={ctx.reload}
            onMessage={(ok, err) => {
              setNotes(ok ? [ok] : []);
              setError(err);
            }}
          />
          <button
            className="btn btn-sm"
            disabled={!shown.length}
            onClick={async () => {
              await navigator.clipboard.writeText(itemsAsText(shown));
              setCopied(true);
              setTimeout(() => setCopied(false), 2000);
            }}
          >
            {copied ? tr("Copiado") : tr("Copiar todo")}
          </button>
          <button
            className="btn btn-sm"
            disabled={!shown.length}
            onClick={() => download()}
          >
            {tr("Descargar (.txt)")}
          </button>
          <button
            className="btn btn-sm"
            disabled={!shown.some((i) => i.kind !== "caso")}
            onClick={() => download(true)}
            title={tr("Una fila por pregunta, para abrir en Excel o importar en otra aula virtual.")}
            data-testid="bank-csv"
          >
            {tr("Descargar Excel (.csv)")}
          </button>
        </div>
        {busy && (
          <div className="mt-4">
            <Spinner label={tr("Leyendo el temario y redactando…")} />
          </div>
        )}
        {!shown.length && !busy && (
          <p className="mt-6 text-sm text-slate-500">
            {tr("Todavía no hay preguntas aquí. Añade las primeras con una de las tres opciones de arriba.")}
          </p>
        )}
        <ul className="mt-3 space-y-3">
          {shown.slice(0, visible).map((it, i) => (
            <li key={it.id} className="card p-4">
              <div className="mb-2 flex items-center justify-between gap-3">
                <span className="label-mono min-w-0 text-slate-500">
                  {it.folder_id && it.folder_id !== ctx.folderId && (
                    <span className="mr-2 rounded bg-brand-50 px-1.5 py-0.5 text-brand-800">
                      {ctx.folders.find((f) => f.id === it.folder_id)?.name}
                    </span>
                  )}
                  {it.topic || tr("Sin tema")}
                  {itemSource(it) === "ia" && <span className="ml-2 rounded bg-violet-50 px-1.5 py-0.5 text-violet-800">{tr("Generada con IA")}</span>}
                </span>
                <span className="flex shrink-0 gap-1">
                  <button className="btn-ghost btn-sm" onClick={() => setEditing(it)} data-testid="bank-edit-open">
                    {it.kind === "test" ? tr("Editar") : tr("Cambiar de tema")}
                  </button>
                  <button
                    className="btn-ghost btn-sm text-red-700"
                    onClick={() => void remove(it.id)}
                  >
                    {tr("Eliminar")}
                  </button>
                </span>
              </div>
              {it.kind === "test" ? (
                <QuestionCard n={i + 1} q={it.payload as CheckedQuestion} />
              ) : it.kind === "supuesto" ? (
                <SupuestoCard s={it.payload as SupuestoItem} />
              ) : (
                <CaseCard c={it.payload as CaseItem} />
              )}
            </li>
          ))}
        </ul>
        {shown.length > visible && (
          <button className="btn mt-3" onClick={() => setVisible((v) => v + 50)}>
            {tr("Ver más ({n} restantes)", { n: shown.length - visible })}
          </button>
        )}
        {editing && (
          <EditItem item={editing} folders={ctx.folders} rootId={ctx.chain[0]?.id ?? null} onClose={() => setEditing(null)} onSaved={ctx.reload} />
        )}
        {importing && (
          <ImportQuestions
            call={ctx.call}
            folderName={ctx.chain[ctx.chain.length - 1]?.name ?? tr("el banco general")}
            onClose={() => setImporting(false)}
            onDone={async () => {
              setFilter("test");
              await ctx.reload();
            }}
          />
        )}
        {official && (
          <OfficialExams
            folderId={ctx.folderId}
            folders={ctx.folders}
            items={ctx.items}
            onClose={() => setOfficial(false)}
            onAdded={ctx.reload}
          />
        )}
      </section>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Corregir
// ---------------------------------------------------------------------------

function GradingView({ g }: { g: AiGrading }) {
  const p = g.payload;
  const lv = level(Number(g.score));
  return (
    <div className="space-y-4 text-sm text-slate-700" data-testid="ai-grading">
      <div className="flex flex-wrap items-end gap-4">
        <p className="display text-5xl text-ink">
          {fmtNum(Number(g.score), 1)}{" "}
          <span className="text-base text-slate-500">/ 10</span>
        </p>
        <Tag lv={lv} />
        <p className="text-slate-500">
          {[g.student_label, g.group_label, g.topic]
            .filter(Boolean)
            .join(" · ")}
        </p>
      </div>
      <p className="text-[15px] leading-relaxed">{p.resumen}</p>
      {p.criterios.length > 0 && (
        <table className="w-full text-left text-sm">
          <thead>
            <tr className="border-b border-slate-300 text-xs uppercase tracking-wide text-slate-500">
              <th className="py-1.5 pr-3 font-medium">{tr("Criterio")}</th>
              <th className="py-1.5 pr-3 font-medium">{tr("Puntos")}</th>
              <th className="py-1.5 font-medium">{tr("Comentario")}</th>
            </tr>
          </thead>
          <tbody>
            {p.criterios.map((c, i) => (
              <tr key={i} className="border-b border-slate-200 align-top">
                <td className="py-2 pr-3 font-medium text-ink">{c.criterio}</td>
                <td className="whitespace-nowrap py-2 pr-3 tabular-nums">
                  {fmtNum(c.puntos, 1)} / {fmtNum(c.puntos_max, 1)}
                </td>
                <td className="py-2">{c.comentario}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {p.aciertos.length > 0 && (
        <div>
          <h4 className="font-semibold text-ink">{tr("Lo que está bien")}</h4>
          <ul className="mt-1 list-disc space-y-0.5 pl-5">
            {p.aciertos.map((a, i) => (
              <li key={i}>{a}</li>
            ))}
          </ul>
        </div>
      )}
      {p.errores.length > 0 && (
        <div>
          <h4 className="font-semibold text-ink">{tr("Errores")}</h4>
          <ul className="mt-1 space-y-2">
            {p.errores.map((e, i) => (
              <li key={i}>
                <span className="badge bg-red-100 text-red-800">
                  {errorLabel(e.tipo)}
                </span>{" "}
                {e.descripcion}
                {e.fundamento && (
                  <span className="text-slate-500"> ({e.fundamento})</span>
                )}
              </li>
            ))}
          </ul>
        </div>
      )}
      {p.recomendaciones.length > 0 && (
        <div>
          <h4 className="font-semibold text-ink">{tr("Qué repasar")}</h4>
          <ul className="mt-1 list-disc space-y-0.5 pl-5">
            {p.recomendaciones.map((a, i) => (
              <li key={i}>{a}</li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}

function Grade({ ctx }: { ctx: Ctx }) {
  const { db } = useSession();
  const cases = ctx.items.filter((i) => i.kind === "caso");
  const [itemId, setItemId] = useState(cases[0]?.id ?? "");
  const [caseText, setCaseText] = useState("");
  const [rubric, setRubric] = useState("");
  const [student, setStudent] = useState("");
  const [group, setGroup] = useState("");
  const [answer, setAnswer] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [open, setOpen] = useState<AiGrading | null>(null);

  async function onFile(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    setBusy(true);
    setError("");
    try {
      setAnswer(await extractText(file));
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }
  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError("");
    try {
      const res = await ctx.call<{ grading: AiGrading }>({
        action: "grade",
        item_id: itemId || null,
        case_text: itemId ? "" : caseText,
        rubric: itemId ? "" : rubric,
        answer,
        student_label: student,
        group_label: group,
      });
      setOpen(res.grading);
      setAnswer("");
      setStudent("");
      await ctx.reload();
    } catch (err) {
      setError(aiErrorMessage((err as Error).message));
    } finally {
      setBusy(false);
    }
  }
  async function remove(id: string) {
    if (!confirm(tr("¿Eliminar esta corrección?"))) return;
    try {
      await db.remove("ai_gradings", { id });
      await ctx.reload();
    } catch (e) {
      setError((e as Error).message);
    }
  }
  return (
    <div className="grid gap-4 lg:grid-cols-[26rem_minmax(0,1fr)]">
      <form
        onSubmit={submit}
        className="card h-fit space-y-4 p-5"
        data-testid="ai-grade-form"
      >
        <Field label={tr("Caso práctico")}>
          <select
            className="input"
            value={itemId}
            onChange={(e) => setItemId(e.target.value)}
          >
            {cases.map((c) => (
              <option key={c.id} value={c.id}>
                {(c.payload as CaseItem).titulo}
              </option>
            ))}
            <option value="">{tr("Otro caso (pegar el enunciado)")}</option>
          </select>
        </Field>
        {!itemId && (
          <>
            <Field
              label={tr("Enunciado del caso")}
              hint={tr("Si tienes la solución de referencia, pégala también.")}
            >
              <textarea
                className="input min-h-[7rem]"
                value={caseText}
                onChange={(e) => setCaseText(e.target.value)}
                required
                minLength={40}
                maxLength={20000}
              />
            </Field>
            <Field
              label={tr("Criterios de corrección (opcional)")}
              hint={tr("Si lo dejas vacío, se deducen del caso.")}
            >
              <textarea
                className="input min-h-[4.5rem]"
                value={rubric}
                onChange={(e) => setRubric(e.target.value)}
                maxLength={6000}
              />
            </Field>
          </>
        )}
        <div className="grid grid-cols-2 gap-3">
          <Field label={tr("Alumno (alias)")}>
            <input
              className="input"
              value={student}
              onChange={(e) => setStudent(e.target.value)}
              maxLength={80}
              placeholder={tr("Alumno 07")}
            />
          </Field>
          <Field label={tr("Grupo (opcional)")}>
            <input
              className="input"
              value={group}
              onChange={(e) => setGroup(e.target.value)}
              maxLength={80}
            />
          </Field>
        </div>
        <Field label={tr("Respuesta del alumno")}>
          <textarea
            className="input min-h-[12rem]"
            value={answer}
            onChange={(e) => setAnswer(e.target.value)}
            required
            minLength={20}
            maxLength={60000}
          />
        </Field>
        <div className="flex flex-wrap items-center gap-3">
          <button className="btn-primary" disabled={busy}>
            {busy ? tr("Corrigiendo… puede tardar un minuto") : tr("Corregir")}
          </button>
          <label className="btn cursor-pointer">
            {tr("Subir PDF o Word")}
            <input
              type="file"
              className="sr-only"
              accept=".pdf,.docx,.txt,application/pdf,text/plain"
              onChange={onFile}
              disabled={busy}
            />
          </label>
        </div>
        <p className="text-xs text-slate-500">
          {tr(
            "No pongas el nombre real del alumno ni datos que lo identifiquen: usa un alias. El texto se envía al modelo de IA para corregirlo.",
          )}
        </p>
        <ErrorBox error={error} />
      </form>
      <section>
        <h2 className="text-base font-semibold">
          {tr("Correcciones ({n})", { n: ctx.gradings.length })}
        </h2>
        {!ctx.gradings.length && (
          <p className="mt-6 text-sm text-slate-500">
            {tr("Todavía no hay ninguna corrección.")}
          </p>
        )}
        <ul className="mt-3 divide-y divide-slate-200 rounded-xl border border-slate-200 bg-white empty:hidden">
          {ctx.gradings.map((g) => (
            <li
              key={g.id}
              className="flex items-center gap-3 px-4 py-2.5 text-sm"
            >
              <Tag lv={level(Number(g.score))}>
                {fmtNum(Number(g.score), 1)}
              </Tag>
              <button
                className="min-w-0 flex-1 truncate text-left hover:underline"
                onClick={() => setOpen(g)}
              >
                <span className="font-medium text-ink">
                  {g.student_label || tr("Sin alias")}
                </span>{" "}
                <span className="text-slate-500">
                  · {g.case_title || g.topic}
                </span>
              </button>
              <span className="hidden text-xs text-slate-500 sm:inline">
                {fmtDate(g.created_at)}
              </span>
              <button
                className="btn-ghost btn-sm text-red-700"
                onClick={() => void remove(g.id)}
              >
                {tr("Eliminar")}
              </button>
            </li>
          ))}
        </ul>
      </section>
      {open && (
        <Modal
          title={tr("Corrección: {title}", {
            title: open.case_title || open.topic,
          })}
          onClose={() => setOpen(null)}
          wide
        >
          <GradingView g={open} />
        </Modal>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Resultados
// ---------------------------------------------------------------------------

function Kpi({
  lv,
  label,
  value,
  unit,
  hint,
}: {
  lv: Level;
  label: string;
  value: ReactNode;
  unit?: string;
  hint: string;
}) {
  return (
    <div className={`card min-w-0 border-t-4 px-4 py-3 ${TONE[lv].border}`}>
      <div className="label-mono text-slate-500">{label}</div>
      <div
        className={`display mt-1 text-ink ${typeof value === "string" && value.length > 8 ? "line-clamp-2 text-xl leading-tight" : "truncate text-4xl"}`}
      >
        {value}{" "}
        {unit && (
          <span className="text-sm font-normal text-slate-500">{unit}</span>
        )}
      </div>
      <div className="mt-1.5">
        <Tag lv={lv} />
      </div>
      <div className="mt-1 text-xs text-slate-500">{hint}</div>
    </div>
  );
}

function Results({ ctx, goGrade }: { ctx: Ctx; goGrade: () => void }) {
  const groups = useMemo(
    () =>
      [
        ...new Set(
          ctx.gradings.map((g) => g.group_label.trim()).filter(Boolean),
        ),
      ].sort(),
    [ctx.gradings],
  );
  const [group, setGroup] = useState("");
  const list = useMemo(
    () =>
      group
        ? ctx.gradings.filter((g) => g.group_label.trim() === group)
        : ctx.gradings,
    [ctx.gradings, group],
  );
  const s = useMemo(() => aiStats(list), [list]);
  if (!ctx.gradings.length) {
    return (
      <Empty
        title={tr("Todavía no hay resultados")}
        action={
          <button className="btn-primary" onClick={goGrade}>
            {tr("Ir a Corregir")}
          </button>
        }
      >
        {tr(
          "Aquí verás la nota media por tema, los tipos de error más frecuentes y los alumnos que necesitan refuerzo. Se calcula a partir de las correcciones.",
        )}
      </Empty>
    );
  }
  const worst = s.byTopic[0];
  const topError = s.byError[0];
  return (
    <div className="space-y-4" data-testid="ai-results">
      {groups.length > 0 && (
        <label className="flex items-center gap-2 text-sm">
          {tr("Grupo")}
          <select
            className="input w-auto py-1.5"
            value={group}
            onChange={(e) => setGroup(e.target.value)}
          >
            <option value="">{tr("Todos")}</option>
            {groups.map((g) => (
              <option key={g}>{g}</option>
            ))}
          </select>
        </label>
      )}
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <Kpi
          lv={level(s.avg)}
          label={tr("Nota media")}
          value={fmtNum(s.avg, 1)}
          unit="/ 10"
          hint={tr("{n} correcciones", { n: s.n })}
        />
        <Kpi
          lv={worst ? level(worst.avg) : "good"}
          label={tr("Tema con peor nota")}
          value={worst?.topic ?? "—"}
          hint={
            worst
              ? tr("Media de {avg} en {n} correcciones", {
                  avg: fmtNum(worst.avg, 1),
                  n: worst.n,
                })
              : ""
          }
        />
        <Kpi
          lv={
            s.students && s.below / s.students > 0.25
              ? "crit"
              : s.below
                ? "warn"
                : "good"
          }
          label={tr("Alumnos por debajo del 5")}
          value={s.below}
          unit={tr("de {n}", { n: s.students })}
          hint={tr("Según la media de sus correcciones")}
        />
        <Kpi
          lv={
            topError && topError.pct >= 30 ? "crit" : topError ? "warn" : "good"
          }
          label={tr("Error más frecuente")}
          value={topError ? `${Math.round(topError.pct)} %` : "—"}
          hint={
            topError ? errorLabel(topError.tipo) : tr("Sin errores registrados")
          }
        />
      </div>
      <div className="grid gap-4 lg:grid-cols-[1.4fr_1fr]">
        <section className="card min-w-0 p-5">
          <h2 className="text-base font-semibold">
            {tr("Nota media por tema")}
          </h2>
          <p className="text-xs text-slate-500">
            {tr("De peor a mejor. La línea discontinua marca el aprobado (5).")}
          </p>
          <ul className="mt-3 space-y-2">
            {s.byTopic.map((t) => {
              const lv = level(t.avg);
              return (
                <li
                  key={t.topic}
                  className="grid grid-cols-[minmax(0,7rem)_1fr_2.5rem] items-center gap-3 text-sm sm:grid-cols-[minmax(0,13rem)_1fr_3rem_6.5rem]"
                  title={tr("{n} correcciones", { n: t.n })}
                >
                  <span className="truncate text-ink">{t.topic}</span>
                  <span className="relative h-3 rounded-sm bg-slate-100">
                    <span
                      className={`block h-3 rounded-r ${TONE[lv].bar}`}
                      style={{ width: `${t.avg * 10}%` }}
                    />
                    <span className="absolute -bottom-1 -top-1 left-1/2 border-l border-dashed border-slate-400" />
                  </span>
                  <span className="text-right font-semibold tabular-nums text-ink">
                    {fmtNum(t.avg, 1)}
                  </span>
                  <span className="hidden sm:block">
                    <Tag lv={lv} />
                  </span>
                </li>
              );
            })}
          </ul>
        </section>
        <section className="card min-w-0 p-5">
          <h2 className="text-base font-semibold">{tr("Por qué fallan")}</h2>
          <p className="text-xs text-slate-500">
            {tr("Reparto de los {n} errores detectados por tipo.", {
              n: s.totalErrors,
            })}
          </p>
          {!s.byError.length && (
            <p className="mt-3 text-sm text-slate-500">
              {tr("Sin errores registrados")}
            </p>
          )}
          <ul className="mt-3 space-y-2">
            {s.byError.map((e) => (
              <li
                key={e.tipo}
                className="grid grid-cols-[minmax(0,9rem)_1fr_3rem] items-center sm:grid-cols-[minmax(0,12rem)_1fr_3rem] gap-3 text-sm"
              >
                <span className="truncate text-ink">{errorLabel(e.tipo)}</span>
                <span className="h-3 rounded-sm bg-slate-100">
                  <span
                    className="block h-3 rounded-r bg-brand-700"
                    style={{
                      width: `${(e.pct / (s.byError[0]?.pct || 1)) * 100}%`,
                    }}
                  />
                </span>
                <span className="text-right font-semibold tabular-nums text-ink">
                  {Math.round(e.pct)} %
                </span>
              </li>
            ))}
          </ul>
          {topError && worst && (
            <p className="mt-4 border-l-[3px] border-amber-600 bg-amber-50 px-3 py-2 text-sm text-amber-950">
              {trn(
                "<b>Dónde está la fricción:</b> el error más repetido es «{error}» y el tema con peor nota es «{topic}».",
                { error: errorLabel(topError.tipo), topic: worst.topic },
              )}
            </p>
          )}
        </section>
      </div>
      <section className="card min-w-0 p-5">
        <h2 className="text-base font-semibold">
          {tr("Alumnos que necesitan refuerzo")}
        </h2>
        <p className="text-xs text-slate-500">
          {tr(
            "Con media por debajo de 6,5, su tema más flojo y su error habitual.",
          )}
        </p>
        {!s.weak.length ? (
          <p className="mt-3 text-sm text-slate-500">
            {tr("Ningún alumno por debajo de 6,5.")}
          </p>
        ) : (
          <div className="overflow-x-auto">
            <table className="mt-3 w-full min-w-[34rem] text-left text-sm">
              <thead>
                <tr className="border-b border-slate-300 text-xs uppercase tracking-wide text-slate-500">
                  <th className="py-1.5 font-medium">{tr("Alumno")}</th>
                  <th className="py-1.5 font-medium">{tr("Media")}</th>
                  <th className="py-1.5 font-medium">{tr("Correcciones")}</th>
                  <th className="py-1.5 font-medium">{tr("Tema más flojo")}</th>
                  <th className="py-1.5 font-medium">{tr("Error habitual")}</th>
                </tr>
              </thead>
              <tbody>
                {s.weak.map((w) => (
                  <tr key={w.label} className="border-b border-slate-200">
                    <td className="py-2 font-medium text-ink">{w.label}</td>
                    <td className="py-2">
                      <Tag lv={level(w.avg)}>{fmtNum(w.avg, 1)}</Tag>
                    </td>
                    <td className="py-2 tabular-nums">{w.n}</td>
                    <td className="py-2 text-slate-600">{w.topic}</td>
                    <td className="py-2 text-slate-600">
                      {w.error ? errorLabel(w.error) : "—"}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Página
// ---------------------------------------------------------------------------

/** Dónde estás (organización › curso › tema › carpeta) y lo que cuelga de ahí. */
function FolderBar({ ctx, chips = true }: { ctx: Ctx; chips?: boolean }) {
  const { db, org } = useSession();
  const [form, setForm] = useState<{
    mode: "new" | "rename";
    name: string;
  } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const current = ctx.chain[ctx.chain.length - 1];
  const depth = ctx.chain.length;
  const children = ctx.folders
    .filter((f) => f.parent_id === ctx.folderId)
    .sort((a, b) => a.name.localeCompare(b.name, "es", { numeric: true }));
  const newLabel =
    depth === 0
      ? tr("Nuevo curso")
      : depth === 1
        ? tr("Nuevo tema")
        : tr("Nueva carpeta");
  const canNest = depth < 4;
  const count = (id: string) => {
    const sub = folderSubtree(ctx.folders, id);
    return ctx.items.filter((i) => i.folder_id && sub.has(i.folder_id)).length;
  };
  useEffect(() => {
    setForm(null);
    setError("");
  }, [ctx.folderId]);

  async function submit(e: FormEvent) {
    e.preventDefault();
    const name = form?.name.trim();
    if (!form || !name) return;
    setBusy(true);
    setError("");
    try {
      if (form.mode === "rename" && current)
        await db.update("ai_folders", { id: current.id }, { name });
      else {
        const [f] = await db.insert<AiFolder>("ai_folders", {
          org_id: org.id,
          parent_id: ctx.folderId,
          name,
        });
        await ctx.reload();
        setForm(null);
        ctx.open(f.id);
        return;
      }
      setForm(null);
      await ctx.reload();
    } catch (err) {
      const msg = (err as Error).message;
      setError(
        /duplicate|unique|23505/i.test(msg)
          ? tr("Ya hay otro elemento con ese nombre en este nivel.")
          : msg,
      );
    } finally {
      setBusy(false);
    }
  }
  async function remove() {
    if (!current) return;
    if (
      !confirm(
        tr(
          "¿Eliminar «{name}» con todo lo que cuelga de él? Se borran sus carpetas, materiales e instrucciones. Las preguntas y las correcciones se conservan en el nivel general.",
          { name: current.name },
        ),
      )
    )
      return;
    try {
      await db.remove("ai_folders", { id: current.id });
      ctx.open(current.parent_id);
      await ctx.reload();
    } catch (err) {
      setError((err as Error).message);
    }
  }
  return (
    <section className="card p-4" data-testid="ai-folders">
      <nav
        className="flex flex-wrap items-center gap-1 text-sm"
        aria-label={tr("Dónde estás")}
      >
        <button
          className={`rounded px-1.5 py-0.5 hover:bg-slate-100 ${current ? "text-brand-800" : "font-semibold text-ink"}`}
          onClick={() => ctx.open(null)}
        >
          {org.name}
        </button>
        {ctx.chain.map((f, i) => (
          <span key={f.id} className="flex items-center gap-1">
            <span className="text-slate-400" aria-hidden>
              ›
            </span>
            <button
              className={`rounded px-1.5 py-0.5 hover:bg-slate-100 ${i === depth - 1 ? "font-semibold text-ink" : "text-brand-800"}`}
              onClick={() => ctx.open(f.id)}
            >
              <span className="mr-1 text-xs font-normal text-slate-500">
                {levelName(i + 1)}
              </span>
              {f.name}
            </button>
          </span>
        ))}
        {ctx.admin && current && !form && (
          <span className="ml-auto flex gap-1">
            <button
              className="btn-ghost btn-sm"
              onClick={() => setForm({ mode: "rename", name: current.name })}
            >
              {tr("Renombrar")}
            </button>
            <button
              className="btn-ghost btn-sm text-red-700"
              onClick={() => void remove()}
            >
              {tr("Eliminar")}
            </button>
          </span>
        )}
      </nav>
      <div className={chips ? "mt-3 flex flex-wrap items-center gap-2" : "hidden"}>
        {children.map((f) => (
          <button
            key={f.id}
            className="rounded-full border border-slate-300 bg-white px-3 py-1 text-sm hover:border-brand-600 hover:text-brand-800"
            onClick={() => ctx.open(f.id)}
          >
            {f.name}{" "}
            <span className="text-xs text-slate-500">· {tr("{n} preguntas", { n: count(f.id) })}</span>
          </button>
        ))}
        {ctx.admin && canNest && !form && (
          <button
            className="rounded-full border border-dashed border-slate-400 px-3 py-1 text-sm text-slate-700 hover:border-brand-600 hover:text-brand-800"
            onClick={() => setForm({ mode: "new", name: "" })}
          >
            + {newLabel}
          </button>
        )}
        {!children.length && !form && (
          <span className="text-xs text-slate-500">
            {!canNest
              ? tr("Este es el último nivel.")
              : ctx.admin
                ? current
                  ? tr(
                      "Puedes dividir este nivel en partes, cada una con sus materiales e instrucciones.",
                    )
                  : tr(
                      "Crea un curso para empezar a organizar: dentro irán los temas y las carpetas.",
                    )
                : tr("Los administradores pueden crear cursos, temas y carpetas.")}
          </span>
        )}
      </div>
      {form && (
        <form
          onSubmit={submit}
          className="mt-3 flex flex-wrap items-center gap-2"
          data-testid="ai-folder-form"
        >
          <input
            className="input w-64"
            value={form.name}
            onChange={(e) => setForm({ ...form, name: e.target.value })}
            maxLength={80}
            required
            autoFocus
            aria-label={tr("Nombre")}
            placeholder={form.mode === "new" ? newLabel : tr("Nombre")}
          />
          <button className="btn-primary btn-sm" disabled={busy}>
            {form.mode === "new" ? tr("Crear") : tr("Guardar")}
          </button>
          <button
            type="button"
            className="btn btn-sm"
            onClick={() => setForm(null)}
          >
            {tr("Cancelar")}
          </button>
        </form>
      )}
      <div className="mt-2">
        <ErrorBox error={error} />
      </div>
    </section>
  );
}

const TUTORIAL_KEY = "korrige-ai-tutorial";

export default function AiPage() {
  const { db, org, user, role, aiOrgs } = useSession();
  const [params, setParams] = useSearchParams();
  const tab =
    (
      [
        "panel",
        "materiales",
        "generar",
        "examenes",
        "corregir",
        "resultados",
      ] as Tab[]
    ).find((t) => t === params.get("tab")) ?? "panel";
  const wanted = params.get("carpeta");
  /** Dentro de «Exámenes en línea»: abrir directamente el examen nuevo o la lista de alumnos. */
  const view = params.get("ver");
  const go = useCallback(
    (t: Tab, carpeta: string | null, ver?: string) =>
      setParams(
        { tab: t, ...(carpeta ? { carpeta } : {}), ...(ver ? { ver } : {}) },
        { replace: true },
      ),
    [setParams],
  );
  const setTab = (t: Tab) => go(t, wanted);
  const [data, setData] = useState<{
    materials: AiMaterial[];
    items: AiItem[];
    gradings: AiGrading[];
    folders: AiFolder[];
    orgInstructions: string;
  } | null>(null);
  const [quota, setQuota] = useState<AiQuota | null>(null);
  const [error, setError] = useState("");
  const seenKey = `${TUTORIAL_KEY}-${user.id}`;
  const [tutorial, setTutorial] = useState(() => {
    try {
      return !localStorage.getItem(seenKey);
    } catch {
      return false;
    }
  });
  const enabled = aiOrgs.includes(org.id);

  const reload = useCallback(async () => {
    try {
      const [materials, items, gradings, folders, settings, q] =
        await Promise.all([
        db.select<AiMaterial>(
          "ai_materials",
          { org_id: org.id },
          { order: "created_at", asc: false, columns: MATERIAL_COLUMNS },
        ),
        db.select<AiItem>(
          "ai_items",
          { org_id: org.id },
          { order: "created_at", asc: false, limit: 3000 },
        ),
        db.select<AiGrading>(
          "ai_gradings",
          { org_id: org.id },
          { order: "created_at", asc: false, limit: 500 },
        ),
        db.select<AiFolder>("ai_folders", { org_id: org.id }, { order: "name" }),
        db.select<{ instructions: string }>("ai_settings", { org_id: org.id }),
        db.rpc<AiQuota | null>("ai_quota", { p_org: org.id }).catch(() => null),
      ]);
      setData({
        materials,
        items,
        gradings,
        folders,
        orgInstructions: settings[0]?.instructions ?? "",
      });
      setQuota(q);
      setError("");
    } catch (e) {
      setError((e as Error).message);
    }
  }, [db, org.id]);
  useEffect(() => {
    if (enabled) void reload();
  }, [enabled, reload]);

  const ctx = useMemo<Ctx | null>(() => {
    if (!data) return null;
    const full = folderChain(data.folders, wanted);
    // solo «Preguntas» (y su temario) se mira tema a tema; exámenes, alumnos e inicio son del curso entero
    const chain = tab === "generar" || tab === "materiales" ? full : full.slice(0, 1);
    const folderId = chain.length ? chain[chain.length - 1].id : null;
    const sub = folderSubtree(data.folders, folderId);
    const inScope = (f: string | null) => !folderId || (!!f && sub.has(f));
    return {
      ...data,
      items: data.items.filter((i) => inScope(i.folder_id)),
      gradings: data.gradings.filter((g) => inScope(g.folder_id)),
      folderId,
      chain,
      admin: role === "admin",
      inScope,
      open: (id) => go(tab, id),
      reload,
      call: async <T,>(body: Record<string, unknown>) => {
        const res = await db.invoke<T & { ok: boolean; error?: string }>("ai", {
          ...body,
          org_id: org.id,
          folder_id: folderId,
        });
        if (!res?.ok) throw new Error(res?.error ?? "ai_failed");
        return res;
      },
    };
  }, [data, reload, db, org.id, wanted, role, go, tab]);

  if (!enabled) return <Navigate to="/app" replace />;
  const closeTutorial = () => {
    setTutorial(false);
    try {
      localStorage.setItem(seenKey, "1");
    } catch {
      /* sin almacenamiento */
    }
  };
  const course = ctx?.chain[0] ?? null;
  // Un curso tiene tres cosas: preguntas, exámenes y alumnos. Son sus pestañas, siempre a la vista.
  type Main = "inicio" | "preguntas" | "examenes" | "alumnos";
  const main: Main = tab === "panel" ? "inicio" : tab === "generar" || tab === "materiales" ? "preguntas" : tab === "examenes" && view === "alumnos" ? "alumnos" : "examenes";
  const goMain = (m: Main) => {
    if (!course) return;
    if (m === "inicio") go("panel", course.id);
    else if (m === "preguntas") go("generar", course.id);
    else if (m === "examenes") go("examenes", course.id);
    else go("examenes", course.id, "alumnos");
  };
  const mains: [Main, string][] = [
    ["inicio", tr("Inicio")],
    ["preguntas", tr("Preguntas")],
    ["examenes", tr("Exámenes")],
    ["alumnos", tr("Alumnos")],
  ];
  // pantallas secundarias: cuelgan de una pestaña y vuelven a ella
  const sub: Partial<Record<Tab, { title: string; back: string; to: Main }>> = {
    materiales: { title: tr("Temario e instrucciones"), back: tr("Preguntas"), to: "preguntas" },
    corregir: { title: tr("Corregir un caso práctico suelto"), back: tr("Exámenes"), to: "examenes" },
    resultados: { title: tr("Errores frecuentes en los casos prácticos"), back: tr("Exámenes"), to: "examenes" },
  };

  return (
    <div>
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div className="min-w-0">
          {course ? (
            <>
              <button className="text-sm text-brand-800 hover:underline" onClick={() => go("panel", null)} data-testid="ai-all-courses">
                ← {tr("Todos los cursos")}
              </button>
              <h1 className="mt-1 break-words text-2xl font-semibold" data-testid="ai-course-title">
                {course.name}
              </h1>
            </>
          ) : (
            <>
              <h1 className="text-2xl font-semibold">
                {tr("Cursos")}{" "}
                <span className="badge ml-1 bg-brand-50 align-middle text-brand-800">{tr("Versión de prueba")}</span>
              </h1>
              <p className="mt-1 text-sm text-slate-600">{tr("Un curso por cada oposición que preparáis. Cada curso tiene sus preguntas, sus exámenes y sus alumnos.")}</p>
            </>
          )}
        </div>
        <div className="flex items-center gap-3 text-sm text-slate-500">
          {quota && (
            <span title={tr("Generar, explicar o corregir con IA gasta usos. Se renuevan cada día.")}>
              {tr("Usos de IA hoy: {used} de {limit}", {
                used: quota.used,
                limit: quota.limit,
              })}
            </span>
          )}
          <button className="btn btn-sm" onClick={() => setTutorial(true)}>
            {tr("Ver el tutorial")}
          </button>
        </div>
      </div>
      {course && (
        <div className="mt-4 flex flex-wrap gap-1 border-b border-slate-200" role="tablist" data-testid="ai-tabs">
          {mains.map(([m, label]) => (
            <button key={m} role="tab" aria-selected={main === m} className={`-mb-px border-b-2 px-4 py-2 text-sm font-medium ${main === m ? "border-brand-700 text-brand-800" : "border-transparent text-slate-600 hover:text-ink"}`} onClick={() => goMain(m)} data-testid={`ai-tab-${m}`}>
              {label}
            </button>
          ))}
        </div>
      )}
      {sub[tab] && (
        <div className="mt-5 flex flex-wrap items-center gap-3" data-testid="ai-section">
          <button className="btn btn-sm" onClick={() => (course ? (sub[tab]!.to === "preguntas" ? go("generar", wanted) : goMain(sub[tab]!.to)) : go("panel", null))}>
            ← {course ? sub[tab]!.back : tr("Cursos")}
          </button>
          <h2 className="text-lg font-semibold">{sub[tab]!.title}</h2>
        </div>
      )}
      {ctx && course && (tab === "generar" || tab === "materiales") && (
        <details className="mt-4" open={ctx.chain.length > 1} data-testid="ai-topics">
          <summary className="cursor-pointer text-sm font-medium text-slate-700">
            {ctx.chain.length > 1 ? tr("Estás viendo un tema del curso") : tr("Temas del curso ({n})", { n: ctx.folders.filter((f) => f.parent_id === course.id).length })}
            <span className="ml-2 font-normal text-slate-500">{tr("Entra en un tema para ver o añadir solo sus preguntas; añade, renombra o borra temas.")}</span>
          </summary>
          <div className="mt-2 space-y-2">
            {ctx.chain.length > 1 && (
              <button className="btn btn-sm" onClick={() => go("generar", course.id)} data-testid="ai-topics-all">
                ← {tr("Todas las preguntas del curso")}
              </button>
            )}
            <FolderBar ctx={ctx} />
          </div>
        </details>
      )}
      <div className="mt-4 space-y-4">
        {tab === "corregir" && (
          <Notice>
            {tr(
              "Lo que genera la IA es un borrador: revísalo antes de dárselo a los alumnos. Las citas marcadas en verde se han localizado literalmente en vuestro temario.",
            )}
          </Notice>
        )}
        <ErrorBox error={error} onRetry={reload} />
        {!ctx ? (
          !error && <Spinner />
        ) : tab === "panel" ? (
          <Panel
            manage={course ? <FolderBar ctx={ctx} chips={false} /> : null}
            key={ctx.folderId}
            folders={ctx.folders}
            chain={ctx.chain}
            folderId={ctx.folderId}
            materials={ctx.materials}
            items={ctx.items}
            gradings={ctx.gradings}
            admin={ctx.admin}
            open={ctx.open}
            reload={ctx.reload}
            go={(to: PanelTarget) =>
              to === "examen-nuevo"
                ? go("examenes", ctx.folderId, "nuevo")
                : to === "simulacro"
                  ? go("examenes", ctx.folderId, "simulacro")
                : to === "alumnos"
                  ? go("examenes", ctx.folderId, "alumnos")
                  : go(to, ctx.folderId)
            }
          />
        ) : tab === "materiales" ? (
          <Materials key={ctx.folderId} ctx={ctx} />
        ) : tab === "generar" ? (
          <Generate
            key={ctx.folderId}
            ctx={ctx}
            goMaterials={() => setTab("materiales")}
          />
        ) : tab === "examenes" ? (
          <Quizzes
            key={`${ctx.folderId}-${view}`}
            items={ctx.items}
            folderId={ctx.folderId}
            folders={ctx.folders}
            course={ctx.chain[0] ? { id: ctx.chain[0].id, name: ctx.chain[0].name } : null}
            initial={view === "nuevo" || view === "alumnos" || view === "simulacro" ? view : null}
            footer={
              <p className="text-sm text-slate-600">
                {tr("Casos prácticos:")}{" "}
                <button className="text-brand-800 underline" onClick={() => setTab("corregir")}>
                  {tr("corregir un caso suelto")}
                </button>{" "}
                ·{" "}
                <button className="text-brand-800 underline" onClick={() => setTab("resultados")}>
                  {tr("errores frecuentes del grupo")}
                </button>
              </p>
            }
            onFolderChanged={ctx.reload}
            inScope={ctx.inScope}
          />
        ) : tab === "corregir" ? (
          <Grade key={ctx.folderId} ctx={ctx} />
        ) : (
          <Results
            key={ctx.folderId}
            ctx={ctx}
            goGrade={() => setTab("corregir")}
          />
        )}
      </div>
      {tutorial && <AiTutorial onClose={closeTutorial} />}
    </div>
  );
}
