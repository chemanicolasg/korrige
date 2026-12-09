/** Módulo de IA: tipos, lectura de documentos y estadísticas de las correcciones. */
import { tr } from "../i18n/app";
import type {
  CaseItem,
  ErrorType,
  Grading,
  SupuestoItem,
  TestQuestion,
} from "../../supabase/functions/_shared/ai";
import {
  FolderNode,
  MAX_CONTEXT_CHARS,
  MAX_MATERIAL_CHARS,
  folderChain,
  folderSubtree,
  leafTopics,
  standingInstructions,
} from "../../supabase/functions/_shared/ai";

export type { CaseItem, ErrorType, Grading, SupuestoItem, TestQuestion };
export {
  MAX_CONTEXT_CHARS,
  MAX_MATERIAL_CHARS,
  folderChain,
  folderSubtree,
  leafTopics,
  standingInstructions,
};

/** Curso, tema o carpeta del asistente. */
export interface AiFolder extends FolderNode {
  org_id: string;
  /** Opciones por defecto de las preguntas tipo test que se generen aquí (y por debajo). */
  n_options?: number | null;
  /** Portal del alumno abierto en este curso, y su código (korrige.es/p/CÓDIGO). */
  practice?: boolean;
  practice_code?: string | null;
  /** Tema que el profesor ha quitado de la práctica libre. */
  practice_off?: boolean;
  /** Idioma del curso: el de las páginas del alumno y el de las preguntas que genera la IA. */
  lang?: 'es' | 'ca' | 'en' | null;
  /** Formato del examen oficial, para los simulacros. */
  exam_format?: { questions?: number; minutes?: number; penalty?: number } | null;
  created_at: string;
}
/** Columnas de un material sin su texto (que puede pesar mucho y solo se carga al abrirlo). */
export const MATERIAL_COLUMNS = "id, org_id, folder_id, kind, title, chars, created_at";

/** Nombre del nivel según la profundidad: 1 curso, 2 tema, 3 o más carpeta. */
export const levelName = (depth: number): string =>
  depth <= 1 ? tr("Curso") : depth === 2 ? tr("Tema") : tr("Carpeta");

/**
 * Materiales que cuentan en una carpeta:
 *  · own       los que están guardados en ella
 *  · inherited los de los niveles superiores (y los generales de la organización)
 *  · below     los de las carpetas que cuelgan de ella
 */
export function scopeMaterials(
  materials: AiMaterial[],
  folders: FolderNode[],
  folderId: string | null,
) {
  const above = new Set<string | null>(
    folderChain(folders, folderId)
      .slice(0, -1)
      .map((f) => f.id),
  );
  if (folderId) above.add(null);
  const sub = folderSubtree(folders, folderId);
  const own: AiMaterial[] = [];
  const inherited: AiMaterial[] = [];
  const below: AiMaterial[] = [];
  for (const m of materials) {
    if (m.folder_id === folderId) own.push(m);
    else if (above.has(m.folder_id)) inherited.push(m);
    else if (m.folder_id && sub.has(m.folder_id)) below.push(m);
  }
  return { own, inherited, below };
}

export interface AiMaterial {
  id: string;
  org_id: string;
  folder_id: string | null;
  kind: "temario" | "estilo";
  title: string;
  /** Longitud del texto. */
  chars: number;
  created_at: string;
}
/** Pregunta del banco. Las que vienen de un examen oficial llevan su procedencia y no tienen cita que verificar. */
export type CheckedQuestion = TestQuestion & {
  cita_verificada?: boolean;
  origen?: string;
  origen_id?: string;
  /** Pregunta que la academia ya tenía y ha traído al banco. */
  importada?: boolean;
  /** La explicación la ha añadido la IA después (a una oficial o importada); sin temario si no había en qué apoyarse. */
  explicacion_ia?: boolean;
  sin_temario?: boolean;
  /** Aviso de la IA: la respuesta marcada podría no ser correcta o la norma puede haber cambiado. */
  revisar?: string;
  /** El profesorado ha cambiado el enunciado, las opciones o la respuesta. */
  editada?: boolean;
};
export interface AiItem {
  id: string;
  org_id: string;
  folder_id: string | null;
  material_id: string | null;
  kind: "test" | "caso" | "supuesto";
  topic: string;
  payload: CheckedQuestion | CaseItem | SupuestoItem;
  created_at: string;
}
export interface AiGrading {
  id: string;
  org_id: string;
  folder_id: string | null;
  item_id: string | null;
  student_label: string;
  group_label: string;
  topic: string;
  case_title: string;
  answer: string;
  score: number;
  payload: Grading;
  created_at: string;
}
export interface AiQuota {
  limit: number;
  used: number;
}

