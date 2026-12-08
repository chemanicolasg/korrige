/**
 * Exámenes en línea: el profesor los monta con preguntas del banco y los alumnos
 * los contestan en korrige.es/e/CÓDIGO sin crear cuenta.
 */
import { SUPABASE_ANON_KEY, SUPABASE_URL } from '../config';
import type { AiItem, CheckedQuestion, SupuestoItem } from './ai';

/** Pregunta tal como se guarda en el examen (con la respuesta). */
export interface QuizQuestion {
  /** Texto que se muestra antes de la pregunta: el planteamiento de un supuesto o de una situación. */
  intro: string;
  enunciado: string;
  opciones: string[];
  correcta: number;
  fundamento: string;
  explicacion: string;
  tema: string;
}
export interface Quiz {
  id: string;
  org_id: string;
  folder_id: string | null;
  title: string;
  code: string;
  open: boolean;
  show_results: boolean;
  penalty: number;
  minutes: number | null;
  questions: QuizQuestion[];
  created_at: string;
}
export interface QuizAttempt {
  id: string;
  quiz_id: string;
  student_label: string;
  group_label: string;
  answers: (number | null)[];
  n_correct: number;
  n_wrong: number;
  n_blank: number;
  score: number;
  submitted_at: string;
}

/** Lo que recibe la página del alumno. */
export type PublicQuiz =
  | { status: 'not_found' }
  | { status: 'closed'; title: string }
  | { status: 'open'; title: string; org: string; minutes: number | null; penalty: number; show_results: boolean; questions: { intro: string; enunciado: string; opciones: string[] }[] };
export type QuizResult =
  | { status: 'not_found' | 'full' }
  | { status: 'closed'; title: string }
  | { status: 'invalid'; error: string }
  | { status: 'ok'; score: number; n_correct: number; n_wrong: number; n_blank: number; total: number; review: { correcta: number; fundamento: string; explicacion: string }[] | null };

export const MAX_QUIZ_QUESTIONS = 100;
export const cleanQuizCode = (code: string) => code.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 8);
export const quizUrl = (code: string) => `${typeof location === 'undefined' ? 'https://korrige.es' : location.origin}/e/${code}`;

/** Elementos del banco que sirven para un examen en línea (los de desarrollo no). */
export const isQuizItem = (it: AiItem) => it.kind === 'test' || it.kind === 'supuesto';
export const itemQuestionCount = (it: AiItem) => (it.kind === 'supuesto' ? (it.payload as SupuestoItem).situaciones.reduce((n, s) => n + s.preguntas.length, 0) : it.kind === 'test' ? 1 : 0);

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
    let correct = 0;
    let wrong = 0;
    let blank = 0;
    const picks = new Map<number, number>();
    for (const a of attempts) {
      const v = a.answers[i];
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
  const head = ['Alumno', 'Grupo', 'Nota', 'Aciertos', 'Errores', 'En blanco', 'Fecha', ...quiz.questions.map((_, i) => `P${i + 1}`)];
  const rows = attempts.map((a) => [a.student_label, a.group_label, String(a.score).replace('.', ','), a.n_correct, a.n_wrong, a.n_blank, a.submitted_at.slice(0, 16).replace('T', ' '), ...quiz.questions.map((_, i) => (a.answers[i] === null || a.answers[i] === undefined ? '' : letters[a.answers[i] as number]))]);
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
export const fetchQuiz = (code: string) => (cleanQuizCode(code).length === 8 ? publicRpc<PublicQuiz>('quiz_public', { p_code: cleanQuizCode(code) }) : Promise.resolve<PublicQuiz>({ status: 'not_found' }));
export const submitQuiz = (code: string, name: string, group: string, answers: (number | null)[]) => publicRpc<QuizResult>('quiz_submit', { p_code: cleanQuizCode(code), p_name: name, p_group: group, p_answers: answers });
