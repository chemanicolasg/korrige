/** Banco de exámenes oficiales: se busca uno y se añade, con sus respuestas, al banco de la carpeta abierta. */
import { useEffect, useMemo, useState } from "react";
import { ErrorBox, Modal, Notice, Spinner } from "../../components/ui";
import { tr } from "../../i18n/app";
import { AiItem } from "../../lib/ai";
import { OfficialEntry, fetchOfficialExam, fetchOfficialIndex, importedIds, officialToItems, searchOfficial } from "../../lib/official";
import { chunk } from "../../lib/db";
import { useSession } from "../AuthContext";

export default function OfficialExams({ folderId, items, onClose, onAdded }: { folderId: string | null; items: AiItem[]; onClose: () => void; onAdded: () => Promise<void> }) {
  const { db, org } = useSession();
  const [entries, setEntries] = useState<OfficialEntry[] | null>(null);
  const [query, setQuery] = useState("");
  const [group, setGroup] = useState("");
  const [year, setYear] = useState("");
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const [added, setAdded] = useState<string[]>([]);

  useEffect(() => {
    fetchOfficialIndex()
      .then(setEntries)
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
      for (const part of chunk(rows, 100)) await db.insert("ai_items", part);
      setAdded((x) => [...x, e.id]);
      await onAdded();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy("");
    }
  }
  return (
    <Modal title={tr("Exámenes oficiales")} onClose={onClose} wide>
      <div className="space-y-3" data-testid="official-exams">
        <p className="text-sm text-slate-600">{tr("Exámenes reales de las oposiciones de la Generalitat de Catalunya, con la respuesta de su plantilla de corrección. Añade los que quieras al banco de este curso y úsalos en tus exámenes en línea, enteros o eligiendo preguntas al azar.")}</p>
        <div className="flex flex-wrap gap-2">
          <input className="input min-w-0 flex-1" value={query} onChange={(e) => setQuery(e.target.value)} placeholder={tr("Buscar: auxiliar, administratiu, infermeria, supòsit…")} aria-label={tr("Buscar")} autoFocus />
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
        <ErrorBox error={error} />
        {!entries ? (
          !error && <Spinner />
        ) : (
          <>
            <p className="text-xs text-slate-500">{tr("{n} exámenes", { n: found.length })}</p>
            <ul className="max-h-[26rem] divide-y divide-slate-100 overflow-auto rounded-lg border border-slate-200">
              {found.slice(0, 150).map((e) => (
                <li key={e.id} className="flex items-center justify-between gap-3 px-3 py-2 text-sm">
                  <span className="min-w-0">
                    <span className="font-medium text-ink">{e.title}</span>
                    <span className="block text-xs text-slate-500">
                      {e.kind} · {e.group} · {e.year} · {e.shift} · {tr("{n} preguntas", { n: e.questions })}
                    </span>
                  </span>
                  {have.has(e.id) ? (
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
