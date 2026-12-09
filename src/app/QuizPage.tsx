/**
 * Portal del alumno: korrige.es/e/CÓDIGO. Sin cuenta: el alumno escribe su nombre (o su código
 * personal, si el examen es solo para la lista de alumnos), contesta el examen que ha preparado
 * su profesor y lo envía. El tipo test se corrige en el servidor al enviar; los casos de
 * desarrollo los corrige la IA en ese momento. Las respuestas correctas solo llegan después de enviar.
 */
import { FormEvent, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { BrandLogo, ErrorBox, Spinner } from '../components/ui';
import { Brand, applyBrand } from '../lib/brand';
import { ENABLED_LOCALES, LOCALE_NAMES, LOCALE_PATH, Locale, detectLocale, saveLocale, studentLocale } from '../i18n';
import type { Grading } from '../lib/ai';
import { Answer, AttemptView, PublicQuestion, PublicQuiz, cleanPin, cleanQuizCode, fetchAttempt, fetchQuiz, gradeAttempt, submitQuiz } from '../lib/quiz';

type Open = Extract<PublicQuiz, { status: 'open' }>;
const LETTERS = 'ABCDE';
const isCase = (q: PublicQuestion) => q.tipo === 'desarrollo';
const comma = (n: number) => String(n).replace('.', ',');

const STR = {
  es: {
    pinTitle: 'Tu código personal',
    pinHelp: 'Este examen es solo para alumnos de la lista. Escribe el código personal que te ha dado tu profesor.',
    pinBad: 'Ese código no es válido para este examen. Revísalo o pregunta a tu profesor.',
    hello: (n: string) => `Hola, ${n}.`,
    attempt: (a: number, m: number) => `Intento ${a} de ${m}.`,
    noAttempts: 'Ya has usado todos los intentos de este examen.',
    lastResult: 'Tu último resultado',
    cases: (n: number) => (n === 1 ? '1 caso práctico de desarrollo: escribes tu respuesta y se corrige al enviar.' : `${n} casos prácticos de desarrollo: escribes tus respuestas y se corrigen al enviar.`),
    mixed: (t: number) => `${t} preguntas tipo test, con una sola respuesta correcta en cada una.`,
    weight: (p: number) => `Los casos prácticos cuentan un ${p} % de la nota.`,
    yourAnswer: 'Tu respuesta',
    write: 'Escribe aquí tu respuesta',
    chars: (n: number) => `${n} caracteres`,
    grading: 'Corrigiendo tu caso práctico… suele tardar alrededor de un minuto. No cierres esta página.',
    gradeLater: 'Tu examen está enviado y guardado. La corrección del caso práctico todavía no está lista.',
    retry: 'Comprobar de nuevo',
    provisional: 'Nota provisional: falta la corrección de los casos prácticos.',
    inReview: 'Tu examen está enviado. Tu profesor está revisando la corrección del caso práctico: vuelve a abrir este enlace más tarde para ver tu nota.',
    caseMark: 'Nota del caso',
    summary: 'Valoración',
    criteria: 'Criterios',
    good: 'Lo que has hecho bien',
    errors: 'Errores',
    advice: 'Para mejorar',
    noAnswer: 'No has contestado este caso.',
    testPart: 'Tipo test',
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
    email: 'Correo electrónico',
    phone: 'Teléfono (opcional)',
    consent: (org: string) => `Acepto que ${org} use mi correo y mi teléfono para contactar conmigo e informarme de sus cursos.`,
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
    backPortal: '← Volver a mi curso',
  },
  ca: {
    pinTitle: 'El teu codi personal',
    pinHelp: 'Aquest examen és només per als alumnes de la llista. Escriu el codi personal que t’ha donat el professor.',
    pinBad: 'Aquest codi no és vàlid per a aquest examen. Revisa’l o pregunta-ho al professor.',
    hello: (n: string) => `Hola, ${n}.`,
    attempt: (a: number, m: number) => `Intent ${a} de ${m}.`,
    noAttempts: 'Ja has fet servir tots els intents d’aquest examen.',
    lastResult: 'El teu últim resultat',
    cases: (n: number) => (n === 1 ? '1 cas pràctic de desenvolupament: escrius la teva resposta i es corregeix en enviar.' : `${n} casos pràctics de desenvolupament: escrius les teves respostes i es corregeixen en enviar.`),
    mixed: (t: number) => `${t} preguntes tipus test, amb una sola resposta correcta a cadascuna.`,
    weight: (p: number) => `Els casos pràctics compten un ${p} % de la nota.`,
    yourAnswer: 'La teva resposta',
    write: 'Escriu aquí la teva resposta',
    chars: (n: number) => `${n} caràcters`,
    grading: 'S’està corregint el teu cas pràctic… sol trigar al voltant d’un minut. No tanquis aquesta pàgina.',
    gradeLater: 'El teu examen està enviat i desat. La correcció del cas pràctic encara no està llesta.',
    retry: 'Torna-ho a comprovar',
    provisional: 'Nota provisional: falta la correcció dels casos pràctics.',
    inReview: 'El teu examen està enviat. El professor està revisant la correcció del cas pràctic: torna a obrir aquest enllaç més tard per veure la teva nota.',
    caseMark: 'Nota del cas',
    summary: 'Valoració',
    criteria: 'Criteris',
    good: 'El que has fet bé',
    errors: 'Errors',
    advice: 'Per millorar',
    noAnswer: 'No has contestat aquest cas.',
    testPart: 'Tipus test',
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
    email: 'Correu electrònic',
    phone: 'Telèfon (opcional)',
    consent: (org: string) => `Accepto que ${org} faci servir el meu correu i el meu telèfon per contactar amb mi i informar-me dels seus cursos.`,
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
    backPortal: '← Torna al meu curs',
  },
  en: {
    pinTitle: 'Your personal code',
    pinHelp: 'This exam is only for students on the list. Enter the personal code your teacher gave you.',
    pinBad: 'That code is not valid for this exam. Check it or ask your teacher.',
    hello: (n: string) => `Hello, ${n}.`,
    attempt: (a: number, m: number) => `Attempt ${a} of ${m}.`,
    noAttempts: 'You have used all your attempts for this exam.',
    lastResult: 'Your latest result',
    cases: (n: number) => (n === 1 ? '1 written case study: you write your answer and it is marked when you submit.' : `${n} written case studies: you write your answers and they are marked when you submit.`),
    mixed: (t: number) => `${t} multiple-choice questions, with only one correct answer each.`,
    weight: (p: number) => `The case studies count for ${p}% of the mark.`,
    yourAnswer: 'Your answer',
    write: 'Write your answer here',
    chars: (n: number) => `${n} characters`,
    grading: 'Marking your case study… this usually takes about a minute. Do not close this page.',
    gradeLater: 'Your exam has been submitted and saved. The case study marking is not ready yet.',
    retry: 'Check again',
    provisional: 'Provisional mark: the case studies have not been marked yet.',
    inReview: 'Your exam has been submitted. Your teacher is reviewing the case study marking: open this link again later to see your mark.',
    caseMark: 'Case mark',
    summary: 'Assessment',
    criteria: 'Criteria',
    good: 'What you did well',
    errors: 'Errors',
    advice: 'To improve',
    noAnswer: 'You did not answer this case.',
    testPart: 'Multiple choice',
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
    email: 'Email',
    phone: 'Phone (optional)',
    consent: (org: string) => `I agree that ${org} may use my email and phone to contact me and tell me about its courses.`,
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
    backPortal: '← Back to my course',
  },
} satisfies Record<Locale, unknown>;
type T = (typeof STR)['es'];

/** Fracción legible: 0,3333 → «1/3». */
const fraction = (p: number) => {
  for (const d of [2, 3, 4, 5, 6]) if (Math.abs(p - 1 / d) < 0.002) return `1/${d}`;
  return comma(Math.round(p * 100) / 100);
};
const clock = (s: number) => `${Math.floor(Math.max(0, s) / 60)}:${String(Math.max(0, s) % 60).padStart(2, '0')}`;

interface Draft {
  name: string;
  group: string;
  contact?: { email: string; phone: string; consent: boolean };
  answers: Answer[];
  /** Momento en que pulsó «Empezar» (ms). */
  startedAt: number;
  /** Resultado, si ya lo envió desde este dispositivo. */
  done?: AttemptView;
}
const draftKey = (code: string, pin: string) => `korrige-quiz-${code}${pin ? `-${pin}` : ''}`;
function readDraft(code: string, pin: string, n: number): Draft | null {
  try {
    const d = JSON.parse(localStorage.getItem(draftKey(code, pin)) ?? 'null') as Draft | null;
    return d && Array.isArray(d.answers) && d.answers.length === n ? d : null;
  } catch {
    return null;
  }
}
function writeDraft(code: string, pin: string, d: Draft | null) {
  try {
    if (d) localStorage.setItem(draftKey(code, pin), JSON.stringify(d));
    else localStorage.removeItem(draftKey(code, pin));
  } catch {
    /* sin almacenamiento: se pierde el borrador si recarga, nada más */
  }
}

/** Valoración de la IA de un caso de desarrollo. */
function Feedback({ g, t }: { g: Grading; t: T }) {
  return (
    <div className="mt-3 space-y-3 rounded-lg border border-slate-200 bg-slate-50 p-4 text-sm text-slate-700" data-testid="quiz-feedback">
      <p>
        <span className="label-mono text-slate-500">{t.caseMark}</span>{' '}
        <b className={`text-lg ${g.nota >= 5 ? 'text-emerald-700' : 'text-red-700'}`}>{comma(g.nota)}</b> <span className="text-slate-500">/ 10</span>
      </p>
      <p>
        <b>{t.summary}:</b> {g.resumen}
      </p>
      {g.criterios.length > 0 && (
        <div>
          <b>{t.criteria}</b>
          <ul className="mt-1 space-y-1">
            {g.criterios.map((c, i) => (
              <li key={i}>
                <span className="font-medium">
                  {c.criterio} — {comma(c.puntos)} / {comma(c.puntos_max)}
                </span>
                <span className="block text-slate-600">{c.comentario}</span>
              </li>
            ))}
          </ul>
        </div>
      )}
      {g.aciertos.length > 0 && (
        <div>
          <b className="text-emerald-800">{t.good}</b>
          <ul className="mt-1 list-disc pl-5">
            {g.aciertos.map((x, i) => (
              <li key={i}>{x}</li>
            ))}
          </ul>
        </div>
      )}
      {g.errores.length > 0 && (
        <div>
          <b className="text-red-800">{t.errors}</b>
          <ul className="mt-1 list-disc pl-5">
            {g.errores.map((x, i) => (
              <li key={i}>
                {x.descripcion}
                {x.fundamento && <span className="block text-slate-600">{x.fundamento}</span>}
              </li>
            ))}
          </ul>
        </div>
      )}
      {g.recomendaciones.length > 0 && (
        <div>
          <b>{t.advice}</b>
          <ul className="mt-1 list-disc pl-5">
            {g.recomendaciones.map((x, i) => (
              <li key={i}>{x}</li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}

/** Resultado de un intento. Si faltan casos por corregir, pide la corrección y espera. */
function Result({ questions, result, onUpdate, t }: { questions: PublicQuestion[]; result: AttemptView; onUpdate: (r: AttemptView) => void; t: T }) {
  const [grading, setGrading] = useState(false);
  const [later, setLater] = useState(false);
  const running = useRef(false);
  const grade = useCallback(async () => {
    if (running.current) return;
    running.current = true;
    setGrading(true);
    setLater(false);
    try {
      let r = await gradeAttempt(result.attempt_id, result.token);
      // otra pestaña (o el profesor) ya lo está corrigiendo: se espera y se consulta
      for (let i = 0; !r.ok && r.error === 'grading_in_progress' && i < 12; i++) {
        await new Promise((ok) => setTimeout(ok, 10_000));
        const v = await fetchAttempt(result.attempt_id, result.token);
        if (v.status === 'ok' && !v.pending) r = { ok: true, result: v };
      }
      if (r.ok) onUpdate(r.result);
      else setLater(true);
    } catch {
      setLater(true);
    } finally {
      running.current = false;
      setGrading(false);
    }
  }, [result.attempt_id, result.token, onUpdate]);
  useEffect(() => {
    // a la espera de que el profesor publique: al volver a abrir la página se consulta si ya está
    if (result.in_review)
      void fetchAttempt(result.attempt_id, result.token)
        .then((v) => v.status === 'ok' && !v.in_review && onUpdate(v))
        .catch(() => undefined);
    if (result.pending) void grade();
    // solo al montar o al cambiar de intento
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [result.attempt_id]);

  const nCases = questions.filter(isCase).length;
  const tone = result.pending || result.in_review ? 'text-slate-500' : result.score >= 5 ? 'text-emerald-700' : 'text-red-700';
  return (
    <div data-testid="quiz-result">
      <div className="card p-6 text-center">
        <p className="label-mono text-slate-500">{t.sent}</p>
        <p className="mt-1 text-sm text-slate-600">{result.name}</p>
        {result.pending ? (
          <div className="mt-4" data-testid="quiz-pending">
            {grading ? <Spinner label={t.grading} /> : <p className="text-sm text-slate-700">{later ? t.gradeLater : t.provisional}</p>}
            {!grading && (
              <button className="btn mt-3" onClick={() => void grade()}>
                {t.retry}
              </button>
            )}
          </div>
        ) : result.in_review ? (
          <p className="mx-auto mt-4 max-w-md text-sm text-slate-700" data-testid="quiz-in-review">
            {t.inReview}
          </p>
        ) : (
          <>
            <p className="mt-4 text-sm text-slate-600">{t.score}</p>
            <p className={`display text-6xl ${tone}`} data-testid="quiz-score">
              {comma(result.score)} <span className="text-lg text-slate-500">/ 10</span>
            </p>
          </>
        )}
        {result.total > 0 && (
          <p className="mt-3 text-sm text-slate-700">
            {nCases > 0 && result.test_score !== null && (
              <>
                {t.testPart}: <b>{comma(result.test_score)}</b> ·{' '}
              </>
            )}
            {t.right}: <b>{result.n_correct}</b> · {t.wrong}: <b>{result.n_wrong}</b> · {t.blank}: <b>{result.n_blank}</b>
          </p>
        )}
        <p className="mt-2 text-xs text-slate-500">{result.review ? t.official : t.noReview}</p>
      </div>
      {result.review && (
        <section className="mt-6">
          <h2 className="text-lg font-semibold">{t.review}</h2>
          <ol className="mt-3 space-y-4">
            {questions.map((q, i) => {
              const rv = result.review![i];
              const mine = result.answers[i];
              if (rv.tipo === 'desarrollo')
                return (
                  <li key={i} className="card p-4">
                    <p className="whitespace-pre-line font-medium text-ink">
                      {i + 1}. {q.intro.split('\n')[0]}
                    </p>
                    <details className="mt-2 text-sm">
                      <summary className="cursor-pointer text-brand-800">{t.yourAnswer}</summary>
                      <p className="mt-2 whitespace-pre-line text-slate-700">{typeof mine === 'string' && mine ? mine : t.noAnswer}</p>
                    </details>
                    {rv.grading ? <Feedback g={rv.grading} t={t} /> : !result.pending && !result.in_review && <p className="mt-2 text-sm font-medium text-amber-800">{t.noAnswer}</p>}
                  </li>
                );
              const ok = rv.correcta;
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
                  {rv.fundamento && (
                    <p className="mt-2 text-sm text-slate-700">
                      <b>{t.basis}:</b> {rv.fundamento}
                    </p>
                  )}
                  {rv.explicacion && <p className="mt-1 text-sm text-slate-600">{rv.explicacion}</p>}
                </li>
              );
            })}
          </ol>
        </section>
      )}
    </div>
  );
}

function Exam({ code, pin, quiz, t }: { code: string; pin: string; quiz: Open; t: T }) {
  const n = quiz.questions.length;
  const nCases = quiz.questions.filter(isCase).length;
  const nTest = n - nCases;
  const [draft, setDraft] = useState<Draft | null>(() => readDraft(code, pin, n));
  const [name, setName] = useState('');
  const [group, setGroup] = useState('');
  const [email, setEmail] = useState('');
  const [phone, setPhone] = useState('');
  const [consent, setConsent] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [now, setNow] = useState(() => Date.now());
  /** Viendo el último intento guardado en el servidor (alumno de la lista, desde otro dispositivo). */
  const [showLast, setShowLast] = useState(false);
  const [last, setLast] = useState(quiz.last);
  const sending = useRef(false);

  const save = useCallback(
    (d: Draft | null) => {
      setDraft(d);
      writeDraft(code, pin, d);
    },
    [code, pin],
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
        const r = await submitQuiz(code, pin, d.name, d.group, d.answers, d.contact);
        if (r.status === 'ok') {
          save({ ...d, done: r });
          window.scrollTo({ top: 0 });
        } else setError(r.status === 'closed' ? t.closed : r.status === 'full' ? t.full : r.status === 'no_attempts' ? t.noAttempts : r.status === 'bad_pin' ? t.pinBad : r.status === 'not_found' ? t.notFound : t.error);
      } catch {
        setError(t.error);
      } finally {
        sending.current = false;
        setBusy(false);
      }
    },
    [code, pin, save, t],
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

  const used = quiz.attempts_used + (draft?.done && draft.done.attempt_id !== quiz.last?.attempt_id ? 1 : 0);
  const canRetry = quiz.access === 'roster' && (quiz.max_attempts === null || used < quiz.max_attempts);

  if (draft?.done)
    return (
      <>
        <Result questions={quiz.questions} result={draft.done} onUpdate={(r) => save({ ...draft, done: r })} t={t} />
        {canRetry && !draft.done.pending && (
          <button className="btn mt-6" onClick={() => save(null)}>
            {t.start} ({t.attempt(used + 1, quiz.max_attempts ?? used + 1)})
          </button>
        )}
      </>
    );
  if (showLast && last)
    return (
      <>
        <button className="btn btn-sm mb-4" onClick={() => setShowLast(false)}>
          ←
        </button>
        <Result questions={quiz.questions} result={last} onUpdate={setLast} t={t} />
      </>
    );

  if (!draft) {
    const who = quiz.student?.name ?? name.trim();
    const start = (e: FormEvent) => {
      e.preventDefault();
      if (!who) return;
      setNow(Date.now());
      save({ name: who, group: quiz.student?.group ?? group.trim(), ...(quiz.ask_contact ? { contact: { email: email.trim(), phone: phone.trim(), consent } } : {}), answers: Array(n).fill(null), startedAt: Date.now() });
    };
    return (
      <form onSubmit={start} className="card max-w-xl space-y-4 p-6" data-testid="quiz-start">
        {quiz.student && (
          <p className="text-base font-semibold text-ink">
            {t.hello(quiz.student.name)} {quiz.max_attempts !== null && <span className="text-sm font-normal text-slate-600">{t.attempt(quiz.attempts_used + 1, quiz.max_attempts)}</span>}
          </p>
        )}
        <ul className="list-disc space-y-1 pl-5 text-sm text-slate-700">
          {nTest > 0 && <li>{nCases ? t.mixed(nTest) : t.info(nTest)}</li>}
          {nCases > 0 && <li>{t.cases(nCases)}</li>}
          {nCases > 0 && nTest > 0 && <li>{t.weight(Math.round(quiz.case_weight * 100))}</li>}
          <li>{quiz.minutes ? t.time(quiz.minutes) : t.noTime}</li>
          {nTest > 0 && <li>{quiz.penalty > 0 ? t.penalty(fraction(quiz.penalty)) : t.noPenalty}</li>}
        </ul>
        {!quiz.student && (
          <>
            <label className="block">
              <span className="label">{t.name}</span>
              <input className="input" value={name} onChange={(e) => setName(e.target.value)} maxLength={80} required autoFocus autoComplete="name" />
              {!quiz.ask_contact && <span className="mt-1 block text-xs text-slate-500">{t.nameHelp}</span>}
            </label>
            {quiz.ask_contact ? (
              <div className="space-y-3" data-testid="quiz-contact">
                <label className="block">
                  <span className="label">{t.email}</span>
                  <input type="email" className="input" value={email} onChange={(e) => setEmail(e.target.value)} maxLength={200} required autoComplete="email" />
                </label>
                <label className="block">
                  <span className="label">{t.phone}</span>
                  <input type="tel" className="input" value={phone} onChange={(e) => setPhone(e.target.value)} maxLength={30} autoComplete="tel" />
                </label>
                <label className="flex items-start gap-2 text-sm text-slate-700">
                  <input type="checkbox" className="mt-1" checked={consent} onChange={(e) => setConsent(e.target.checked)} required />
                  <span>{t.consent(quiz.org)}</span>
                </label>
              </div>
            ) : (
              <label className="block">
                <span className="label">{t.group}</span>
                <input className="input" value={group} onChange={(e) => setGroup(e.target.value)} maxLength={80} />
              </label>
            )}
          </>
        )}
        <div className="flex flex-wrap gap-2">
          <button className="btn-primary">{t.start}</button>
          {last && (
            <button type="button" className="btn" onClick={() => setShowLast(true)}>
              {t.lastResult}
            </button>
          )}
        </div>
        {!quiz.ask_contact && <p className="text-xs text-slate-500">{t.privacy}</p>}
      </form>
    );
  }

  const filled = (a: Answer) => (typeof a === 'string' ? a.trim().length > 0 : a !== null);
  const answered = draft.answers.filter(filled).length;
  const pick = (i: number, v: Answer) => save({ ...draft, answers: draft.answers.map((a, k) => (k === i ? v : a)) });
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
              <p className="whitespace-pre-line font-medium text-ink">
                {isCase(q) ? q.enunciado : `${i + 1}. ${q.enunciado}`}
              </p>
              {isCase(q) ? (
                <label className="mt-3 block">
                  <span className="label">{t.yourAnswer}</span>
                  <textarea className="input min-h-[14rem]" data-testid={`quiz-case-${i}`} value={typeof draft.answers[i] === 'string' ? (draft.answers[i] as string) : ''} onChange={(e) => pick(i, e.target.value)} maxLength={20000} placeholder={t.write} />
                  <span className="mt-1 block text-xs text-slate-500">{t.chars(typeof draft.answers[i] === 'string' ? (draft.answers[i] as string).length : 0)}</span>
                </label>
              ) : (
                <>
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
                </>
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
  const { code: urlCode, pin: urlPin } = useParams();
  const [brand, setBrand] = useState<Brand | null>(null);
  const nav = useNavigate();
  // si viene del portal del curso, se le ofrece volver a él
  const portal = cleanQuizCode(new URLSearchParams(location.search).get('portal') ?? '');
  const portalHref = portal.length === 8 && urlPin ? `/p/${portal}/${urlPin}` : '';
  const code = cleanQuizCode(urlCode ?? '');
  const pin = cleanPin(urlPin ?? '');
  const [typed, setTyped] = useState('');
  const [typedPin, setTypedPin] = useState('');
  const [data, setData] = useState<PublicQuiz | null>(null);
  const [error, setError] = useState('');
  const [locale, setLocale] = useState<Locale>(detectLocale);
  const t = STR[locale];

  useEffect(() => {
    if (!code) return;
    let alive = true;
    setData(null);
    setError('');
    fetchQuiz(code, pin)
      .then((d) => {
        if (!alive) return;
        setData(d);
        // el idioma del curso manda mientras el alumno no haya elegido otro
        if ('lang' in d) setLocale(studentLocale(d.lang));
        // marca de la academia: su color y su logotipo
        const b = 'brand' in d ? (d.brand ?? null) : null;
        setBrand(b);
        applyBrand(b?.color);
      })
      .catch(() => alive && setError(STR[detectLocale()].error));
    return () => {
      alive = false;
    };
  }, [code, pin]);
  const title = useMemo(() => (data && data.status !== 'not_found' ? data.title : t.enterTitle), [data, t]);
  useEffect(() => {
    document.title = `${title} · Korrige`;
  }, [title]);
  const org = data && 'org' in data ? data.org : '';
  const pinForm = (
    <form
      className="card max-w-xl space-y-3 p-6"
      data-testid="quiz-pin"
      onSubmit={(e) => {
        e.preventDefault();
        if (cleanPin(typedPin).length === 6) nav(`/e/${code}/${cleanPin(typedPin)}`);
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
        <h1 className="text-2xl font-semibold">{title}</h1>
        {org && <p className="mt-1 text-sm text-slate-600">{org}</p>}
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
          ) : data.status === 'need_pin' ? (
            pinForm
          ) : data.status === 'bad_pin' ? (
            <div className="space-y-4">
              <div className="card p-5 text-sm text-red-800" data-testid="quiz-bad-pin">
                {t.pinBad}
              </div>
              {pinForm}
            </div>
          ) : data.status === 'open' ? (
            <Exam key={`${code}-${pin}`} code={code} pin={pin} quiz={data} t={t} />
          ) : (
            <div className="space-y-5">
              <div className="card p-5 text-sm text-slate-700" data-testid={data.status === 'closed' ? 'quiz-closed' : 'quiz-no-attempts'}>
                {data.status === 'closed' ? t.closed : t.noAttempts}
              </div>
              {data.last && data.questions && <Result questions={data.questions} result={data.last} onUpdate={(r) => setData({ ...data, last: r })} t={t} />}
            </div>
          )}
        </div>
        {portalHref && (
          <p className="mt-8">
            <a className="btn" href={portalHref} data-testid="quiz-back-portal">
              {t.backPortal}
            </a>
          </p>
        )}
        <p className="mt-10 text-xs text-slate-400">{t.about}</p>
      </main>
    </div>
  );
}