export const errorLabel = (t: ErrorType): string =>
  ({
    plazos: tr("Plazos y cómputo de días"),
    organo_competente: tr("Órgano competente"),
    norma_incorrecta: tr("Norma o artículo equivocado"),
    excepciones: tr("Excepciones a la regla general"),
    concepto: tr("Concepto confundido"),
    omision: tr("No responde lo que se pide"),
    aplicacion_al_caso: tr("Aplicación de la norma al caso"),
    redaccion: tr("Redacción y estructura"),
    otros: tr("Otros"),
  })[t] ?? tr("Otros");

/** Mensaje para el usuario a partir del código de error de la función «ai». */
export function aiErrorMessage(code: string): string {
  const map: Record<string, string> = {
    ai_not_configured: tr(
      "El módulo de IA todavía no está activado en el servidor. Escríbenos a ventas@korrige.es.",
    ),
    ai_quota: tr(
      "Habéis llegado al límite de usos de hoy. Mañana vuelve a estar disponible.",
    ),
    ai_busy: tr(
      "El servicio de IA está saturado en este momento. Espera un minuto y vuelve a probar.",
    ),
    ai_refused: tr(
      "El modelo no ha querido responder a esta petición. Prueba con otro texto.",
    ),
    ai_too_long: tr(
      "La respuesta era demasiado larga y se ha cortado. Pide menos preguntas de una vez.",
    ),
    ai_empty: tr(
      "No se ha podido generar nada válido con este temario. Comprueba que el texto es legible y vuelve a probar.",
    ),
    material_not_found: tr("Ese temario ya no existe. Vuelve a subirlo."),
    import_no_answers: tr("No se ha añadido ninguna pregunta: el texto no dice cuál es la respuesta correcta de cada una. Añade la plantilla de respuestas y vuelve a probar."),
    text: tr("El texto es demasiado corto o demasiado largo para importarlo de una vez."),
    folder_not_found: tr("Esa carpeta ya no existe."),
    no_topics: tr("Este curso no tiene temas entre los que repartir las preguntas."),
    ai_context_too_big: tr(
      "Has elegido demasiado temario para una sola vez. Desmarca algunos documentos o genera desde un tema concreto.",
    ),
    material_ids: tr("Elige al menos un documento del temario."),
    item_not_found: tr("Ese caso práctico ya no existe."),
    forbidden: tr("Tu organización no tiene activado el módulo de IA."),
    answer: tr("La respuesta del alumno es demasiado corta para corregirla."),
    case_text: tr(
      "Pega el enunciado del caso práctico (al menos un par de líneas).",
    ),
  };
  return (
    map[code] ??
    tr(
      "No se ha podido completar la operación ({error}). Vuelve a probar en un momento.",
      { error: code },
    )
  );
}

// ---------------------------------------------------------------------------
// Lectura de documentos (en el navegador: el archivo original no sale del equipo)
// ---------------------------------------------------------------------------

const tidy = (s: string) =>
  s
    .replace(/\r\n?/g, "\n")
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .replace(/[ \t]{2,}/g, " ")
    .trim();

