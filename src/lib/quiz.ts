/**
 * Exámenes en línea: el profesor los monta con preguntas del banco y los alumnos
 * los contestan en korrige.es/e/CÓDIGO sin crear cuenta.
 */
import { SUPABASE_ANON_KEY, SUPABASE_URL } from '../config';
import type { AiItem, CaseItem, CheckedQuestion, Grading, SupuestoItem } from './ai';

/** Pregunta tal como se guarda en el examen (con la respuesta). */
export interface QuizQuestion {
  /** 'desarrollo': el alumno escribe la respuesta y la corrige la IA. Sin valor = tipo test. */
  tipo?: 'test' | 'desarrollo';
  /** Texto que se muestra antes de la pregunta: el planteamiento de un supuesto, de una situación o de un caso. */
  intro: string;
  enunciado: string;
  opciones: string[];
  correcta: number;
  fundamento: string;
  explicacion: string;
  tema: string;
  /** Solo en desarrollo: solución de referencia y criterios de corrección (no se envían al alumno). */
  solucion?: string;
  criterios?: string;
}
export const isCase = (q: { tipo?: string }) => q.tipo === 'desarrollo';
export type Answer = number | string | null;

/** Alumno de la lista de la organización, con su código personal. */
export interface Student {
  id: string;
  org_id: string;
  name: string;
  group_label: string;
  pin: string;
  created_at: string;
}
export interface Quiz {
  id: string;
  org_id: string;
  folder_id: string | null;
  /** Curso al que pertenece (lo calcula la base de datos al crearlo). */
  course_id?: string | null;
  title: string;
  code: string;
  open: boolean;
  show_results: boolean;
  penalty: number;
  minutes: number | null;
  /** 'open': cualquiera con el enlace; 'roster': solo alumnos de la lista, con su código. */
  access: 'open' | 'roster';
  group_filter: string;
  max_attempts: number | null;
  case_weight: number;
  questions: QuizQuestion[];
  created_at: string;
}
export interface CaseGrade {
  /** Posición de la pregunta en el examen. */
  q: number;
  nota: number;
  payload: Grading | null;
}
export interface QuizAttempt {
  id: string;
  quiz_id: string;
  student_id: string | null;
  student_label: string;
  group_label: string;
  answers: Answer[];
  status: 'pendiente' | 'corrigiendo' | 'corregido';
  test_score: number | null;
  cases: CaseGrade[];
  n_correct: number;
  n_wrong: number;
  n_blank: number;
  score: number;
  submitted_at: string;
}

/** Resultado de un intento, tal como lo ve el alumno. */
export interface AttemptView {
  status: 'ok';
  attempt_id: string;
  token: string;
  name: string;
  /** Faltan casos de desarrollo por corregir. */
  pending: boolean;
  score: number;
  test_score: number | null;
  n_correct: number;
  n_wrong: number;
  n_blank: number;
  total: number;
  submitted_at: string;
  answers: Answer[];
  review: ({ tipo: 'test'; correcta: number; fundamento: string; explicacion: string } | { tipo: 'desarrollo'; grading: Grading | null })[] | null;
}
export interface PublicQuestion {
  tipo: 'test' | 'desarrollo';
  intro: string;
  enunciado: string;
  opciones: string[];
}
interface QuizInfo {
  title: string;
  org: string;
  access: 'open' | 'roster';
  student: { name: string; group: string } | null;
  attempts_used: number;
  max_attempts: number | null;
  /** Último intento del alumno identificado (solo con lista de alumnos). */
  last: AttemptView | null;
  minutes: number | null;
  penalty: number;
  show_results: boolean;
  case_weight: number;
}
/** Lo que recibe la página del alumno. */
export type PublicQuiz =
  | { status: 'not_found' }
  | { status: 'need_pin'; title: string; org: string }
  | { status: 'bad_pin'; title: string }
  | (QuizInfo & { status: 'closed' | 'no_attempts'; questions?: PublicQuestion[] })
  | (QuizInfo & { status: 'open'; questions: PublicQuestion[] });
export type QuizResult = { status: 'not_found' | 'full' | 'no_attempts' } | { status: 'closed' | 'bad_pin'; title: string } | { status: 'invalid'; error: string } | AttemptView;

export const MAX_QUIZ_QUESTIONS = 100;
export const MAX_QUIZ_CASES = 5;
export const cleanQuizCode = (code: string) => code.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 8);
export const cleanPin = (pin: string) => pin.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 6);
export const quizUrl = (code: string, pin = '') => `${typeof location === 'undefined' ? 'https://korrige.es' : location.origin}/e/${code}${pin ? `/${pin}` : ''}`;

