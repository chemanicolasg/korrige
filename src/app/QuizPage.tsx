/**
 * Portal del alumno: korrige.es/e/CÓDIGO. Sin cuenta: el alumno escribe su nombre,
 * contesta el examen que ha preparado su profesor y lo envía. La corrección se hace
 * en el servidor; las respuestas correctas solo llegan después de enviar (si el profesor lo permite).
 */
import { FormEvent, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { ErrorBox, Logo, Spinner } from '../components/ui';
import { ENABLED_LOCALES, LOCALE_NAMES, LOCALE_PATH, Locale, detectLocale, saveLocale } from '../i18n';
import { PublicQuiz, QuizResult, cleanQuizCode, fetchQuiz, submitQuiz } from '../lib/quiz';

type Open = Extract<PublicQuiz, { status: 'open' }>;
type Done = Extract<QuizResult, { status: 'ok' }>;
const LETTERS = 'ABCDE';

const STR = {
  es: {
    enterTitle: 'Hacer un examen',
    enterIntro: 'Escribe el código que te ha dado tu profesor.',
    code: 'Código del examen',
    go: 'Entrar',
    notFound: 'No hay ningún examen con ese código.',
    notFoundHelp: 'Revisa que lo has escrito bien o pide de nuevo el enlace a tu profesor.',
    closed: 'Este examen está cerrado y ya no admite respuestas.',
    full: 'Este examen ya no admite más envíos. Avisa a tu profesor.',
    name: 'Tu nombre',
    nameHelp: 'Escríbelo como te lo haya pedido tu profesor (nombre y apellidos, o tu número de alumno).',
    group: 'Grupo (opcional)',
    start: 'Empezar',
    info: (n: number) => `${n} preguntas tipo test. Una sola respuesta correcta en cada una.`,
    time: (m: number) => `Tienes ${m} minutos desde que pulses «Empezar». Al acabar el tiempo se envía solo.`,
    noTime: 'No hay límite de tiempo.',
    penalty: (f: string) => `Cada error resta ${f} de acierto. Las preguntas en blanco no restan.`,
    noPenalty: 'Los errores no restan.',
    privacy: 'Tu nombre, tus respuestas y tu nota los verá tu centro. No se usan para nada más.',
    answered: (a: number, n: number) => `Contestadas ${a} de ${n}`,
    left: 'Tiempo',
    clear: 'Dejar en blanco',
    send: 'Enviar examen',
    sending: 'Enviando…',
    confirmBlank: (n: number) => `Te quedan ${n} preguntas sin contestar. ¿Enviar de todos modos?`,
    confirm: '¿Enviar el examen? Después no podrás cambiar las respuestas.',
    sent: 'Examen enviado',
    score: 'Tu nota',
    right: 'Aciertos',
    wrong: 'Errores',
    blank: 'En blanco',
    official: 'Tu profesor ya tiene tu resultado.',
    noReview: 'Tu profesor te dará la corrección.',
    review: 'Corrección',
    yours: 'Tu respuesta',
    correct: 'Correcta',
    notAnswered: 'No contestada',
    basis: 'Fundamento',
    error: 'No se ha podido conectar. Comprueba tu conexión y vuelve a intentarlo: tus respuestas siguen guardadas en este dispositivo.',
    language: 'Idioma',
    question: 'Pregunta',
    about: 'Examen creado con Korrige.',
  },
  ca: {
    enterTitle: 'Fer un examen',
    enterIntro: 'Escriu el codi que t’ha donat el professor.',
    code: 'Codi de l’examen',
    go: 'Entra',
    notFound: 'No hi ha cap examen amb aquest codi.',
    notFoundHelp: 'Revisa que l’has escrit bé o torna a demanar l’enllaç al professor.',
    closed: 'Aquest examen està tancat i ja no admet respostes.',
    full: 'Aquest examen ja no admet més enviaments. Avisa el professor.',
    name: 'El teu nom',
    nameHelp: 'Escriu-lo com t’ho hagi demanat el professor (nom i cognoms, o el teu número d’alumne).',
    group: 'Grup (opcional)',
    start: 'Comença',
    info: (n: number) => `${n} preguntes tipus test. Una sola resposta correcta a cadascuna.`,
    time: (m: number) => `Tens ${m} minuts des que premis «Comença». Quan s’acabi el temps s’envia sol.`,
    noTime: 'No hi ha límit de temps.',
    penalty: (f: string) => `Cada error resta ${f} d’encert. Les preguntes en blanc no resten.`,
    noPenalty: 'Els errors no resten.',
    privacy: 'El teu nom, les teves respostes i la teva nota els veurà el teu centre. No es fan servir per a res més.',
    answered: (a: number, n: number) => `Contestades ${a} de ${n}`,
    left: 'Temps',
    clear: 'Deixa-la en blanc',
    send: 'Envia l’examen',
    sending: 'S’està enviant…',
    confirmBlank: (n: number) => `Et queden ${n} preguntes sense contestar. Vols enviar-lo igualment?`,
    confirm: 'Vols enviar l’examen? Després no podràs canviar les respostes.',
    sent: 'Examen enviat',
    score: 'La teva nota',
    right: 'Encerts',
    wrong: 'Errors',
    blank: 'En blanc',
    official: 'El professor ja té el teu resultat.',
    noReview: 'El professor et donarà la correcció.',
    review: 'Correcció',
    yours: 'La teva resposta',
    correct: 'Correcta',
    notAnswered: 'No contestada',
    basis: 'Fonament',
    error: 'No s’ha pogut connectar. Comprova la connexió i torna-ho a provar: les teves respostes continuen desades en aquest dispositiu.',
    language: 'Idioma',
    question: 'Pregunta',
    about: 'Examen creat amb Korrige.',
  },
  en: {
    enterTitle: 'Take an exam',
    enterIntro: 'Enter the code your teacher gave you.',
    code: 'Exam code',
    go: 'Enter',
    notFound: 'There is no exam with that code.',
    notFoundHelp: 'Check that you typed it correctly, or ask your teacher for the link again.',
    closed: 'This exam is closed and no longer accepts answers.',
    full: 'This exam cannot accept more submissions. Let your teacher know.',
    name: 'Your name',
    nameHelp: 'Write it the way your teacher asked (full name, or your student number).',
    group: 'Group (optional)',
    start: 'Start',
    info: (n: number) => `${n} multiple-choice questions. Only one correct answer each.`,
    time: (m: number) => `You have ${m} minutes from the moment you press “Start”. It is sent automatically when time runs out.`,
    noTime: 'There is no time limit.',
    penalty: (f: string) => `Each wrong answer takes away ${f} of a correct one. Blank questions do not count against you.`,
    noPenalty: 'Wrong answers do not count against you.',
    privacy: 'Your name, answers and mark will be seen by your school. They are not used for anything else.',
    answered: (a: number, n: number) => `Answered ${a} of ${n}`,
    left: 'Time',
    clear: 'Leave blank',
    send: 'Submit exam',
    sending: 'Submitting…',
    confirmBlank: (n: number) => `You have ${n} unanswered questions. Submit anyway?`,
    confirm: 'Submit the exam? You will not be able to change your answers afterwards.',
    sent: 'Exam submitted',
    score: 'Your mark',
    right: 'Correct',
    wrong: 'Wrong',
    blank: 'Blank',
    official: 'Your teacher already has your result.',
    noReview: 'Your teacher will give you the corrections.',
    review: 'Review',
    yours: 'Your answer',
    correct: 'Correct',
    notAnswered: 'Not answered',
    basis: 'Basis',
    error: 'Could not connect. Check your connection and try again: your answers are still saved on this device.',
    language: 'Language',
    question: 'Question',
    about: 'Exam created with Korrige.',
  },
} satisfies Record<Locale, unknown>;
type T = (typeof STR)['es'];

/** Fracción legible: 0,3333 → «1/3». */
const fraction = (p: number) => {
  for (const d of [2, 3, 4, 5, 6]) if (Math.abs(p - 1 / d) < 0.002) return `1/${d}`;
  return String(Math.round(p * 100) / 100).replace('.', ',');
};
const clock = (s: number) => `${Math.floor(s / 60)}:${String(Math.max(0, s) % 60).padStart(2, '0')}`;

interface Draft {
  name: string;
  group: string;
  answers: (number | null)[];
  /** Momento en que pulsó «Empezar» (ms). */
  startedAt: number;
  /** Resultado, si ya lo envió desde este dispositivo. */
  done?: Done;
}
const draftKey = (code: string) => `korrige-quiz-${code}`;
function readDraft(code: string, n: number): Draft | null {
  try {
    const d = JSON.parse(localStorage.getItem(draftKey(code)) ?? 'null') as Draft | null;
    return d && Array.isArray(d.answers) && d.answers.length === n ? d : null;
  } catch {
    return null;
  }
}
function writeDraft(code: string, d: Draft) {
  try {
    localStorage.setItem(draftKey(code), JSON.stringify(d));
  } catch {
    /* sin almacenamiento: se pierde el borrador si recarga, nada más */
  }
}

function Result({ quiz, draft, t }: { quiz: Open; draft: Draft; t: T }) {
  const r = draft.done!;
  const tone = r.score >= 5 ? 'text-emerald-700' : 'text-red-700';
  return (
    <div data-testid="quiz-result">
      <div className="card p-6 text-center">
        <p className="label-mono text-slate-500">{t.sent}</p>
        <p className="mt-1 text-sm text-slate-600">{draft.name}</p>
        <p className="mt-4 text-sm text-slate-600">{t.score}</p>
        <p className={`display text-6xl ${tone}`}>
          {String(r.score).replace('.', ',')} <span className="text-lg text-slate-500">/ 10</span>
        </p>
        <p className="mt-3 text-sm text-slate-700">
          {t.right}: <b>{r.n_correct}</b> · {t.wrong}: <b>{r.n_wrong}</b> · {t.blank}: <b>{r.n_blank}</b>
        </p>
        <p className="mt-2 text-xs text-slate-500">{r.review ? t.official : t.noReview}</p>
      </div>
      {r.review && (
        <section className="mt-6">
          <h2 className="text-lg font-semibold">{t.review}</h2>
          <ol className="mt-3 space-y-4">
            {quiz.questions.map((q, i) => {
              const mine = draft.answers[i];
              const ok = r.review![i].correcta;
              return (
                <li key={i} className="card p-4">
                  <p className="font-medium text-ink">
                    {i + 1}. {q.enunciado}
                  </p>
                  <ul className="mt-2 space-y-1 text-sm">
                    {q.opciones.map((o, j) => (
                      <li key={j} className={`flex gap-2 rounded px-2 py-1 ${j === ok ? 'bg-emerald-50 font-medium text-emerald-900' : j === mine ? 'bg-red-50 text-red-900' : 'text-slate-700'}`}>
                        <span className="font-mono">{LETTERS[j].toLowerCase()})</span>
                        <span>
                          {o}
                          {j === ok && <span className="ml-2 text-xs font-semibold">✓ {t.correct}</span>}
                          {j === mine && j !== ok && <span className="ml-2 text-xs font-semibold">✗ {t.yours}</span>}
                        </span>
                      </li>
                    ))}
                  </ul>
                  {mine === null && <p className="mt-2 text-xs font-medium text-amber-800">{t.notAnswered}</p>}
                  {r.review![i].fundamento && (
                    <p className="mt-2 text-sm text-slate-700">
                      <b>{t.basis}:</b> {r.review![i].fundamento}
                    </p>
                  )}
                  {r.review![i].explicacion && <p className="mt-1 text-sm text-slate-600">{r.review![i].explicacion}</p>}
                </li>
              );
            })}
          </ol>
        </section>
      )}
    </div>
  );
}