async function pdfText(data: Uint8Array): Promise<string> {
  const pdfjs = await import("pdfjs-dist");
  pdfjs.GlobalWorkerOptions.workerSrc = (
    await import("pdfjs-dist/build/pdf.worker.mjs?url")
  ).default;
  const task = pdfjs.getDocument({ data });
  const doc = await task.promise;
  const pages: string[] = [];
  for (let i = 1; i <= doc.numPages; i++) {
    const page = await doc.getPage(i);
    const content = await page.getTextContent();
    let out = "";
    for (const it of content.items) {
      if (!("str" in it)) continue;
      out += it.str + (it.hasEOL ? "\n" : "");
    }
    pages.push(out);
  }
  const n = doc.numPages;
  await task.destroy();
  const text = tidy(pages.join("\n\n"));
  // un PDF escaneado no trae texto: solo imágenes de las páginas
  if (text.length < 40 * n)
    throw new Error(
      tr(
        "Este PDF no contiene texto: parece un documento escaneado. Súbelo en Word o en un PDF con texto seleccionable, o pega el texto.",
      ),
    );
  return text;
}

const XML_ENTITIES: Record<string, string> = {
  amp: "&",
  lt: "<",
  gt: ">",
  quot: '"',
  apos: "'",
};

/** Texto de un document.xml de Word: un salto de línea por párrafo. */
export function docxXmlToText(xml: string): string {
  const body = xml
    .replace(/<w:tab\b[^>]*\/>/g, "\t")
    .replace(/<w:(br|cr)\b[^>]*\/>/g, "\n")
    .replace(/<\/w:p>/g, "\n")
    .replace(/<\/w:tc>/g, "\t")
    .replace(/<w:instrText\b[^>]*>[\s\S]*?<\/w:instrText>/g, "")
    .replace(/<[^>]+>/g, "")
    .replace(/&#(\d+);/g, (_m, d) => String.fromCodePoint(Number(d)))
    .replace(/&#x([0-9a-f]+);/gi, (_m, h) =>
      String.fromCodePoint(parseInt(h, 16)),
    )
    .replace(/&(amp|lt|gt|quot|apos);/g, (_m, e) => XML_ENTITIES[e]);
  return tidy(body);
}

async function docxText(data: Uint8Array): Promise<string> {
  // un .docx es un zip: se abre con el lector de contenedores de SheetJS, que ya usa la importación de alumnos
  const XLSX = await import("xlsx");
  const zip = XLSX.CFB.read(data, { type: "array" });
  const entry =
    XLSX.CFB.find(zip, "word/document.xml") ??
    XLSX.CFB.find(zip, "/word/document.xml");
  if (!entry?.content)
    throw new Error(
      tr(
        "No se ha podido leer este documento de Word. Guárdalo como .docx o pega el texto.",
      ),
    );
  return docxXmlToText(
    new TextDecoder("utf-8").decode(
      new Uint8Array(entry.content as ArrayLike<number>),
    ),
  );
}

/** Extrae el texto de un PDF, un Word (.docx) o un archivo de texto. */
export async function extractText(file: File): Promise<string> {
  const name = file.name.toLowerCase();
  const data = new Uint8Array(await file.arrayBuffer());
  let text: string;
  if (name.endsWith(".pdf") || file.type === "application/pdf")
    text = await pdfText(data);
  else if (name.endsWith(".docx")) text = await docxText(data);
  else if (name.endsWith(".doc"))
    throw new Error(
      tr(
        "El formato .doc antiguo no se puede leer. Guárdalo como .docx o como PDF.",
      ),
    );
  else if (
    name.endsWith(".txt") ||
    name.endsWith(".md") ||
    file.type.startsWith("text/")
  )
    text = tidy(new TextDecoder("utf-8").decode(data));
  else
    throw new Error(
      tr(
        "Formato no admitido. Sube un PDF, un Word (.docx) o un archivo de texto.",
      ),
    );
  if (!text) throw new Error(tr("El documento está vacío."));
  return text;
}

// ---------------------------------------------------------------------------
// Estadísticas de las correcciones
// ---------------------------------------------------------------------------

export type Level = "good" | "warn" | "crit";
/** Semáforo de una nota sobre 10. */
export const level = (score: number): Level =>
  score < 5 ? "crit" : score < 6.5 ? "warn" : "good";

export interface AiStats {
  n: number;
  avg: number;
  students: number;
  below: number;
  byTopic: { topic: string; n: number; avg: number }[];
  byError: { tipo: ErrorType; n: number; pct: number }[];
  totalErrors: number;
  weak: {
    label: string;
    n: number;
    avg: number;
    topic: string;
    error: ErrorType | null;
  }[];
}

const mean = (xs: number[]) =>
  xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : 0;
function top<K>(m: Map<K, number>): K | null {
  let best: K | null = null;
  let max = -Infinity;
  for (const [k, v] of m) if (v > max) [best, max] = [k, v];
  return best;
}

export function aiStats(gradings: AiGrading[]): AiStats {
  const topics = new Map<string, number[]>();
  const errors = new Map<ErrorType, number>();
  const students = new Map<string, AiGrading[]>();
  for (const g of gradings) {
    const t = g.topic.trim() || tr("Sin tema");
    topics.set(t, [...(topics.get(t) ?? []), Number(g.score)]);
    for (const e of g.payload.errores ?? [])
      errors.set(e.tipo, (errors.get(e.tipo) ?? 0) + 1);
    const s = g.student_label.trim();
    if (s) students.set(s, [...(students.get(s) ?? []), g]);
  }
  const totalErrors = [...errors.values()].reduce((a, b) => a + b, 0);
  const perStudent = [...students].map(([label, gs]) => {
    const byT = new Map<string, number[]>();
    const byE = new Map<ErrorType, number>();
    for (const g of gs) {
      const t = g.topic.trim() || tr("Sin tema");
      byT.set(t, [...(byT.get(t) ?? []), Number(g.score)]);
      for (const e of g.payload.errores ?? [])
        byE.set(e.tipo, (byE.get(e.tipo) ?? 0) + 1);
    }
    // tema débil: el de peor media (se invierte para reutilizar top)
    const worst = top(new Map([...byT].map(([t, xs]) => [t, -mean(xs)])));
    return {
      label,
      n: gs.length,
      avg: mean(gs.map((g) => Number(g.score))),
      topic: worst ?? "",
      error: top(byE),
    };
  });
  return {
    n: gradings.length,
    avg: mean(gradings.map((g) => Number(g.score))),
    students: students.size,
    below: perStudent.filter((s) => s.avg < 5).length,
    byTopic: [...topics]
      .map(([topic, xs]) => ({ topic, n: xs.length, avg: mean(xs) }))
      .sort((a, b) => a.avg - b.avg),
    byError: [...errors]
      .map(([tipo, n]) => ({
        tipo,
        n,
        pct: totalErrors ? (100 * n) / totalErrors : 0,
      }))
      .sort((a, b) => b.n - a.n),
    totalErrors,
    weak: perStudent.filter((s) => s.avg < 6.5).sort((a, b) => a.avg - b.avg),
  };
}

const LETTERS = "ABCDE";

/** Preguntas y casos en texto plano, para copiar o descargar. */
export function itemsAsText(items: AiItem[]): string {
  const question = (label: string, q: CheckedQuestion) =>
    [
      `${label}. ${q.enunciado}`,
      ...q.opciones.map((o, j) => `   ${LETTERS[j]}) ${o}`),
      `   ${tr("Respuesta correcta")}: ${LETTERS[q.correcta]}`,
      q.fundamento ? `   ${tr("Fundamento")}: ${q.fundamento}` : q.origen ? `   ${tr("Examen oficial")}: ${q.origen}` : "",
      q.explicacion ? `   ${tr("Explicación")}: ${q.explicacion}` : "",
    ]
      .filter(Boolean)
      .join("\n");
  return items
    .map((it, i) => {
      if (it.kind === "test")
        return question(String(i + 1), it.payload as CheckedQuestion);
      if (it.kind === "supuesto") {
        const s = it.payload as SupuestoItem;
        let n = 0;
        return [
          `${i + 1}. ${s.titulo}`,
          "",
          s.contexto,
          ...s.situaciones.flatMap((x) => [
            "",
            x.titulo,
            x.enunciado,
            "",
            ...x.preguntas.map((q) => question(`${i + 1}.${++n}`, q)),
          ]),
        ].join("\n");
      }
      const c = it.payload as CaseItem;
      return [
        `${i + 1}. ${c.titulo}`,
        "",
        c.enunciado,
        "",
        ...c.preguntas.map((p, j) => `${j + 1}) ${p}`),
        "",
        `${tr("Solución de referencia")}:`,
        c.solucion,
        "",
        `${tr("Criterios de corrección")}:`,
        ...c.criterios.map((k) => `- ${k.criterio} (${k.puntos})`),
      ].join("\n");
    })
    .join("\n\n");
}

/**
 * Carpetas que cuelgan de `rootId`, en el orden del árbol (hermanas por nombre, con los números en
 * su orden), cada una con su profundidad y el nombre de la carpeta que la contiene (vacío si cuelga
 * directamente de la raíz). Así «Tema 1» de cada parte sale debajo de su parte y no mezclado.
 */
export function foldersInOrder<T extends FolderNode>(folders: T[], rootId: string | null): { folder: T; depth: number; group: string }[] {
  const kids = new Map<string | null, T[]>();
  for (const f of folders) kids.set(f.parent_id, [...(kids.get(f.parent_id) ?? []), f]);
  const out: { folder: T; depth: number; group: string }[] = [];
  const walk = (id: string | null, depth: number, group: string) => {
    for (const f of [...(kids.get(id) ?? [])].sort((a, b) => a.name.localeCompare(b.name, "es", { numeric: true }))) {
      out.push({ folder: f, depth, group });
      walk(f.id, depth + 1, f.name);
    }
  };
  walk(rootId, 1, "");
  return out;
}

/**
 * El banco como hoja de cálculo (CSV con punto y coma, que Excel abre directamente): una fila por
 * pregunta tipo test, también las de los supuestos (con su planteamiento en «Contexto»). Sirve para
 * llevar las preguntas a otra aula virtual. Los casos de desarrollo no van: no son tipo test.
 */
export function itemsAsCsv(items: AiItem[]): string {
  const cell = (v: unknown) => `"${String(v ?? "").replace(/\r?\n/g, " ").replace(/"/g, '""')}"`;
  const rows: string[][] = [];
  const push = (q: CheckedQuestion, tema: string, contexto: string) =>
    rows.push([tema, contexto, q.enunciado, ...[0, 1, 2, 3, 4].map((j) => q.opciones[j] ?? ""), LETTERS[q.correcta] ?? "", q.fundamento ?? "", q.explicacion ?? "", q.origen ?? ""]);
  for (const it of items) {
    if (it.kind === "test") push(it.payload as CheckedQuestion, it.topic, "");
    else if (it.kind === "supuesto") {
      const sp = it.payload as SupuestoItem;
      for (const x of sp.situaciones) for (const q of x.preguntas) push(q, it.topic, `${sp.contexto} ${x.enunciado}`.trim());
    }
  }
  const head = [tr("Tema"), tr("Contexto"), tr("Enunciado"), "A", "B", "C", "D", "E", tr("Respuesta correcta"), tr("Fundamento"), tr("Explicación"), tr("Examen oficial")];
  return "\uFEFF" + [head, ...rows].map((r) => r.map(cell).join(";")).join("\r\n");
}

/** De dónde viene un elemento del banco: examen oficial, tests que la academia ya tenía, o redactado por la IA. */
export type ItemSource = "oficial" | "propia" | "ia";
export function itemSource(i: Pick<AiItem, "payload">): ItemSource {
  const p = i.payload as { origen?: string; importada?: boolean };
  return p.origen ? "oficial" : p.importada ? "propia" : "ia";
}