/** Todo lo del banco sirve para un examen en línea: tipo test, supuestos y casos de desarrollo. */
export const isQuizItem = (it: AiItem) => it.kind === 'test' || it.kind === 'supuesto' || it.kind === 'caso';
export const itemQuestionCount = (it: AiItem) => (it.kind === 'supuesto' ? (it.payload as SupuestoItem).situaciones.reduce((n, s) => n + s.preguntas.length, 0) : 1);

/** Convierte lo elegido del banco en la lista de preguntas del examen, en ese orden. */
export function quizQuestions(items: AiItem[]): QuizQuestion[] {
  const one = (q: CheckedQuestion, intro: string): QuizQuestion => ({
    intro,
    enunciado: q.enunciado,
    opciones: q.opciones,
    correcta: q.correcta,
    fundamento: q.fundamento ?? '',
    explicacion: q.explicacion ?? '',
    tema: q.tema ?? '',
  });
  const out: QuizQuestion[] = [];
  for (const it of items) {
    if (it.kind === 'test') out.push(one(it.payload as CheckedQuestion, ''));
    else if (it.kind === 'caso') {
      const c = it.payload as CaseItem;
      out.push({
        tipo: 'desarrollo',
        intro: [c.titulo, c.enunciado].filter(Boolean).join('\n\n'),
        enunciado: c.preguntas.map((p, i) => `${i + 1}. ${p}`).join('\n'),
        opciones: [],
        correcta: -1,
        fundamento: (c.fundamentos ?? []).join('; '),
        explicacion: '',
        tema: c.tema ?? '',
        solucion: c.solucion,
        criterios: c.criterios.map((k) => `- ${k.criterio} (${k.puntos} puntos)`).join('\n'),
      });
    }
    else if (it.kind === 'supuesto') {
      const s = it.payload as SupuestoItem;
      s.situaciones.forEach((sit, i) =>
        sit.preguntas.forEach((q, j) => {
          // el planteamiento va delante de la primera pregunta; cada situación, delante de la suya
          const intro = j > 0 ? '' : [i === 0 ? [s.titulo, s.contexto].filter(Boolean).join('\n\n') : '', [sit.titulo, sit.enunciado].filter(Boolean).join('\n')].filter(Boolean).join('\n\n');
          out.push(one({ ...q, tema: q.tema || s.tema }, intro));
        }),
      );
    }
  }
  return out;
}

/** Nota sobre 10 con la misma regla que aplica el servidor. */
export function quizScore(nCorrect: number, nWrong: number, total: number, penalty: number): number {
  if (!total) return 0;
  return Math.round(Math.max(0, ((nCorrect - nWrong * penalty) / total) * 10) * 100) / 100;
}

export interface QuizStats {
  n: number;
  avg: number;
  /** Intentos con menos de un 5. */
  below: number;
  /** Por pregunta: cuántos la acertaron, la fallaron o la dejaron en blanco, y qué opción se marcó más entre las incorrectas. */
  questions: { correct: number; wrong: number; blank: number; pct: number; topWrong: number | null }[];
  /** Por tema: porcentaje de aciertos sobre las respuestas dadas a sus preguntas. */
  topics: { topic: string; questions: number; pct: number }[];
}

export function quizStats(quiz: Quiz, attempts: QuizAttempt[]): QuizStats {
  const questions = quiz.questions.map((q, i) => {
    if (isCase(q)) return { correct: 0, wrong: 0, blank: 0, pct: 0, topWrong: null };
    let correct = 0;
    let wrong = 0;
    let blank = 0;
    const picks = new Map<number, number>();
    for (const a of attempts) {
      const v = a.answers[i] as number | null;
      if (v === null || v === undefined) blank++;
      else if (v === q.correcta) correct++;
      else {
        wrong++;
        picks.set(v, (picks.get(v) ?? 0) + 1);
      }
    }
    const topWrong = [...picks.entries()].sort((x, y) => y[1] - x[1])[0]?.[0] ?? null;
    return { correct, wrong, blank, pct: attempts.length ? (correct / attempts.length) * 100 : 0, topWrong };
  });
  const byTopic = new Map<string, { questions: number; correct: number }>();
  quiz.questions.forEach((q, i) => {
    if (isCase(q)) return;
    const key = q.tema.trim() || '—';
    const t = byTopic.get(key) ?? { questions: 0, correct: 0 };
    t.questions++;
    t.correct += questions[i].correct;
    byTopic.set(key, t);
  });
  const n = attempts.length;
  return {
    n,
    avg: n ? attempts.reduce((s, a) => s + Number(a.score), 0) / n : 0,
    below: attempts.filter((a) => Number(a.score) < 5).length,
    questions,
    topics: [...byTopic.entries()].map(([topic, t]) => ({ topic, questions: t.questions, pct: n ? (t.correct / (t.questions * n)) * 100 : 0 })).sort((a, b) => a.pct - b.pct),
  };
}