function Exam({ code, quiz, t }: { code: string; quiz: Open; t: T }) {
  const n = quiz.questions.length;
  const [draft, setDraft] = useState<Draft | null>(() => readDraft(code, n));
  const [name, setName] = useState('');
  const [group, setGroup] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [now, setNow] = useState(() => Date.now());
  const sending = useRef(false);

  const save = useCallback(
    (d: Draft) => {
      setDraft(d);
      writeDraft(code, d);
    },
    [code],
  );
  const running = !!draft && !draft.done;
  const deadline = draft && quiz.minutes ? draft.startedAt + quiz.minutes * 60_000 : null;
  const secondsLeft = deadline ? Math.ceil((deadline - now) / 1000) : null;

  const send = useCallback(
    async (d: Draft) => {
      if (sending.current) return;
      sending.current = true;
      setBusy(true);
      setError('');
      try {
        const r = await submitQuiz(code, d.name, d.group, d.answers);
        if (r.status === 'ok') {
          save({ ...d, done: r });
          window.scrollTo({ top: 0 });
        } else setError(r.status === 'closed' ? t.closed : r.status === 'full' ? t.full : r.status === 'not_found' ? t.notFound : t.error);
      } catch {
        setError(t.error);
      } finally {
        sending.current = false;
        setBusy(false);
      }
    },
    [code, save, t],
  );

  useEffect(() => {
    if (!running || !deadline) return;
    const id = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(id);
  }, [running, deadline]);
  // se acabó el tiempo: se envía lo que haya
  useEffect(() => {
    if (running && draft && secondsLeft !== null && secondsLeft <= 0 && !error) void send(draft);
  }, [running, draft, secondsLeft, send, error]);

  if (draft?.done) return <Result quiz={quiz} draft={draft} t={t} />;

  if (!draft) {
    const start = (e: FormEvent) => {
      e.preventDefault();
      if (!name.trim()) return;
      setNow(Date.now());
      save({ name: name.trim(), group: group.trim(), answers: Array(n).fill(null), startedAt: Date.now() });
    };
    return (
      <form onSubmit={start} className="card max-w-xl space-y-4 p-6" data-testid="quiz-start">
        <ul className="list-disc space-y-1 pl-5 text-sm text-slate-700">
          <li>{t.info(n)}</li>
          <li>{quiz.minutes ? t.time(quiz.minutes) : t.noTime}</li>
          <li>{quiz.penalty > 0 ? t.penalty(fraction(quiz.penalty)) : t.noPenalty}</li>
        </ul>
        <label className="block">
          <span className="label">{t.name}</span>
          <input className="input" value={name} onChange={(e) => setName(e.target.value)} maxLength={80} required autoFocus autoComplete="name" />
          <span className="mt-1 block text-xs text-slate-500">{t.nameHelp}</span>
        </label>
        <label className="block">
          <span className="label">{t.group}</span>
          <input className="input" value={group} onChange={(e) => setGroup(e.target.value)} maxLength={80} />
        </label>
        <button className="btn-primary">{t.start}</button>
        <p className="text-xs text-slate-500">{t.privacy}</p>
      </form>
    );
  }

  const answered = draft.answers.filter((a) => a !== null).length;
  const pick = (i: number, v: number | null) => save({ ...draft, answers: draft.answers.map((a, k) => (k === i ? v : a)) });
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (!confirm(answered < n ? t.confirmBlank(n - answered) : t.confirm)) return;
    void send(draft);
  };
  return (
    <form onSubmit={submit} data-testid="quiz-form">
      <div className="sticky top-0 z-10 -mx-4 mb-4 flex items-center gap-4 border-b border-slate-200 bg-white/95 px-4 py-2 text-sm backdrop-blur">
        <span className="font-medium text-slate-700" data-testid="quiz-progress">
          {t.answered(answered, n)}
        </span>
        {secondsLeft !== null && (
          <span className={`ml-auto font-mono tabular-nums ${secondsLeft < 120 ? 'font-semibold text-red-700' : 'text-slate-700'}`} role="timer">
            {t.left} {clock(secondsLeft)}
          </span>
        )}
      </div>
      <ol className="space-y-5">
        {quiz.questions.map((q, i) => (
          <li key={i}>
            {q.intro && <div className="mb-3 whitespace-pre-line rounded-lg border border-slate-200 bg-slate-50 p-4 text-sm leading-relaxed text-slate-800">{q.intro}</div>}
            <fieldset className="card p-4">
              <legend className="sr-only">
                {t.question} {i + 1}
              </legend>
              <p className="font-medium text-ink">
                {i + 1}. {q.enunciado}
              </p>
              <div className="mt-3 space-y-1.5">
                {q.opciones.map((o, j) => (
                  <label key={j} className={`flex cursor-pointer gap-3 rounded-lg border px-3 py-2 text-sm ${draft.answers[i] === j ? 'border-brand-600 bg-brand-50 text-ink' : 'border-slate-200 text-slate-700 hover:border-slate-400'}`}>
                    <input type="radio" className="mt-0.5" name={`q${i}`} checked={draft.answers[i] === j} onChange={() => pick(i, j)} />
                    <span>
                      <span className="mr-1 font-mono">{LETTERS[j].toLowerCase()})</span>
                      {o}
                    </span>
                  </label>
                ))}
              </div>
              {draft.answers[i] !== null && (
                <button type="button" className="mt-2 text-xs text-slate-500 underline" onClick={() => pick(i, null)}>
                  {t.clear}
                </button>
              )}
            </fieldset>
          </li>
        ))}
      </ol>
      <div className="mt-6 space-y-3">
        <ErrorBox error={error} />
        <button className="btn-primary" disabled={busy}>
          {busy ? t.sending : t.send}
        </button>
      </div>
    </form>
  );
}

