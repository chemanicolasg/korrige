/** Banco de exámenes oficiales: se busca uno y se añade, con sus respuestas, al banco de la carpeta abierta. */
import { useEffect, useMemo, useState } from "react";
import { ErrorBox, Modal, Notice, Spinner } from "../../components/ui";
import { tr } from "../../i18n/app";
import { AiFolder, AiItem, aiErrorMessage, leafTopics } from "../../lib/ai";
import { OfficialEntry, fetchOfficialExam, fetchOfficialIndex, importedIds, officialToItems, searchOfficial } from "../../lib/official";
import { chunk } from "../../lib/db";
import { useSession } from "../AuthContext";

/** Reparte preguntas tipo test del banco entre los temas de la carpeta, de 100 en 100. Devuelve cuántas ha colocado. */
export async function classifyItems(invoke: (body: Record<string, unknown>) => Promise<{ ok: boolean; error?: string; moved?: number }>, ids: string[]): Promise<number> {
  let moved = 0;
  for (const part of chunk(ids, 100)) {
    const r = await invoke({ action: "classify", item_ids: part });
    if (!r?.ok) throw new Error(aiErrorMessage(r?.error ?? "ai_failed"));
    moved += r.moved ?? 0;
  }
  return moved;
}

export default function OfficialExams({ folderId, folders, items, onClose, onAdded }: { folderId: string | null; folders: AiFolder[]; items: AiItem[]; onClose: () => void; onAdded: () => Promise<void> }) {
  const { db, org } = useSession();
  const [entries, setEntries] = useState<OfficialEntry[] | null>(null);
  const [query, setQuery] = useState("");
  const [group, setGroup] = useState("");
  const [year, setYear] = useState("");
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const [added, setAdded] = useState<string[]>([]);
  const [note, setNote] = useState("");
  // con temas en el curso, las preguntas se pueden repartir entre ellos con IA
  const hasTopics = !!folderId && leafTopics(folders, folderId).length >= 2;
  const [sort, setSort] = useState(true);
  const [suggested, setSuggested] = useState("");

  useEffect(() => {
    fetchOfficialIndex()
      .then((all) => {
        setEntries(all);
        // de entrada, los del cuerpo del curso: «Cos administratiu · Administrativa» → «Cos administratiu»
        let top = folders.find((f) => f.id === folderId);
        while (top?.parent_id) top = folders.find((f) => f.id === top!.parent_id);
        const guess = (top?.name ?? "").split("·")[0].trim();
        if (guess && searchOfficial(all, guess).length) {
          setQuery(guess);
          setSuggested(guess);
        }
      })
      .catch(() => setError(tr("No se ha podido cargar el banco de exámenes oficiales. Vuelve a intentarlo en un momento.")));
  }, []);
  const groups = useMemo(() => [...new Set((entries ?? []).map((e) => e.group))].sort(), [entries]);
  const years = useMemo(() => [...new Set((entries ?? []).map((e) => e.year))].sort().reverse(), [entries]);
  const found = useMemo(() => searchOfficial(entries ?? [], query, group, year), [entries, query, group, year]);
  const have = useMemo(() => new Set([...importedIds(items), ...added]), [items, added]);

  async function add(e: OfficialEntry) {
    setBusy(e.id);
    setError("");
    try {
      const exam = await fetchOfficialExam(e.id);
      const rows = officialToItems(exam).map((r) => ({ org_id: org.id, folder_id: folderId, ...r }));
      const saved: AiItem[] = [];
      for (const part of chunk(rows, 100)) saved.push(...(await db.insert<AiItem>("ai_items", part)));
      setAdded((x) => [...x, e.id]);
      // el banco de detrás se pone al día ya: el reparto por temas tarda un minuto
      await onAdded();
      const tests = saved.filter((i) => i.kind === "test").map((i) => i.id);
      if (hasTopics && sort && tests.length) {
        setBusy(`${e.id}:sort`);
        try {
          const moved = await classifyItems((body) => db.invoke("ai", { ...body, org_id: org.id, folder_id: folderId }), tests);
          await onAdded();
          setNote(tr("Añadido: {n} preguntas, {m} repartidas por temas. Las demás quedan en el curso, sin tema.", { n: tests.length, m: moved }));
        } catch (err) {
          // el examen ya está en el banco: solo ha fallado el reparto
          setError(tr("El examen está añadido, pero no se han podido repartir las preguntas por temas: {motivo}", { motivo: (err as Error).message }));
        }
      }
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy("");
    }
  }
  return (
    <Modal title={tr("Exámenes oficiales")} onClose={onClose} wide>
      <div className="space-y-3" data-testid="official-exams">
        <p className="text-sm text-slate-600">{tr("Exámenes reales de las oposiciones de la Generalitat de Catalunya y de Mossos d’Esquadra, con la respuesta de su plantilla de corrección. Añade los que quieras al banco de este curso y úsalos en tus exámenes en línea, enteros o eligiendo preguntas al azar.")}</p>
        <div className="flex flex-wrap gap-2">
          <input className="input min-w-0 flex-1" value={query} onChange={(e) => setQuery(e.target.value)} placeholder={tr("Buscar: mossos, auxiliar, administratiu, infermeria, supòsit…")} aria-label={tr("Buscar")} autoFocus />
          <select className="input w-auto" value={group} onChange={(e) => setGroup(e.target.value)} aria-label={tr("Grupo")}>
            <option value="">{tr("Todos los grupos")}</option>
            {groups.map((g) => (
              <option key={g}>{g}</option>
            ))}
          </select>
          <select className="input w-auto" value={year} onChange={(e) => setYear(e.target.value)} aria-label={tr("Año")}>
            <option value="">{tr("Todos los años")}</option>
            {years.map((y) => (
              <option key={y}>{y}</option>
            ))}
          </select>
        </div>
        {hasTopics && (
          <label className="flex items-start gap-2 text-sm">
            <input type="checkbox" className="mt-1" checked={sort} onChange={(e) => setSort(e.target.checked)} />
            <span>
              {tr("Repartir las preguntas tipo test entre los temas del curso con IA")}
              <span className="block text-xs text-slate-500">{tr("Cada pregunta se coloca en su tema, para poder pedirlas al azar por tema. Gasta un uso por examen y tarda alrededor de un minuto. Los supuestos no se reparten.")}</span>
            </span>
          </label>
        )}
        <ErrorBox error={error} />
        {note && <Notice tone="ok">{note}</Notice>}
        {!entries ? (
          !error && <Spinner />
        ) : (
          <>
            <p className="text-xs text-slate-500" data-testid="official-count">
              {tr("{n} exámenes", { n: found.length })}
              {suggested && query === suggested && (
                <>
                  {" · "}
                  {tr("Se muestran los de la oposición de este curso.")}{" "}
                  <button type="button" className="font-medium text-brand-700 underline" onClick={() => setQuery("")} data-testid="official-all">
                    {tr("Ver todos")}
                  </button>
                </>
              )}
            </p>
            <ul className="max-h-[26rem] divide-y divide-slate-100 overflow-auto rounded-lg border border-slate-200">
              {found.slice(0, 150).map((e) => (
                <li key={e.id} className="flex items-center justify-between gap-3 px-3 py-2 text-sm">
                  <span className="min-w-0">
                    <span className="font-medium text-ink">{e.title}</span>
                    <span className="block text-xs text-slate-500">
                      {e.kind} · {e.group} · {e.year} · {e.shift} · {tr("{n} preguntas", { n: e.questions })}
                    </span>
                  </span>
                  {busy === `${e.id}:sort` ? (
                    <span className="badge shrink-0 bg-amber-100 text-amber-800" data-testid="official-sorting">{tr("Repartiendo por temas…")}</span>
                  ) : have.has(e.id) ? (
                    <span className="badge shrink-0 bg-emerald-100 text-emerald-800">✓ {tr("En el banco")}</span>
                  ) : (
                    <button className="btn btn-sm shrink-0" disabled={!!busy} onClick={() => void add(e)}>
                      {busy === e.id ? tr("Añadiendo…") : tr("Añadir al banco")}
                    </button>
                  )}
                </li>
              ))}
            </ul>
            {!found.length && <p className="text-sm text-slate-500">{tr("No hay ningún examen con esa búsqueda.")}</p>}
          </>
        )}
        <Notice>{tr("Son las preguntas y las respuestas tal como se publicaron. La normativa puede haber cambiado desde entonces: revisa las de años anteriores antes de usarlas.")}</Notice>
      </div>
    </Modal>
  );
}