/** Resultados en CSV (separado por punto y coma, como abre Excel en español). */
export function attemptsCsv(quiz: Quiz, attempts: QuizAttempt[]): string {
  const cell = (v: string | number) => {
    const s = String(v);
    return /[";\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const letters = 'ABCDE';
  const head = ['Alumno', 'Grupo', 'Nota', 'Aciertos', 'Errores', 'En blanco', 'Fecha', ...quiz.questions.map((q, i) => (isCase(q) ? `Caso ${i + 1}` : `P${i + 1}`))];
  const rows = attempts.map((a) => [a.student_label, a.group_label, String(a.score).replace('.', ','), a.n_correct, a.n_wrong, a.n_blank, a.submitted_at.slice(0, 16).replace('T', ' '), ...quiz.questions.map((q, i) => (isCase(q) ? (a.cases?.find((c) => c.q === i)?.nota ?? '').toString().replace('.', ',') : a.answers[i] === null || a.answers[i] === undefined ? '' : letters[a.answers[i] as number]))]);
  return [head, ...rows].map((r) => r.map(cell).join(';')).join('\n');
}

// --- página del alumno: sin sesión ni cliente de Supabase, solo dos funciones públicas ---
async function publicRpc<T>(fn: string, body: Record<string, unknown>): Promise<T> {
  const res = await fetch(`${SUPABASE_URL}/rest/v1/rpc/${fn}`, {
    method: 'POST',
    headers: { apikey: SUPABASE_ANON_KEY, Authorization: `Bearer ${SUPABASE_ANON_KEY}`, 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
  if (!res.ok) throw new Error('network');
  return (await res.json()) as T;
}
export const fetchQuiz = (code: string, pin = '') => (cleanQuizCode(code).length === 8 ? publicRpc<PublicQuiz>('quiz_public', { p_code: cleanQuizCode(code), p_pin: cleanPin(pin) || null }) : Promise.resolve<PublicQuiz>({ status: 'not_found' }));
export const submitQuiz = (code: string, pin: string, name: string, group: string, answers: Answer[]) => publicRpc<QuizResult>('quiz_submit', { p_code: cleanQuizCode(code), p_name: name, p_group: group, p_answers: answers, p_pin: cleanPin(pin) || null });
export const fetchAttempt = (attemptId: string, token: string) => publicRpc<AttemptView | { status: 'not_found' }>('quiz_attempt', { p_attempt: attemptId, p_token: token });

/** Pide la corrección con IA de los casos de un intento. Devuelve el intento ya corregido, o el código de error. */
export async function gradeAttempt(attemptId: string, token: string): Promise<{ ok: true; result: AttemptView } | { ok: false; error: string }> {
  const res = await fetch(`${SUPABASE_URL}/functions/v1/quiz-grade`, {
    method: 'POST',
    headers: { apikey: SUPABASE_ANON_KEY, Authorization: `Bearer ${SUPABASE_ANON_KEY}`, 'content-type': 'application/json' },
    body: JSON.stringify({ attempt_id: attemptId, token }),
  });
  const body = (await res.json().catch(() => null)) as { ok?: boolean; result?: AttemptView; error?: string } | null;
  return body?.ok && body.result ? { ok: true, result: body.result } : { ok: false, error: body?.error ?? 'network' };
}

/** Lee una lista pegada: una línea por alumno, «Nombre» o «Nombre; Grupo» (también con tabulador o coma). */
export function parseRoster(text: string): { name: string; group_label: string }[] {
  const seen = new Set<string>();
  const out: { name: string; group_label: string }[] = [];
  for (const line of text.split(/\r?\n/)) {
    const [name = '', group = ''] = line.split(/[;\t]|,(?=[^,]*$)/).map((x) => x.trim());
    const key = `${name.toLowerCase()}|${group.toLowerCase()}`;
    if (!name || seen.has(key)) continue;
    seen.add(key);
    out.push({ name: name.slice(0, 80), group_label: group.slice(0, 80) });
  }
  return out;
}

/** Matrícula de un alumno en un curso. */
export interface Enrollment {
  student_id: string;
  folder_id: string;
}
/** Alumnos que cuentan en un curso: sus matriculados. Sin curso, toda la lista de la organización. */
export function courseStudents(students: Student[], enrollments: Enrollment[], courseId: string | null | undefined): Student[] {
  if (!courseId) return students;
  const ids = new Set(enrollments.filter((e) => e.folder_id === courseId).map((e) => e.student_id));
  return students.filter((s) => ids.has(s.id));
}
