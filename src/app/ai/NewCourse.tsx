/**
 * Crear un curso: desde el catálogo de programas oficiales de oposiciones, pegando el programa
 * de cualquier otra convocatoria (o el índice de cualquier otro examen tipo test), o en blanco.
 * El curso se crea con sus temas ya montados; cada tema recuerda sus epígrafes oficiales.
 */
import { FormEvent, useEffect, useMemo, useState } from "react";
import { ErrorBox, Field, Modal, Notice, Spinner } from "../../components/ui";
import { appLocale, tr } from "../../i18n/app";
import { AiFolder } from "../../lib/ai";
import { CatalogEntry, FolderPlan, Program, ProgramSection, countTopics, entryBody, fetchCatalog, fetchProgram, parseProgram, planFolders, searchCatalog } from "../../lib/catalog";
import { useSession } from "../AuthContext";

type Mode = "catalogo" | "otros" | "pegar";

/**
 * Idioma con el que nace el curso: catalán si el programa está en catalán (los de la Generalitat) o
 * si el profesor usa la aplicación en catalán; inglés si la usa en inglés; si no, sin fijar.
 */
export function courseLang(sections: ProgramSection[], locale: string = appLocale()): "ca" | "en" | null {
  const text = sections.flatMap((s) => [s.name, ...s.topics.map((t) => t.text)]).join(" ").toLowerCase();
  const count = (re: RegExp) => (text.match(re) ?? []).length;
  const ca = count(/(^|[\s(«])(i|els|les|amb|dels|què|d'|l')(?=[\s\wàèéíòóú])/g);
  const es = count(/(^|[\s(«])(y|los|las|con|del|qué|el)(?=\s)/g);
  if (ca > 3 && ca > es) return "ca";
  return locale === "ca" || locale === "en" ? locale : null;
}

export default function NewCourse({ onClose, onCreated }: { onClose: () => void; onCreated: (courseId: string) => Promise<void> | void }) {
  const { db, org } = useSession();
  const [mode, setMode] = useState<Mode>("catalogo");
  const [entries, setEntries] = useState<CatalogEntry[] | null>(null);
  const [query, setQuery] = useState("");
  const [group, setGroup] = useState("");
  /** Programa elegido (del catálogo o de una plantilla), a punto de crearse. */
  const [program, setProgram] = useState<Program | null>(null);
  const [skipped, setSkipped] = useState<number[]>([]);
  const [name, setName] = useState("");
  const [pasted, setPasted] = useState("");
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");

  useEffect(() => {
    fetchCatalog()
      .then(setEntries)
      .catch(() => setError(tr("No se ha podido cargar el catálogo. Vuelve a intentarlo en un momento.")));
  }, []);
  const groups = useMemo(() => [...new Set((entries ?? []).map((e) => e.group))].sort(), [entries]);
  const found = useMemo(() => searchCatalog(entries ?? [], query, group), [entries, query, group]);
  const pastedTopics = useMemo(() => parseProgram(pasted), [pasted]);

  async function choose(e: CatalogEntry) {
    setBusy(tr("Cargando el programa…"));
    setError("");
    try {
      const p = await fetchProgram(e.id);
      setProgram(p);
      setSkipped([]);
      setName(`${e.title}${e.part && !/comuna i|general i/i.test(e.part) ? ` · ${e.part}` : ""}`.slice(0, 80));
    } catch {
      setError(tr("No se ha podido cargar el catálogo. Vuelve a intentarlo en un momento."));
    } finally {
      setBusy("");
    }
  }

  /** Crea el curso y, debajo, sus partes y temas. */
  async function create(courseName: string, sections: ProgramSection[], extra: { instructions?: string; options?: number; exam?: Program["exam"] } = {}) {
    setBusy(tr("Creando el curso…"));
    setError("");
    try {
      const [course] = await db.insert<AiFolder>("ai_folders", { org_id: org.id, parent_id: null, name: courseName.trim().slice(0, 80), instructions: extra.instructions ?? "", n_options: extra.options ?? null, exam_format: extra.exam ?? null, lang: courseLang(sections) });
      const addAll = async (parent: string, plan: FolderPlan[]) => {
        if (!plan.length) return;
        const rows = await db.insert<AiFolder>("ai_folders", plan.map((f) => ({ org_id: org.id, parent_id: parent, name: f.name, instructions: f.instructions })));
        for (const f of plan) {
          const row = rows.find((r) => r.name === f.name);
          if (row && f.children.length) await addAll(row.id, f.children);
        }
      };
      const plan = planFolders(sections);
      if (plan.length) setBusy(tr("Creando {n} temas…", { n: countTopics(sections) }));
      await addAll(course.id, plan);
      await onCreated(course.id);
    } catch (err) {
      const msg = (err as Error).message;
      setError(/duplicate|unique|23505/i.test(msg) ? tr("Ya hay un curso con ese nombre.") : msg);
      setBusy("");
    }
  }

  const tabs: [Mode, string][] = [
    ["catalogo", tr("Oposiciones (catálogo)")],
    ["pegar", tr("Pegar un programa")],
    ["otros", tr("Curso en blanco")],
  ];
  const chosen = program ? program.sections.filter((_, i) => !skipped.includes(i)) : [];
  return (
    <Modal title={tr("Nuevo curso")} onClose={onClose} wide>
      <div data-testid="new-course">
        {!program && (
          <div className="mb-4 flex flex-wrap gap-1 border-b border-slate-200" role="tablist">
            {tabs.map(([m, label]) => (
              <button key={m} role="tab" aria-selected={mode === m} className={`-mb-px border-b-2 px-3 py-2 text-sm font-medium ${mode === m ? "border-brand-700 text-brand-800" : "border-transparent text-slate-600 hover:text-ink"}`} onClick={() => setMode(m)}>
                {label}
              </button>
            ))}
          </div>
        )}
        <ErrorBox error={error} />
        {busy ? (
          <Spinner label={busy} />
        ) : program ? (
          <form
            className="space-y-4"
            onSubmit={(e: FormEvent) => {
              e.preventDefault();
              void create(name, chosen, { instructions: program.instructions, options: program.options, exam: program.exam });
            }}
          >
            <Field label={tr("Nombre del curso")}>
              <input className="input" value={name} onChange={(e) => setName(e.target.value)} maxLength={80} required autoFocus />
            </Field>
            {program.sections.length > 1 ? (
              <fieldset>
                <legend className="label">{tr("Partes del programa que preparáis")}</legend>
                <ul className="space-y-1 text-sm">
                  {program.sections.map((s, i) => (
                    <li key={i}>
                      <label className="flex items-start gap-2">
                        <input type="checkbox" className="mt-1" checked={!skipped.includes(i)} onChange={(e) => setSkipped((x) => (e.target.checked ? x.filter((k) => k !== i) : [...x, i]))} />
                        <span>
                          {s.name || tr("Parte {n}", { n: i + 1 })} <span className="text-xs text-slate-500">({tr("{n} temas", { n: s.topics.length })})</span>
                        </span>
                      </label>
                    </li>
                  ))}
                </ul>
              </fieldset>
            ) : null}
            <div>
              <p className="label">{tr("Se crearán {n} temas", { n: countTopics(chosen) })}</p>
              <ol className="max-h-56 space-y-1 overflow-auto rounded-lg border border-slate-200 p-3 text-sm text-slate-700">
                {planFolders(chosen)
                  .flatMap((f) => (f.children.length ? [{ ...f, head: true }, ...f.children.map((c) => ({ ...c, head: false }))] : [{ ...f, head: false }]))
                  .map((f, i) => (
                    <li key={i} className={f.head ? "pt-1 font-semibold text-ink" : ""}>
                      {f.name}
                    </li>
                  ))}
              </ol>
            </div>
            <Notice>
              {program.resolution
                ? tr("Cada tema guarda sus epígrafes oficiales, para que las preguntas los cubran. El contenido (la ley o los apuntes) lo subís después en cada tema.")
                : tr("El curso guarda el formato de las preguntas. El contenido de cada tema lo subís después.")}
            </Notice>
            {program.resolution && <p className="text-xs text-slate-500">{program.resolution}</p>}
            <div className="flex gap-2">
              <button className="btn-primary" disabled={!name.trim() || !countTopics(chosen)}>
                {tr("Crear curso")}
              </button>
              <button type="button" className="btn" onClick={() => setProgram(null)}>
                {tr("Volver")}
              </button>
            </div>
          </form>
        ) : mode === "catalogo" ? (
          <div className="space-y-3">
            <p className="text-sm text-slate-600">{tr("Programas oficiales de oposiciones: Generalitat de Catalunya, Mossos, Bombers, Administración del Estado, Justicia, Hacienda, Seguridad Social, Policía Nacional y Guardia Civil. Elige el vuestro y el curso se crea con todos sus temas.")}</p>
            <div className="flex flex-wrap gap-2">
              <input className="input min-w-0 flex-1" value={query} onChange={(e) => setQuery(e.target.value)} placeholder={tr("Buscar: mossos, auxiliar, justicia, policía, infermeria…")} aria-label={tr("Buscar")} autoFocus />
              <select className="input w-auto" value={group} onChange={(e) => setGroup(e.target.value)} aria-label={tr("Grupo")}>
                <option value="">{tr("Todos los grupos")}</option>
                {groups.map((g) => (
                  <option key={g}>{g}</option>
                ))}
              </select>
            </div>
            {!entries ? (
              !error && <Spinner />
            ) : (
              <>
                <p className="text-xs text-slate-500">{tr("{n} programas", { n: found.length })}</p>
                <ul className="max-h-80 divide-y divide-slate-100 overflow-auto rounded-lg border border-slate-200">
                  {found.slice(0, 120).map((e) => (
                    <li key={e.id}>
                      <button className="flex w-full items-baseline justify-between gap-3 px-3 py-2 text-left text-sm hover:bg-brand-50" onClick={() => void choose(e)}>
                        <span className="min-w-0">
                          <span className="font-medium text-ink">{e.title}</span>
                          <span className="block text-xs text-slate-500">
                            {entryBody(e)} · {e.part} · {e.group} · {e.year}
                          </span>
                        </span>
                        <span className="shrink-0 text-xs text-slate-500">{tr("{n} temas", { n: e.topics })}</span>
                      </button>
                    </li>
                  ))}
                </ul>
                {!found.length && <p className="text-sm text-slate-500">{tr("No hay ningún programa con esa búsqueda. Si vuestra oposición no está, pega su programa en la pestaña «Pegar un programa».")}</p>}
              </>
            )}
          </div>
        ) : mode === "otros" ? (
          <form
            className="max-w-md space-y-3"
            onSubmit={(e) => {
              e.preventDefault();
              if (name.trim()) void create(name, []);
            }}
          >
            <p className="text-sm text-slate-600">{tr("Un curso vacío, para cualquier examen tipo test. Los temas los creas tú después.")}</p>
            <Field label={tr("Nombre del curso")}>
              <input className="input" value={name} onChange={(e) => setName(e.target.value)} maxLength={80} required autoFocus />
            </Field>
            <button className="btn-primary" disabled={!name.trim()}>
              {tr("Crear curso")}
            </button>
          </form>
        ) : (
          <form
            className="space-y-3"
            onSubmit={(e) => {
              e.preventDefault();
              if (name.trim() && pastedTopics.length) void create(name, [{ name: "", topics: pastedTopics }]);
            }}
          >
            <p className="text-sm text-slate-600">{tr("Para cualquier oposición o examen que no esté en el catálogo: copia el programa de la convocatoria o el índice de temas y pégalo aquí. Cada tema tiene que empezar por «Tema 1», «Tema 2»… o por «1.», «2.»…")}</p>
            <Field label={tr("Nombre del curso")}>
              <input className="input" value={name} onChange={(e) => setName(e.target.value)} maxLength={80} required placeholder={tr("Policía local 2027")} />
            </Field>
            <Field label={tr("Programa")} hint={pasted ? tr("{n} temas detectados", { n: pastedTopics.length }) : undefined}>
              <textarea className="input min-h-[12rem] font-mono text-xs" value={pasted} onChange={(e) => setPasted(e.target.value)} placeholder={"Tema 1. La Constitució espanyola de 1978: estructura i contingut…\nTema 2. L’Estatut d’autonomia de Catalunya…"} />
            </Field>
            <button className="btn-primary" disabled={!name.trim() || !pastedTopics.length}>
              {tr("Crear curso con {n} temas", { n: pastedTopics.length })}
            </button>
          </form>
        )}
      </div>
    </Modal>
  );
}
