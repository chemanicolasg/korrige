/**
 * Catálogo de cursos: programas oficiales de oposiciones (los de la Generalitat de Catalunya,
 * sacados de sus datos abiertos con scripts/catalogo_generalitat.py), plantillas propias
 * (permiso de conducir) y programas pegados por la academia. Con cualquiera de ellos se crea
 * un curso con sus temas ya montados; el contenido de cada tema lo sube después la academia.
 */
export interface ProgramTopic {
  n: number;
  /** Epígrafes del tema tal como los publica el programa oficial. */
  text: string;
}
export interface ProgramSection {
  /** Parte del programa («Part comuna», «Part específica, opció jurídica»…); vacío si solo hay una. */
  name: string;
  topics: ProgramTopic[];
}
export interface CatalogEntry {
  id: string;
  title: string;
  part: string;
  group: string;
  year: string;
  regime: string;
  topics: number;
}
export interface Program extends Partial<CatalogEntry> {
  title: string;
  sections: ProgramSection[];
  /** Instrucciones permanentes del curso (formato de las preguntas). */
  instructions?: string;
  /** Opciones por defecto de las preguntas tipo test. */
  options?: number;
  source?: string;
  resolution?: string;
}

let indexCache: Promise<CatalogEntry[]> | null = null;
export function fetchCatalog(): Promise<CatalogEntry[]> {
  indexCache ??= fetch('/catalogo/index.json')
    .then((r) => (r.ok ? r.json() : Promise.reject(new Error('catalog'))))
    .then((d: { entries: CatalogEntry[] }) => d.entries)
    .catch((e) => {
      indexCache = null;
      throw e;
    });
  return indexCache;
}
export async function fetchProgram(id: string): Promise<Program> {
  const r = await fetch(`/catalogo/g/${encodeURIComponent(id)}.json`);
  if (!r.ok) throw new Error('catalog');
  return (await r.json()) as Program;
}

const fold = (s: string) =>
  s
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase();
/** Busca en el catálogo: todas las palabras escritas tienen que aparecer (sin distinguir acentos). */
export function searchCatalog(entries: CatalogEntry[], query: string, group = ''): CatalogEntry[] {
  const words = fold(query).split(/\s+/).filter(Boolean);
  return entries.filter((e) => (!group || e.group === group) && words.every((w) => fold(`${e.title} ${e.part} ${e.group} ${e.year}`).includes(w)));
}

/**
 * Lee un programa pegado (de un boletín oficial o de una convocatoria): cada tema empieza con
 * «Tema 3», «Tema 3.», «Tema 3: título» o «3. título». Lo que hay antes del primer tema se ignora.
 */
export function parseProgram(text: string): ProgramTopic[] {
  const lines = text.replace(/\r\n?/g, '\n').split('\n');
  const head = /^\s*(?:tema|unidad|unitat|lecci[oó]n?|lliç[oó])\s+(\d{1,3})\s*[.:)\-–—]?\s*(.*)$/i;
  const numbered = /^\s*(\d{1,3})\s*[.)\-–—]\s+(\S.*)$/;
  const withWord = lines.some((l) => head.test(l));
  const topics: { n: number; lines: string[] }[] = [];
  for (const line of lines) {
    const m = withWord ? head.exec(line) : numbered.exec(line);
    // en una lista numerada, solo cuenta como tema nuevo el número que sigue al anterior
    if (m && (withWord || !topics.length || Number(m[1]) === topics[topics.length - 1].n + 1)) topics.push({ n: Number(m[1]), lines: [m[2]] });
    else if (topics.length) topics[topics.length - 1].lines.push(line);
  }
  return topics
    .map((t) => ({ n: t.n, text: t.lines.map((l) => l.trim()).filter(Boolean).join(' ').replace(/\s{2,}/g, ' ') }))
    .filter((t) => t.text.length > 2);
}

