/**
 * Exámenes oficiales: los enunciados tipo test y los supuestos prácticos de las oposiciones de la
 * Generalitat de Catalunya, con la respuesta de su plantilla de corrección (datos abiertos,
 * convertidos con scripts/examenes_generalitat.py). La academia los añade al banco de un curso
 * y monta con ellos sus exámenes en línea, enteros o eligiendo preguntas al azar.
 */
import type { AiItem, CheckedQuestion, SupuestoItem } from './ai';

export interface OfficialEntry {
  id: string;
  title: string;
  /** «Test de coneixements part general», «Supòsit pràctic»… */
  kind: string;
  group: string;
  year: string;
  shift: string;
  questions: number;
  /** Preguntas que llevan un planteamiento delante (supuestos). */
  practical: number;
}
export interface OfficialQuestion {
  intro: string;
  enunciado: string;
  opciones: string[];
  correcta: number;
}
export interface OfficialExam extends OfficialEntry {
  source: string;
  key_source: string;
  items: OfficialQuestion[];
}

let cache: Promise<OfficialEntry[]> | null = null;
/** Todo el banco: los exámenes de Mossos d'Esquadra y, detrás, los de la Generalitat. */
export function fetchOfficialIndex(): Promise<OfficialEntry[]> {
  const load = (file: string) =>
    fetch(`/examenes/${file}`)
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error('official'))))
      .then((d: { entries: OfficialEntry[] }) => d.entries);
  cache ??= Promise.all([load('extra.json'), load('index.json')])
    .then(([extra, main]) => [...extra, ...main])
    .catch((e) => {
      cache = null;
      throw e;
    });
  return cache;
}
export async function fetchOfficialExam(id: string): Promise<OfficialExam> {
  const r = await fetch(`/examenes/e/${encodeURIComponent(id)}.json`);
  if (!r.ok) throw new Error('official');
  return (await r.json()) as OfficialExam;
}

const fold = (s: string) =>
  s
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase();
export function searchOfficial(entries: OfficialEntry[], query: string, group = '', year = ''): OfficialEntry[] {
  const words = fold(query).split(/\s+/).filter(Boolean);
  return entries.filter((e) => (!group || e.group === group) && (!year || e.year === year) && words.every((w) => fold(`${e.title} ${e.kind} ${e.group} ${e.year} ${e.shift}`).includes(w)));
}

/** Etiqueta de procedencia que llevan las preguntas: «Cos auxiliar d'administració · 2024». */
export const officialLabel = (e: OfficialEntry) => `${e.title} · ${/convocatòria/i.test(e.kind) ? e.kind.split('·').pop()!.trim() : e.year}`.slice(0, 200);

type NewItem = Pick<AiItem, 'kind' | 'topic' | 'payload'>;
/**
 * Lo que entra en el banco al añadir un examen oficial. Un test se añade pregunta a pregunta.
 * Un supuesto práctico (preguntas con planteamiento) se añade entero, como un supuesto con sus
 * situaciones, porque sus preguntas no se entienden sin el texto que las precede.
 */
export function officialToItems(exam: OfficialExam): NewItem[] {
  const origen = officialLabel(exam);
  const question = (q: OfficialQuestion): CheckedQuestion => ({ enunciado: q.enunciado, opciones: q.opciones, correcta: q.correcta, fundamento: '', cita_literal: '', explicacion: '', tema: '', origen, origen_id: exam.id });
  if (!exam.items.some((q) => q.intro)) return exam.items.map((q) => ({ kind: 'test' as const, topic: origen, payload: question(q) }));
  const situaciones: SupuestoItem['situaciones'] = [];
  for (const q of exam.items) {
    if (q.intro || !situaciones.length) situaciones.push({ titulo: '', enunciado: q.intro, preguntas: [] });
    situaciones[situaciones.length - 1].preguntas.push(question(q));
  }
  const payload: SupuestoItem = { titulo: `${exam.kind} · ${origen}`.slice(0, 200), contexto: '', situaciones, tema: origen, origen, origen_id: exam.id };
  return [{ kind: 'supuesto' as const, topic: origen, payload }];
}
/** Identificadores de los exámenes oficiales que ya están en una lista de elementos del banco. */
export function importedIds(items: Pick<AiItem, 'payload'>[]): Set<string> {
  return new Set(items.map((i) => (i.payload as { origen_id?: string }).origen_id).filter((x): x is string => !!x));
}

/** Elige n elementos al azar (sin repetir). «random» se puede fijar en las pruebas. */
export function pickRandom<T>(list: T[], n: number, random: () => number = Math.random): T[] {
  const pool = [...list];
  for (let i = pool.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [pool[i], pool[j]] = [pool[j], pool[i]];
  }
  return pool.slice(0, Math.max(0, n));
}
