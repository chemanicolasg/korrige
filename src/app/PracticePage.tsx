/**
 * Portal del alumno de un curso: korrige.es/p/CÓDIGO. Entra con su código personal y ve los
 * exámenes que tiene abiertos, practica con test al azar de los temas que elija y sigue cómo le va.
 * Todo pasa por tres funciones públicas (practice_info, practice_start, practice_submit).
 */
import { FormEvent, useCallback, useEffect, useMemo, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { BrandLogo, ErrorBox, Spinner } from '../components/ui';
import { Brand, applyBrand } from '../lib/brand';
import { ENABLED_LOCALES, LOCALE_NAMES, LOCALE_PATH, Locale, detectLocale, saveLocale, studentLocale } from '../i18n';
import { PracticeInfo, PracticeResult, PracticeStart, cleanPin, cleanQuizCode, fetchPractice, startPractice, submitPractice } from '../lib/quiz';

type Home = Extract<PracticeInfo, { status: 'ok' }>;
type Running = Extract<PracticeStart, { status: 'ok' }>;
type Done = Extract<PracticeResult, { status: 'ok' }>;
const LETTERS = 'abcde';
const comma = (n: number) => String(Math.round(n * 100) / 100).replace('.', ',');

const STR = {
  es: {
    title: 'Mi curso',
    notFound: 'Este enlace no corresponde a ningún curso abierto.',
    notFoundHelp: 'Pide de nuevo el enlace a tu profesor.',
    pinTitle: 'Tu código personal',
    pinHelp: 'Escribe el código personal que te ha dado tu profesor.',
    pinBad: 'Ese código no es válido para este curso. Revísalo o pregunta a tu profesor.',
    go: 'Entrar',
    hello: (n: string) => `Hola, ${n}`,
    exams: 'Tus exámenes',
    noExams: 'Ahora mismo no tienes exámenes abiertos.',
    examMeta: (q: number, m: number | null) => `${q} preguntas${m ? ` · ${m} minutos` : ''}`,
    attempts: (u: number, m: number | null) => (m ? `${u} de ${m} intentos` : u ? `${u} intentos` : 'Sin empezar'),
    best: 'Mejor nota',
    doIt: 'Hacer examen',
    again: 'Repetir',
    seeIt: 'Ver resultado',
    practice: 'Practicar',
    practiceHelp: 'Un test al azar con preguntas de los temas que elijas. No cuenta para nota: es para entrenar.',
    noQuestions: 'Todavía no hay preguntas para practicar en este curso.',
    previewNote: 'Vista previa del profesor: así ven el portal tus alumnos. Lo que hagas aquí no cuenta en los resultados.',
    failedTitle: 'Repasar mis fallos',
    failedHelp: (n: number) => (n === 1 ? 'Tienes 1 pregunta pendiente: la fallaste o la dejaste en blanco la última vez que te salió.' : `Tienes ${n} preguntas pendientes: las fallaste o las dejaste en blanco la última vez que te salieron.`),
    failedNone: 'No tienes fallos pendientes. Cuando falles una pregunta, aparecerá aquí para repasarla.',
    failedGo: 'Repasar',
    allTopics: 'Todos los temas',
    loose: 'Preguntas generales',
    howMany: 'Preguntas',
    official: (q: number) => `Simulacro (${q})`,
    start: 'Empezar test',
    starting: 'Preparando…',
    empty: 'No hay preguntas en los temas elegidos.',
    limit: 'Has llegado al límite de test por hoy. Mañana puedes seguir.',
    answered: (a: number, n: number) => `Contestadas ${a} de ${n}`,
    send: 'Corregir',
    sending: 'Corrigiendo…',
    confirmBlank: (n: number) => `Te quedan ${n} sin contestar. ¿Corregir de todos modos?`,
    score: 'Tu nota',
    right: 'Aciertos',
    wrong: 'Errores',
    blank: 'En blanco',
    correct: 'Correcta',
    yours: 'Tu respuesta',
    source: 'Examen oficial',
    another: 'Otro test',
    back: 'Volver al curso',
    progress: 'Cómo vas',
    lastTests: 'Últimos test de práctica',
    byTopic: 'Aciertos por tema',
    noHistory: 'Cuando hagas tu primer test verás aquí tu evolución.',
    error: 'No se ha podido conectar. Comprueba tu conexión y vuelve a intentarlo.',
    language: 'Idioma',
    about: 'Curso preparado con Korrige.',
  },
  ca: {
    title: 'El meu curs',
    notFound: 'Aquest enllaç no correspon a cap curs obert.',
    notFoundHelp: 'Torna a demanar l’enllaç al professor.',
    pinTitle: 'El teu codi personal',
    pinHelp: 'Escriu el codi personal que t’ha donat el professor.',
    pinBad: 'Aquest codi no és vàlid per a aquest curs. Revisa’l o pregunta-ho al professor.',
    go: 'Entra',
    hello: (n: string) => `Hola, ${n}`,
    exams: 'Els teus exàmens',
    noExams: 'Ara mateix no tens exàmens oberts.',
    examMeta: (q: number, m: number | null) => `${q} preguntes${m ? ` · ${m} minuts` : ''}`,
    attempts: (u: number, m: number | null) => (m ? `${u} de ${m} intents` : u ? `${u} intents` : 'Sense començar'),
    best: 'Millor nota',
    doIt: 'Fes l’examen',
    again: 'Repeteix',
    seeIt: 'Mostra el resultat',
    practice: 'Practica',
    practiceHelp: 'Un test a l’atzar amb preguntes dels temes que triïs. No compta per a nota: és per entrenar.',
    noQuestions: 'Encara no hi ha preguntes per practicar en aquest curs.',
    previewNote: 'Vista prèvia del professor: així veuen el portal els teus alumnes. El que facis aquí no compta als resultats.',
    failedTitle: 'Repassa els meus errors',
    failedHelp: (n: number) => (n === 1 ? 'Tens 1 pregunta pendent: la vas fallar o la vas deixar en blanc l’última vegada que et va sortir.' : `Tens ${n} preguntes pendents: les vas fallar o les vas deixar en blanc l’última vegada que et van sortir.`),
    failedNone: 'No tens errors pendents. Quan fallis una pregunta, apareixerà aquí per repassar-la.',
    failedGo: 'Repassa',
    allTopics: 'Tots els temes',
    loose: 'Preguntes generals',
    howMany: 'Preguntes',
    official: (q: number) => `Simulacre (${q})`,
    start: 'Comença el test',
    starting: 'S’està preparant…',
    empty: 'No hi ha preguntes als temes triats.',
    limit: 'Has arribat al límit de tests per avui. Demà pots continuar.',
    answered: (a: number, n: number) => `Contestades ${a} de ${n}`,
    send: 'Corregeix',
    sending: 'S’està corregint…',
    confirmBlank: (n: number) => `Te’n queden ${n} sense contestar. Vols corregir igualment?`,
    score: 'La teva nota',
    right: 'Encerts',
    wrong: 'Errors',
    blank: 'En blanc',
    correct: 'Correcta',
    yours: 'La teva resposta',
    source: 'Examen oficial',
    another: 'Un altre test',
    back: 'Torna al curs',
    progress: 'Com vas',
    lastTests: 'Últims tests de pràctica',
    byTopic: 'Encerts per tema',
    noHistory: 'Quan facis el primer test veuràs aquí la teva evolució.',
    error: 'No s’ha pogut connectar. Comprova la connexió i torna-ho a provar.',
    language: 'Idioma',
    about: 'Curs preparat amb Korrige.',
  },
  en: {
    title: 'My course',
    notFound: 'This link does not match any open course.',
    notFoundHelp: 'Ask your teacher for the link again.',
    pinTitle: 'Your personal code',
    pinHelp: 'Enter the personal code your teacher gave you.',
    pinBad: 'That code is not valid for this course. Check it or ask your teacher.',
    go: 'Enter',
    hello: (n: string) => `Hello, ${n}`,
    exams: 'Your exams',
    noExams: 'You have no open exams right now.',
    examMeta: (q: number, m: number | null) => `${q} questions${m ? ` · ${m} minutes` : ''}`,
    attempts: (u: number, m: number | null) => (m ? `${u} of ${m} attempts` : u ? `${u} attempts` : 'Not started'),
    best: 'Best mark',
    doIt: 'Take exam',
    again: 'Retake',
    seeIt: 'View result',
    practice: 'Practise',
    practiceHelp: 'A random test with questions from the topics you choose. It does not count: it is for training.',
    noQuestions: 'There are no questions to practise in this course yet.',
    previewNote: 'Teacher preview: this is how your students see the portal. What you do here does not count in the results.',
    failedTitle: 'Review my mistakes',
    failedHelp: (n: number) => (n === 1 ? 'You have 1 pending question: you got it wrong or left it blank the last time it came up.' : `You have ${n} pending questions: you got them wrong or left them blank the last time they came up.`),
    failedNone: 'You have no pending mistakes. When you miss a question, it will appear here for review.',
    failedGo: 'Review',
    allTopics: 'All topics',
    loose: 'General questions',
    howMany: 'Questions',
    official: (q: number) => `Mock exam (${q})`,
    start: 'Start test',
    starting: 'Preparing…',
    empty: 'There are no questions in the chosen topics.',
    limit: 'You have reached today’s test limit. You can continue tomorrow.',
    answered: (a: number, n: number) => `Answered ${a} of ${n}`,
    send: 'Mark it',
    sending: 'Marking…',
    confirmBlank: (n: number) => `You have ${n} unanswered. Mark anyway?`,
    score: 'Your mark',
    right: 'Correct',
    wrong: 'Wrong',
    blank: 'Blank',
    correct: 'Correct',
    yours: 'Your answer',
    source: 'Official exam',
    another: 'Another test',
    back: 'Back to the course',
    progress: 'How you are doing',
    lastTests: 'Latest practice tests',
    byTopic: 'Correct answers by topic',
    noHistory: 'After your first test you will see your progress here.',
    error: 'Could not connect. Check your connection and try again.',
    language: 'Language',
    about: 'Course prepared with Korrige.',
  },
} satisfies Record<Locale, unknown>;
type T = (typeof STR)['es'];
const bar = (pct: number) => (pct < 50 ? 'bg-red-600' : pct < 70 ? 'bg-amber-600' : 'bg-emerald-600');

/** Un test de práctica: se contesta entero y se corrige al final, con la explicación de cada pregunta. */
function Test({ code, pin, run, t, onExit }: { code: string; pin: string; run: Running; t: T; onExit: () => void }) {
  const n = run.questions.length;
  const [answers, setAnswers] = useState<(number | null)[]>(() => Array(n).fill(null));
  const [done, setDone] = useState<Done | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const answered = answers.filter((a) => a !== null).length;
  async function submit(e: FormEvent) {
    e.preventDefault();
    if (answered < n && !confirm(t.confirmBlank(n - answered))) return;
    setBusy(true);
    setError('');
    try {
      const r = await submitPractice(code, pin, run.session, answers);
      if (r.status === 'ok') {
        setDone(r);
        window.scrollTo({ top: 0 });
      } else setError(t.error);
    } catch {
      setError(t.error);
    } finally {
      setBusy(false);
    }
  }
  return (
    <form onSubmit={submit} data-testid="practice-test">
      {done ? (
        <div className="card mb-5 p-6 text-center" data-testid="practice-result">
          <p className="text-sm text-slate-600">{t.score}</p>
          <p className={`display text-6xl ${done.score >= 5 ? 'text-emerald-700' : 'text-red-700'}`}>
            {comma(done.score)} <span className="text-lg text-slate-500">/ 10</span>
          </p>
          <p className="mt-3 text-sm text-slate-700">
            {t.right}: <b>{done.n_correct}</b> · {t.wrong}: <b>{done.n_wrong}</b> · {t.blank}: <b>{done.n_blank}</b>
          </p>
          <button type="button" className="btn-primary mt-4" onClick={onExit}>
            {t.back}
          </button>
        </div>
      ) : (
        <div className="sticky top-0 z-10 -mx-4 mb-4 border-b border-slate-200 bg-white/95 px-4 py-2 text-sm font-medium text-slate-700 backdrop-blur">{t.answered(answered, n)}</div>
      )}
      <ol className="space-y-4">
        {run.questions.map((q, i) => {
          const rv = done?.review[i];
          const mine = done ? done.answers[i] : answers[i];
          return (
            <li key={i} className="card p-4">
              {q.tema && <p className="label-mono mb-1 text-slate-500">{q.tema}</p>}
              <p className="font-medium text-ink">
                {i + 1}. {q.enunciado}
              </p>
              <div className="mt-3 space-y-1.5">
                {q.opciones.map((o, j) => {
                  const cls = rv ? (j === rv.correcta ? 'border-emerald-300 bg-emerald-50 font-medium text-emerald-900' : j === mine ? 'border-red-300 bg-red-50 text-red-900' : 'border-slate-200 text-slate-700') : mine === j ? 'border-brand-600 bg-brand-50 text-ink' : 'border-slate-200 text-slate-700 hover:border-slate-400';
                  return (
                    <label key={j} className={`flex gap-3 rounded-lg border px-3 py-2 text-sm ${rv ? '' : 'cursor-pointer'} ${cls}`}>
                      <input type="radio" className="mt-0.5" name={`p${i}`} checked={mine === j} disabled={!!rv} onChange={() => setAnswers((a) => a.map((x, k) => (k === i ? j : x)))} />
                      <span>
                        <span className="mr-1 font-mono">{LETTERS[j]})</span>
                        {o}
                        {rv && j === rv.correcta && <span className="ml-2 text-xs font-semibold">✓ {t.correct}</span>}
                        {rv && j === mine && j !== rv.correcta && <span className="ml-2 text-xs font-semibold">✗ {t.yours}</span>}
                      </span>
                    </label>
                  );
                })}
              </div>
              {rv?.explicacion && <p className="mt-2 text-sm text-slate-600">{rv.explicacion}</p>}
              {rv?.fundamento && <p className="mt-1 text-xs text-slate-500">{rv.fundamento}</p>}
              {rv?.origen && (
                <p className="mt-1 text-xs text-slate-500">
                  {t.source}: {rv.origen}
                </p>
              )}
            </li>
          );
        })}
      </ol>
      <div className="mt-6 space-y-3">
        <ErrorBox error={error} />
        {done ? (
          <button type="button" className="btn-primary" onClick={onExit}>
            {t.back}
          </button>
        ) : (
          <button className="btn-primary" disabled={busy}>
            {busy ? t.sending : t.send}
          </button>
        )}
      </div>
    </form>
  );
}