const MAX_NAME = 80;
/** Nombre de la carpeta de un tema: «Tema 3. Transparència i accés a la informació pública». */
export function topicName(t: ProgramTopic): string {
  const first = t.text.split(/(?<=[^.\d])[.:]\s/)[0].replace(/[.:]\s*$/, '');
  const name = `Tema ${t.n}. ${first}`;
  return name.length <= MAX_NAME ? name : `${name.slice(0, MAX_NAME - 1).replace(/\s+\S*$/, '')}…`;
}
/** Instrucción que recuerda cada tema: sus epígrafes oficiales. */
export const topicInstructions = (t: ProgramTopic) => `Epígrafes del programa oficial de este tema: ${t.text}\nReparte las preguntas entre estos epígrafes, siempre que el temario subido los trate.`.slice(0, 4000);

export interface FolderPlan {
  name: string;
  instructions: string;
  children: FolderPlan[];
}
/** Carpetas que hay que crear para un programa: temas directamente, o partes con sus temas si hay varias. */
export function planFolders(sections: ProgramSection[]): FolderPlan[] {
  const topics = (s: ProgramSection) => {
    const used = new Set<string>();
    return s.topics.map((t) => {
      let name = topicName(t);
      // dos temas no pueden llamarse igual dentro de la misma parte
      for (let k = 2; used.has(name.toLowerCase()); k++) name = `${topicName(t).slice(0, MAX_NAME - 4)} (${k})`;
      used.add(name.toLowerCase());
      return { name, instructions: topicInstructions(t), children: [] };
    });
  };
  const parts = sections.filter((s) => s.topics.length);
  if (parts.length <= 1) return parts[0] ? topics(parts[0]) : [];
  return parts.map((s, i) => ({ name: (s.name || `Parte ${i + 1}`).slice(0, MAX_NAME), instructions: '', children: topics(s) }));
}
export const countTopics = (sections: ProgramSection[]) => sections.reduce((n, s) => n + s.topics.length, 0);

/** Plantillas propias: cursos que no son una oposición del catálogo. */
export const TEMPLATES: (Program & { id: string; description: string })[] = [
  {
    id: 'conducir-b',
    title: 'Permiso de conducir B',
    description: 'Test con el formato del examen teórico de tráfico: 3 opciones, enunciados cortos y situaciones de conducción.',
    options: 3,
    instructions:
      'Formato del examen teórico del permiso de conducir: preguntas tipo test con 3 opciones (a, b, c) y una sola correcta. ' +
      'Enunciados cortos y directos, en lenguaje llano y dirigidos a quien conduce: «¿Está permitido…?», «En una vía de doble sentido, ¿puede usted…?», «Si circula con niebla densa, ¿qué alumbrado debe utilizar?». ' +
      'Muchas preguntas plantean una situación concreta de conducción. Las opciones son frases breves y a menudo empiezan por «Sí, …» o «No, …» con su condición. ' +
      'No cites artículos ni uses lenguaje jurídico en el enunciado. No hay imágenes: si una pregunta necesita una señal o una escena, descríbela con palabras. ' +
      'Un examen completo tiene 30 preguntas y se aprueba con 3 fallos como máximo.',
    sections: [
      {
        name: '',
        topics: [
          'La vía y sus usuarios. Definiciones básicas',
          'Señales de circulación: agentes, semáforos, señales verticales y marcas viales',
          'Velocidad: límites, adecuación y distancia de seguridad',
          'Prioridad de paso e intersecciones',
          'Maniobras: incorporación, cambios de dirección y de sentido, marcha atrás',
          'Adelantamientos',
          'Parada y estacionamiento',
          'Alumbrado y señalización óptica',
          'Documentación, permisos y seguro',
          'Factores de riesgo: alcohol, drogas, fatiga, distracciones y medicamentos',
          'Usuarios vulnerables: peatones, ciclistas, motoristas y vehículos de movilidad personal',
          'El vehículo: mecánica básica, mantenimiento, neumáticos y sistemas de seguridad',
          'Accidentes: comportamiento y primeros auxilios',
          'Conducción eficiente y medio ambiente',
        ].map((text, i) => ({ n: i + 1, text })),
      },
    ],
  },
];