export default function QuizPage() {
  const { code: urlCode } = useParams();
  const nav = useNavigate();
  const code = cleanQuizCode(urlCode ?? '');
  const [typed, setTyped] = useState('');
  const [data, setData] = useState<PublicQuiz | null>(null);
  const [error, setError] = useState('');
  const [locale, setLocale] = useState<Locale>(detectLocale);
  const t = STR[locale];

  useEffect(() => {
    if (!code) return;
    let alive = true;
    setData(null);
    setError('');
    fetchQuiz(code)
      .then((d) => alive && setData(d))
      .catch(() => alive && setError(STR[detectLocale()].error));
    return () => {
      alive = false;
    };
  }, [code]);
  const title = useMemo(() => (data && data.status !== 'not_found' ? data.title : t.enterTitle), [data, t]);
  useEffect(() => {
    document.title = `${title} · Korrige`;
  }, [title]);

  return (
    <div className="min-h-screen bg-bone-100">
      <header className="border-b border-slate-200 bg-white">
        <div className="mx-auto flex max-w-3xl items-center px-4 py-3">
          <a href={LOCALE_PATH[locale]} className="text-xl">
            <Logo />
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
        <h1 className="text-2xl font-semibold">{title}</h1>
        {data?.status === 'open' && <p className="mt-1 text-sm text-slate-600">{data.org}</p>}
        <div className="mt-5">
          <ErrorBox error={error} />
          {!code ? (
            <form
              className="flex flex-wrap items-end gap-3"
              onSubmit={(e) => {
                e.preventDefault();
                if (cleanQuizCode(typed).length === 8) nav(`/e/${cleanQuizCode(typed)}`);
              }}
            >
              <label className="block">
                <span className="label">{t.code}</span>
                <input className="input w-56 font-mono uppercase tracking-widest" value={typed} onChange={(e) => setTyped(cleanQuizCode(e.target.value))} maxLength={8} autoFocus autoComplete="off" autoCapitalize="characters" spellCheck={false} placeholder="ABCD2345" />
                <span className="mt-1 block text-xs text-slate-500">{t.enterIntro}</span>
              </label>
              <button className="btn-primary mb-5">{t.go}</button>
            </form>
          ) : !data ? (
            !error && <Spinner />
          ) : data.status === 'not_found' ? (
            <div className="card p-5 text-sm text-slate-700" data-testid="quiz-not-found">
              <b>{t.notFound}</b> {t.notFoundHelp}
            </div>
          ) : data.status === 'closed' ? (
            <div className="card p-5 text-sm text-slate-700" data-testid="quiz-closed">
              {t.closed}
            </div>
          ) : (
            <Exam key={code} code={code} quiz={data} t={t} />
          )}
        </div>
        <p className="mt-10 text-xs text-slate-400">{t.about}</p>
      </main>
    </div>
  );
}