function Portal({ code, pin, home, t, reload }: { code: string; pin: string; home: Home; t: T; reload: () => void }) {
  const [picked, setPicked] = useState<string[]>([]);
  const official = home.exam_format?.questions ?? 0;
  const [count, setCount] = useState(official || 20);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [run, setRun] = useState<Running | null>(null);
  const nat = (a: string, b: string) => a.localeCompare(b, 'es', { numeric: true });
  const topics = useMemo(() => [...home.topics].sort((a, b) => nat(a.group ?? '', b.group ?? '') || nat(a.name, b.name)), [home.topics]);
  const groups = useMemo(() => [...new Set(topics.map((x) => x.group ?? ''))], [topics]);
  const total = topics.reduce((n, x) => n + x.n, 0) + home.loose;
  const sizes = [...new Set([10, 20, 30, 50, ...(official ? [official] : [])])].sort((a, b) => a - b);

  async function start(e: FormEvent | null, mode: 'azar' | 'fallos' = 'azar') {
    e?.preventDefault();
    setBusy(true);
    setError('');
    try {
      const r = mode === 'fallos' ? await startPractice(code, pin, [], Math.min(home.failed, 30), 'fallos') : await startPractice(code, pin, picked, count);
      if (r.status === 'ok') {
        setRun(r);
        window.scrollTo({ top: 0 });
      } else setError(r.status === 'empty' ? t.empty : r.status === 'limit' ? t.limit : t.error);
    } catch {
      setError(t.error);
    } finally {
      setBusy(false);
    }
  }
  if (run)
    return (
      <Test
        code={code}
        pin={pin}
        run={run}
        t={t}
        onExit={() => {
          setRun(null);
          reload();
        }}
      />
    );
  const weak = [...home.by_topic].filter((x) => x.n >= 3).sort((a, b) => a.ok / a.n - b.ok / b.n);
  return (
    <div className="space-y-6" data-testid="practice-home">
      {new URLSearchParams(location.search).get('vista') === '1' && (
        <p className="rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-sm text-amber-900" data-testid="practice-preview-note">
          {t.previewNote}
        </p>
      )}
      <section>
        <h2 className="text-lg font-semibold">{t.exams}</h2>
        {!home.quizzes.length ? (
          <p className="mt-2 text-sm text-slate-500">{t.noExams}</p>
        ) : (
          <ul className="mt-3 space-y-2">
            {home.quizzes.map((q) => {
              const left = q.max_attempts === null || q.used < q.max_attempts;
              return (
                <li key={q.code} className="card flex flex-wrap items-center gap-3 p-4">
                  <span className="mr-auto min-w-0">
                    <span className="block font-medium text-ink">{q.title}</span>
                    <span className="block text-xs text-slate-500">
                      {t.examMeta(q.questions, q.minutes)} · {t.attempts(q.used, q.max_attempts)}
                      {q.best !== null && ` · ${t.best}: ${comma(Number(q.best))}`}
                    </span>
                  </span>
                  <a className={left ? 'btn-primary btn-sm' : 'btn btn-sm'} href={`/e/${q.code}/${pin}?portal=${code}`}>
                    {!left ? t.seeIt : q.used ? t.again : t.doIt}
                  </a>
                </li>
              );
            })}
          </ul>
        )}
      </section>
      <section className="card p-5">
        <h2 className="text-lg font-semibold">{t.practice}</h2>
        <p className="mt-1 text-sm text-slate-600">{t.practiceHelp}</p>
        {!total ? (
          <p className="mt-3 text-sm text-slate-500">{t.noQuestions}</p>
        ) : (
          <form onSubmit={start} className="mt-4 space-y-4" data-testid="practice-form">
            <fieldset>
              <label className="flex items-center gap-2 text-sm font-medium">
                <input type="checkbox" checked={!picked.length} onChange={() => setPicked([])} />
                {t.allTopics} <span className="text-xs font-normal text-slate-500">({total})</span>
              </label>
              {groups.map((g) => (
              <div key={g} className="mt-2">
              {g && <p className="text-xs font-semibold uppercase tracking-wide text-slate-500">{g}</p>}
              <ul className="mt-1 grid gap-1 text-sm sm:grid-cols-2">
                {topics.filter((x) => (x.group ?? '') === g).map((x) => (
                  <li key={x.id}>
                    <label className="flex items-start gap-2">
                      <input type="checkbox" className="mt-1" checked={picked.includes(x.id)} onChange={(e) => setPicked((p) => (e.target.checked ? [...p, x.id] : p.filter((id) => id !== x.id)))} />
                      <span>
                        {x.name} <span className="text-xs text-slate-500">({x.n})</span>
                      </span>
                    </label>
                  </li>
                ))}
              </ul>
              </div>
              ))}
            </fieldset>
            <div className="flex flex-wrap items-end gap-3">
              <label className="block text-sm">
                <span className="label">{t.howMany}</span>
                <select className="input w-auto" value={count} onChange={(e) => setCount(Number(e.target.value))}>
                  {sizes.map((s) => (
                    <option key={s} value={s}>
                      {s === official ? t.official(s) : s}
                    </option>
                  ))}
                </select>
              </label>
              <button className="btn-primary" disabled={busy}>
                {busy ? t.starting : t.start}
              </button>
            </div>
            <ErrorBox error={error} />
          </form>
        )}
      </section>
      <section className="card flex flex-wrap items-center gap-3 p-5" data-testid="practice-failed">
        <div className="mr-auto min-w-0">
          <h2 className="text-lg font-semibold">{t.failedTitle}</h2>
          <p className="mt-1 text-sm text-slate-600">{home.failed ? t.failedHelp(home.failed) : t.failedNone}</p>
        </div>
        {home.failed > 0 && (
          <button className="btn-primary" disabled={busy} onClick={() => void start(null, 'fallos')}>
            {t.failedGo}
          </button>
        )}
      </section>
      <section className="card p-5" data-testid="practice-progress">
        <h2 className="text-lg font-semibold">{t.progress}</h2>
        {!home.history.length ? (
          <p className="mt-2 text-sm text-slate-500">{t.noHistory}</p>
        ) : (
          <div className="mt-3 grid gap-5 sm:grid-cols-2">
            <div className="min-w-0">
              <h3 className="text-sm font-semibold text-slate-700">{t.lastTests}</h3>
              <ul className="mt-2 space-y-1 text-sm">
                {home.history.slice(0, 8).map((h, i) => (
                  <li key={i} className="flex justify-between gap-3">
                    <span className="text-slate-600">
                      {new Date(h.at).toLocaleDateString()} · {h.ok}/{h.n}
                    </span>
                    <b className={Number(h.score) >= 5 ? 'text-emerald-700' : 'text-red-700'}>{comma(Number(h.score))}</b>
                  </li>
                ))}
              </ul>
            </div>
            {weak.length > 0 && (
              <div className="min-w-0">
                <h3 className="text-sm font-semibold text-slate-700">{t.byTopic}</h3>
                <ul className="mt-2 space-y-2 text-sm">
                  {weak.slice(0, 8).map((x) => {
                    const pct = (x.ok / x.n) * 100;
                    return (
                      <li key={x.topic}>
                        <div className="flex justify-between gap-3">
                          <span className="min-w-0 break-words">{x.topic}</span>
                          <b className="shrink-0 whitespace-nowrap tabular-nums">{Math.round(pct)} %</b>
                        </div>
                        <div className="mt-1 h-1.5 rounded bg-slate-100">
                          <div className={`h-1.5 rounded ${bar(pct)}`} style={{ width: `${Math.max(3, pct)}%` }} />
                        </div>
                      </li>
                    );
                  })}
                </ul>
              </div>
            )}
          </div>
        )}
      </section>
    </div>
  );
}

export default function PracticePage() {
  const { code: urlCode, pin: urlPin } = useParams();
  const [brand, setBrand] = useState<Brand | null>(null);
  const nav = useNavigate();
  const code = cleanQuizCode(urlCode ?? '');
  const pin = cleanPin(urlPin ?? '');
  const [typedPin, setTypedPin] = useState('');
  const [data, setData] = useState<PracticeInfo | null>(null);
  const [error, setError] = useState('');
  const [locale, setLocale] = useState<Locale>(detectLocale);
  const t = STR[locale];

  const load = useCallback(() => {
    setError('');
    fetchPractice(code, pin)
      .then((d) => {
        setData(d);
        // el idioma del curso manda mientras el alumno no haya elegido otro
        if ('lang' in d) setLocale(studentLocale(d.lang));
        // marca de la academia: su color y su logotipo
        const b = 'brand' in d ? (d.brand ?? null) : null;
        setBrand(b);
        applyBrand(b?.color);
      })
      .catch(() => setError(STR[detectLocale()].error));
  }, [code, pin]);
  useEffect(() => {
    setData(null);
    load();
  }, [load]);
  const title = data && data.status !== 'not_found' ? data.course : t.title;
  useEffect(() => {
    document.title = `${title} · Korrige`;
  }, [title]);

  const pinForm = (
    <form
      className="card max-w-xl space-y-3 p-6"
      data-testid="practice-pin"
      onSubmit={(e) => {
        e.preventDefault();
        if (cleanPin(typedPin).length === 6) nav(`/p/${code}/${cleanPin(typedPin)}`);
      }}
    >
      <label className="block">
        <span className="label">{t.pinTitle}</span>
        <input className="input w-44 font-mono uppercase tracking-widest" value={typedPin} onChange={(e) => setTypedPin(cleanPin(e.target.value))} maxLength={6} autoFocus autoComplete="off" autoCapitalize="characters" spellCheck={false} placeholder="ABC234" />
        <span className="mt-1 block text-xs text-slate-500">{t.pinHelp}</span>
      </label>
      <button className="btn-primary">{t.go}</button>
    </form>
  );
  return (
    <div className="min-h-screen bg-bone-100">
      <header className="border-b border-slate-200 bg-white">
        <div className="mx-auto flex max-w-3xl items-center px-4 py-3">
          <a href={LOCALE_PATH[locale]} className="text-xl">
            <BrandLogo logo={brand?.logo} name={data && 'org' in data ? data.org : undefined} />
          </a>
          <select
            aria-label={t.language}
            className="ml-auto rounded-md border border-slate-200 bg-white px-2 py-1.5 text-sm"
            value={locale}
            onChange={(e) => {
              const l = e.target.value as Locale;
              saveLocale(l);
              setLocale(l);
            }}
          >
            {ENABLED_LOCALES.map((l) => (
              <option key={l} value={l}>
                {LOCALE_NAMES[l]}
              </option>
            ))}
          </select>
        </div>
      </header>
      <main className="mx-auto max-w-3xl px-4 py-8">
        <h1 className="text-2xl font-semibold">{data?.status === 'ok' ? t.hello(data.student.name) : title}</h1>
        {data && data.status !== 'not_found' && (
          <p className="mt-1 text-sm text-slate-600">
            {data.status === 'ok' ? `${data.course} · ` : ''}
            {data.org}
          </p>
        )}
        <div className="mt-5">
          <ErrorBox error={error} onRetry={load} />
          {!data ? (
            !error && <Spinner />
          ) : data.status === 'not_found' ? (
            <div className="card p-5 text-sm text-slate-700" data-testid="practice-not-found">
              <b>{t.notFound}</b> {t.notFoundHelp}
            </div>
          ) : data.status === 'ok' ? (
            <Portal key={`${code}-${pin}`} code={code} pin={pin} home={data} t={t} reload={load} />
          ) : (
            <div className="space-y-4">
              {data.status === 'bad_pin' && (
                <div className="card p-5 text-sm text-red-800" data-testid="practice-bad-pin">
                  {t.pinBad}
                </div>
              )}
              {pinForm}
            </div>
          )}
        </div>
        <p className="mt-10 text-xs text-slate-400">{t.about}</p>
      </main>
    </div>
  );
}
