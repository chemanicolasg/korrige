/** Exámenes en línea: el profesor los monta con preguntas del banco, comparte el enlace y ve los resultados. */
import { FormEvent, useCallback, useEffect, useMemo, useState } from "react";
import { Empty, ErrorBox, Field, Modal, Notice, Spinner, fmtDateTime, fmtNum } from "../../components/ui";
import { tr } from "../../i18n/app";
import { AiFolder, AiItem, aiErrorMessage } from "../../lib/ai";
import { Enrollment, Quiz, QuizAttempt, Student, attemptsCsv, courseStudents, isCase, isEmail, parseRoster, splitPreview, quizStats, quizUrl } from "../../lib/quiz";

import { useSession } from "../AuthContext";
import NewExam, { PENALTIES } from "./NewExam";
import { PortalBox, StudentProfile } from "./StudentTools";

const LETTERS = "ABCDE";
const bar = (pct: number) => (pct < 50 ? "bg-red-600" : pct < 70 ? "bg-amber-600" : "bg-emerald-600");

type Course = { id: string; name: string } | null;

/**
 * Alumnos. Dentro de un curso: sus matriculados (añadir a alguien lo matricula; si ya estaba en la
 * lista de la organización, conserva su código). Fuera de un curso: toda la lista de la organización.
 */
function Students({ all, enrollments, course, courseFolder, folders, items, quizzes, onBack, backLabel, onChanged, onFolderChanged }: { backLabel: string; all: Student[]; enrollments: Enrollment[]; course: Course; courseFolder: AiFolder | null; folders: AiFolder[]; items: AiItem[]; quizzes: Quiz[]; onBack: () => void; onChanged: () => Promise<void>; onFolderChanged: () => Promise<void> }) {
  const { db, org } = useSession();
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [copied, setCopied] = useState(false);
  const [profile, setProfile] = useState<Student | null>(null);
  const [notice, setNotice] = useState("");
  const [left, setLeft] = useState<number | null>(null);
  useEffect(() => {
    db.rpc<number>("student_invites_left", { p_org: org.id }).then(setLeft).catch(() => setLeft(null));
  }, [db, org.id, all]);
  const students = useMemo(() => courseStudents(all, enrollments, course?.id), [all, enrollments, course]);
  const same = (s: Student, p: { name: string; group_label: string }) => s.name.toLowerCase() === p.name.toLowerCase() && s.group_label.toLowerCase() === p.group_label.toLowerCase();
  const parsed = useMemo(() => parseRoster(text), [text]);
  const fresh = parsed.filter((p) => !students.some((s) => same(s, p)));
  async function add(e: FormEvent) {
    e.preventDefault();
    if (!fresh.length) return;
    setBusy(true);
    setError("");
    try {
      // quien ya está en la lista de la organización no se duplica: se le matricula con su mismo código
      const known = fresh.map((p) => all.find((s) => same(s, p))).filter((s): s is Student => !!s);
      const unknown = fresh.filter((p) => !all.some((s) => same(s, p)));
      const created = unknown.length ? await db.insert<Student>("ai_students", unknown.map((p) => ({ org_id: org.id, name: p.name, group_label: p.group_label, email: p.email ?? null }))) : [];
      // a quien ya estaba y no tenía correo, se le pone el que venga en la lista
      for (const p of fresh) {
        const s = all.find((x) => same(x, p));
        if (s && p.email && !s.email) await db.update("ai_students", { id: s.id }, { email: p.email });
      }
      if (course) await db.insert("ai_enrollments", [...known, ...created].map((s) => ({ org_id: org.id, student_id: s.id, folder_id: course.id })));
      setText("");
      await onChanged();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }
  async function saveEmail(s: Student, value: string) {
    const email = value.trim().toLowerCase();
    if (email === (s.email ?? "")) return;
    if (email && !isEmail(email)) return setError(tr("«{email}» no parece un correo válido.", { email }));
    setError("");
    try {
      await db.update("ai_students", { id: s.id }, { email: email || null });
      await onChanged();
    } catch (err) {
      setError((err as Error).message);
    }
  }
  /** Envía por correo el acceso (enlace personal y código) a los alumnos indicados. */
  async function invite(list: Student[]) {
    if (!course || !list.length) return;
    if (!confirm(tr("Se enviará un correo con su enlace y su código personal a {n} alumnos, en nombre de {org}. ¿Continuar?", { n: list.length, org: org.name }))) return;
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const r = await db.invoke<{ sent: number; failed: number; waiting: number; over_quota: number; left: number }>("student-invite", { course_id: course.id, student_ids: list.map((s) => s.id) });
      setNotice(
        [
          tr("Correos enviados: {n}.", { n: r.sent }),
          r.waiting ? tr("{n} ya lo habían recibido hace menos de 10 minutos.", { n: r.waiting }) : "",
          r.over_quota ? tr("{n} se han quedado sin enviar por el límite de 50 correos al día: vuelve a enviarlos mañana.", { n: r.over_quota }) : "",
          r.failed ? tr("{n} han fallado: revisa esas direcciones.", { n: r.failed }) : "",
        ]
          .filter(Boolean)
          .join(" "),
      );
      await onChanged();
    } catch (err) {
      const code = (err as Error).message;
      setError(
        code === "rate_org"
          ? tr("Habéis llegado al límite de 50 correos de acceso al día. Mañana podréis enviar más.")
          : code === "portal_closed"
            ? tr("Abre primero el portal del alumno: el correo lleva el enlace a su portal.")
            : code === "no_emails"
              ? tr("Ninguno de esos alumnos tiene correo.")
              : code === "email_not_configured" || code === "email_failed"
                ? tr("No se ha podido enviar el correo. Vuelve a probar en unos minutos.")
                : code,
      );
    } finally {
      setBusy(false);
    }
  }
  const withEmail = students.filter((s) => s.email);
  const pendingInvite = withEmail.filter((s) => !s.invited_at);
  async function remove(s: Student) {
    if (!confirm(course ? tr("¿Quitar a {name} de este curso? Sus resultados se conservan y sigue en la lista de la organización.", { name: s.name }) : tr("¿Quitar a {name} de la lista? Sus resultados se conservan, pero su código dejará de funcionar.", { name: s.name }))) return;
    try {
      if (course) await db.remove("ai_enrollments", { student_id: s.id, folder_id: course.id });
      else await db.remove("ai_students", { id: s.id });
      await onChanged();
    } catch (err) {
      setError((err as Error).message);
    }
  }
  if (profile) return <StudentProfile student={profile} quizzes={quizzes} onBack={() => setProfile(null)} />;
  return (
    <div className="space-y-4" data-testid="quiz-students">
      <div className="flex flex-wrap items-center gap-2">
        {backLabel && (
          <button className="btn btn-sm" onClick={onBack}>
            ← {backLabel}
          </button>
        )}
        <h2 className="mr-auto text-lg font-semibold">{course ? tr("Alumnos de {curso} ({n})", { curso: course.name, n: students.length }) : tr("Alumnos ({n})", { n: students.length })}</h2>
        <button
          className="btn btn-sm"
          disabled={!students.length}
          onClick={async () => {
            await navigator.clipboard.writeText(students.map((s) => [s.name, s.group_label, s.pin].join("\t")).join("\n"));
            setCopied(true);
            setTimeout(() => setCopied(false), 2000);
          }}
        >
          {copied ? tr("Copiado") : tr("Copiar lista con códigos")}
        </button>
      </div>
      {course && <p className="text-sm text-slate-600">{tr("Estos son los alumnos matriculados en este curso: solo ellos pueden entrar en sus exámenes «solo para la lista».")}</p>}
      {courseFolder && <PortalBox course={courseFolder} students={students} folders={folders} items={items} onChanged={onFolderChanged} />}
      <Notice>{tr("Cada alumno tiene un código personal de 6 caracteres. Con él entra en los exámenes que sean solo para la lista: así sabes quién contesta y puedes limitar los intentos. El mismo código le vale para todos sus exámenes.")}</Notice>
      <ErrorBox error={error} />
      <form onSubmit={add} className="card space-y-3 p-5">
        <Field label={tr("Añadir alumnos")} hint={tr("Uno por línea: «Nombre», «Nombre; Grupo» o «Nombre; Grupo; correo». El correo es opcional: sirve para enviarles su acceso. Puedes pegar columnas de Excel.")}>
          <textarea className="input min-h-[7rem] font-mono text-xs" value={text} onChange={(e) => setText(e.target.value)} placeholder={"Laia Ferrer; Tarda; laia@correo.cat\nMarc Vidal; Tarda"} />
        </Field>
        <button className="btn-primary" disabled={busy || !fresh.length}>
          {tr("Añadir {n} alumnos", { n: fresh.length })}
        </button>
      </form>
      {notice && <Notice>{notice}</Notice>}
      {students.length > 0 && (
        <section className="card overflow-x-auto p-5">
          {course && (
            <div className="mb-3 flex flex-wrap items-center gap-2 text-sm" data-testid="student-invites">
              <span className="mr-auto text-slate-600">
                {courseFolder?.practice
                  ? tr("Envía a cada alumno un correo con el enlace a su portal y su código personal. Dirá que le invita {org}.", { org: org.name })
                  : tr("Para enviar los accesos por correo, abre primero el portal del alumno.")}
                {left !== null && <span className="ml-1 text-xs text-slate-500">{tr("Hoy podéis enviar {n} correos más (máximo 50 al día).", { n: left })}</span>}
              </span>
              <button className="btn-primary btn-sm" disabled={busy || !courseFolder?.practice || !pendingInvite.length || left === 0} onClick={() => void invite(pendingInvite)} data-testid="invite-pending">
                {tr("Enviar acceso por correo ({n})", { n: pendingInvite.length })}
              </button>
            </div>
          )}
          <table className="w-full">
            <thead className="border-b border-slate-200">
              <tr>
                {[tr("Alumno"), tr("Grupo"), tr("Correo"), tr("Código personal"), ""].map((h, i) => (
                  <th key={i} className="th">
                    {h}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {students.map((s) => (
                <tr key={s.id}>
                  <td className="td">
                    <button className="text-left font-medium text-brand-800 hover:underline" onClick={() => setProfile(s)}>
                      {s.name}
                    </button>
                  </td>
                  <td className="td text-slate-600">{s.group_label || "—"}</td>
                  <td className="td">
                    <input type="email" className="input w-56 max-w-full py-1 text-xs" defaultValue={s.email ?? ""} key={s.email ?? ""} placeholder={tr("sin correo")} aria-label={tr("Correo de {name}", { name: s.name })} onBlur={(e) => void saveEmail(s, e.target.value)} />
                    {s.email && course && (
                      <span className="mt-0.5 block text-xs text-slate-500">
                        {s.invited_at ? tr("Enviado el {fecha}", { fecha: fmtDateTime(s.invited_at) }) : tr("Sin enviar")}
                        {s.invited_at && courseFolder?.practice && (
                          <button className="ml-2 text-brand-800 hover:underline" disabled={busy} onClick={() => void invite([s])}>
                            {tr("Reenviar")}
                          </button>
                        )}
                      </span>
                    )}
                  </td>
                  <td className="td font-mono tracking-widest">{s.pin}</td>
                  <td className="td text-right">
                    <button className="text-xs text-red-700 hover:underline" onClick={() => void remove(s)}>
                      {tr("Quitar")}
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      )}
    </div>
  );
}

/** El profesor ajusta la nota de cada caso y la publica (o la corrige si ya estaba publicada). */
function PublishBar({ attempt, onDone }: { attempt: QuizAttempt; onDone: () => Promise<void> }) {
  const { db } = useSession();
  const cases = attempt.cases ?? [];
  const [notes, setNotes] = useState<Record<number, string>>(() => Object.fromEntries(cases.map((c) => [c.q, String(c.nota)])));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const review = attempt.status === "revision";
  const changed = cases.some((c) => Number(String(notes[c.q]).replace(",", ".")) !== Number(c.nota));
  async function publish() {
    setBusy(true);
    setError("");
    try {
      const list = cases.map((c) => ({ q: c.q, nota: String(notes[c.q] ?? c.nota).replace(",", ".") })).filter((x) => /^\d+(\.\d+)?$/.test(x.nota) && Number(x.nota) <= 10);
      if (list.length !== cases.length) throw new Error(tr("Cada nota tiene que ser un número entre 0 y 10."));
      const r = await db.rpc<{ status: string }>("quiz_publish", { p_attempt: attempt.id, p_notes: list.map((x) => ({ q: x.q, nota: Number(x.nota) })) });
      if (r.status !== "ok") throw new Error(tr("No se ha podido publicar la nota."));
      await onDone();
    } catch (e) {
      setError((e as Error).message);
      setBusy(false);
    }
  }
  return (
    <div className={`mb-3 rounded-lg border p-3 text-sm ${review ? "border-brand-300 bg-brand-50" : "border-slate-200 bg-slate-50"}`} data-testid="quiz-publish">
      <p className="text-slate-700">{review ? tr("El alumno todavía no ve su nota. Revisa la corrección de la IA, cambia la nota si hace falta y publícala.") : tr("Nota publicada. Puedes corregirla: el alumno verá la nueva.")}</p>
      <div className="mt-2 flex flex-wrap items-end gap-3">
        {cases.map((c, k) => (
          <label key={c.q} className="block text-xs text-slate-600">
            {tr("Nota del caso {n}", { n: k + 1 })}
            <input className="input mt-1 w-24 py-1.5" inputMode="decimal" value={notes[c.q] ?? ""} onChange={(e) => setNotes({ ...notes, [c.q]: e.target.value })} aria-label={tr("Nota del caso {n}", { n: k + 1 })} />
          </label>
        ))}
        {(review || changed) && (
          <button className="btn-primary btn-sm" disabled={busy} onClick={() => void publish()}>
            {review ? tr("Publicar nota") : tr("Guardar nota")}
          </button>
        )}
      </div>
      <ErrorBox error={error} />
    </div>
  );
}

function ShareBox({ quiz }: { quiz: Quiz }) {
  const [copied, setCopied] = useState(false);
  const url = quizUrl(quiz.code);
  return (
    <div className="flex flex-wrap items-center gap-2 rounded-lg bg-slate-50 px-3 py-2 text-sm">
      <span className="text-slate-600">{tr("Enlace para los alumnos:")}</span>
      <a href={url} target="_blank" rel="noreferrer" className="break-all font-mono text-brand-800 underline">
        {url.replace(/^https?:\/\//, "")}
      </a>
      <button
        className="btn btn-sm"
        onClick={async () => {
          await navigator.clipboard.writeText(url);
          setCopied(true);
          setTimeout(() => setCopied(false), 2000);
        }}
      >
        {copied ? tr("Copiado") : tr("Copiar enlace")}
      </button>
    </div>
  );
}

function QuizDetail({ quiz, students, hidden, onBack, onChanged }: { quiz: Quiz; students: Student[]; hidden: Set<string>; onBack: () => void; onChanged: () => Promise<void> }) {
  const { db } = useSession();
  const [attempts, setAttempts] = useState<QuizAttempt[] | null>(null);
  const [error, setError] = useState("");
  const [open, setOpen] = useState<QuizAttempt | null>(null);
  const load = useCallback(async () => {
    try {
      setAttempts((await db.select<QuizAttempt>("ai_quiz_attempts", { quiz_id: quiz.id }, { order: "submitted_at", asc: false, limit: 1000 })).filter((a) => !a.student_id || !hidden.has(a.student_id)));
      setError("");
    } catch (e) {
      setError((e as Error).message);
    }
  }, [db, quiz.id]);
  useEffect(() => void load(), [load]);
  const s = useMemo(() => quizStats(quiz, attempts ?? []), [quiz, attempts]);
  const [gradingBusy, setGradingBusy] = useState(false);
  const [copiedLinks, setCopiedLinks] = useState(false);
  const hasCases = quiz.questions.some(isCase);
  const hasContact = (attempts ?? []).some((a) => a.contact_email);
  const hasTest = quiz.questions.some((q) => !isCase(q));
  const pending = (attempts ?? []).filter((a) => a.status !== "corregido");
  // con lista de alumnos: quién puede entrar y quién falta
  const allowed = useMemo(() => (quiz.access === "roster" ? students.filter((x) => !quiz.group_filter || x.group_label.toLowerCase() === quiz.group_filter.toLowerCase()) : []), [quiz, students]);
  const missing = allowed.filter((x) => !(attempts ?? []).some((a) => a.student_id === x.id));
  /** Corrige con IA los intentos que quedaron pendientes (por ejemplo, si el alumno cerró la página antes de tiempo). */
  async function gradePending() {
    setGradingBusy(true);
    setError("");
    try {
      for (const a of pending) {
        const r = await db.invoke<{ ok: boolean; error?: string }>("quiz-grade", { attempt_id: a.id });
        if (!r?.ok && r?.error !== "grading_in_progress") throw new Error(aiErrorMessage(r?.error ?? "ai_failed"));
      }
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setGradingBusy(false);
      await load();
    }
  }

  async function act(fn: () => Promise<unknown>) {
    try {
      await fn();
      await onChanged();
      await load();
    } catch (e) {
      setError((e as Error).message);
    }
  }
  function download() {
    const url = URL.createObjectURL(new Blob(["﻿" + attemptsCsv(quiz, attempts ?? [])], { type: "text/csv;charset=utf-8" }));
    const a = document.createElement("a");
    a.href = url;
    a.download = `korrige-${quiz.code}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  }
  const hardest = s.questions.map((q, i) => ({ ...q, i })).filter((q) => !isCase(quiz.questions[q.i])).sort((a, b) => a.pct - b.pct).slice(0, 5);
  return (
    <div className="space-y-4" data-testid="quiz-detail">
      <div className="flex flex-wrap items-center gap-2">
        <button className="btn btn-sm" onClick={onBack}>
          ← {tr("Exámenes en línea")}
        </button>
        <h2 className="mr-auto text-lg font-semibold">
          {quiz.title} <span className={`badge ml-1 align-middle ${quiz.open ? "bg-emerald-100 text-emerald-800" : "bg-slate-200 text-slate-700"}`}>{quiz.open ? tr("Abierto") : tr("Cerrado")}</span>
        </h2>
        <button className="btn btn-sm" onClick={() => void load()}>
          {tr("Actualizar")}
        </button>
        <button className="btn btn-sm" onClick={() => void act(() => db.update("ai_quizzes", { id: quiz.id }, { open: !quiz.open }))}>
          {quiz.open ? tr("Cerrar examen") : tr("Reabrir examen")}
        </button>
        <button className="btn btn-sm" disabled={!attempts?.length} onClick={download}>
          {tr("Descargar CSV")}
        </button>
      </div>
      <ShareBox quiz={quiz} />
      {quiz.access === "roster" && (
        <div className="flex flex-wrap items-center gap-2 text-sm text-slate-700" data-testid="quiz-roster-info">
          <span>
            {tr("Solo alumnos de la lista")}
            {quiz.group_filter ? ` (${quiz.group_filter})` : ""} · {quiz.max_attempts === 1 ? tr("1 intento por alumno") : quiz.max_attempts ? tr("{n} intentos por alumno", { n: quiz.max_attempts }) : tr("Intentos sin límite")} · {tr("Han contestado {a} de {n}", { a: allowed.length - missing.length, n: allowed.length })}
          </span>
          <button
            className="btn btn-sm"
            disabled={!allowed.length}
            onClick={async () => {
              await navigator.clipboard.writeText(allowed.map((x) => `${x.name}\t${quizUrl(quiz.code, x.pin)}`).join("\n"));
              setCopiedLinks(true);
              setTimeout(() => setCopiedLinks(false), 2000);
            }}
          >
            {copiedLinks ? tr("Copiado") : tr("Copiar enlaces personales")}
          </button>
        </div>
      )}
      {quiz.access === "roster" && missing.length > 0 && attempts && (
        <p className="text-xs text-slate-500">
          {tr("Faltan por contestar:")} {missing.map((x) => x.name).join(", ")}
        </p>
      )}
      {pending.length > 0 && (
        <Notice tone="warn">
          <span className="mr-3">{tr("Hay {n} exámenes con casos de desarrollo sin corregir.", { n: pending.length })}</span>
          <button className="btn btn-sm" disabled={gradingBusy} onClick={() => void gradePending()}>
            {gradingBusy ? tr("Corrigiendo…") : tr("Corregir ahora con IA")}
          </button>
        </Notice>
      )}
      <p className="text-xs text-slate-500">
        {tr("{n} preguntas", { n: quiz.questions.length })} · {PENALTIES.find(([v]) => Math.abs(v - Number(quiz.penalty)) < 0.01)?.[1]() ?? ""} · {quiz.minutes ? tr("{n} minutos", { n: quiz.minutes }) : tr("Sin límite de tiempo")} · {quiz.show_results ? tr("El alumno ve la corrección") : tr("El alumno no ve la corrección")}
      </p>
      <ErrorBox error={error} onRetry={load} />
      {!attempts ? (
        <Spinner />
      ) : !attempts.length ? (
        <Empty title={tr("Todavía no ha contestado nadie")}>{tr("Envía el enlace a tus alumnos. Aquí verás la nota de cada uno y en qué preguntas y temas falla más el grupo.")}</Empty>
      ) : (
        <>
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            {(
              [
                [tr("Han contestado"), String(s.n)],
                [tr("Nota media"), fmtNum(s.avg, 2)],
                [tr("Por debajo de 5"), `${s.below} (${fmtNum((s.below / s.n) * 100, 0)} %)`],
                [tr("Tema más flojo"), s.topics[0] ? `${s.topics[0].topic === "—" ? tr("Sin tema") : s.topics[0].topic} · ${fmtNum(s.topics[0].pct, 0)} %` : "—"],
              ] as [string, string][]
            ).map(([k, v]) => (
              <div key={k} className="card min-w-0 p-4">
                <p className="label-mono text-slate-500">{k}</p>
                <p className={`mt-1 break-words font-semibold text-ink ${v.length > 14 ? "text-base" : "text-2xl"}`}>{v}</p>
              </div>
            ))}
          </div>
          {hasTest && <div className="grid gap-4 lg:grid-cols-2">
            <section className="card p-5">
              <h3 className="font-semibold">{tr("Aciertos por tema")}</h3>
              <ul className="mt-3 space-y-2 text-sm">
                {s.topics.map((t) => (
                  <li key={t.topic}>
                    <div className="flex justify-between gap-3">
                      <span className="min-w-0 break-words">
                        {t.topic === "—" ? tr("Sin tema") : t.topic} <span className="text-xs text-slate-500">({t.questions})</span>
                      </span>
                      <b className="tabular-nums">{fmtNum(t.pct, 0)} %</b>
                    </div>
                    <div className="mt-1 h-2 rounded bg-slate-100">
                      <div className={`h-2 rounded ${bar(t.pct)}`} style={{ width: `${Math.max(2, t.pct)}%` }} />
                    </div>
                  </li>
                ))}
              </ul>
            </section>
            <section className="card p-5">
              <h3 className="font-semibold">{tr("Preguntas más falladas")}</h3>
              <ul className="mt-3 space-y-3 text-sm">
                {hardest.map((q) => (
                  <li key={q.i}>
                    <div className="flex justify-between gap-3">
                      <span className="min-w-0 break-words">
                        <b>{q.i + 1}.</b> {quiz.questions[q.i].enunciado}
                      </span>
                      <b className="shrink-0 tabular-nums">{fmtNum(q.pct, 0)} %</b>
                    </div>
                    {q.topWrong !== null && (
                      <p className="mt-0.5 text-xs text-slate-500">
                        {tr("Lo que más se marca por error:")} {LETTERS[q.topWrong].toLowerCase()}) {quiz.questions[q.i].opciones[q.topWrong]}
                      </p>
                    )}
                  </li>
                ))}
              </ul>
            </section>
          </div>}
          {hasCases && <p className="text-xs text-slate-500">{tr("Los errores de los casos de desarrollo, por tipo y por tema, están en «Resultados».")}</p>}
          <section className="card overflow-x-auto p-5">
            <h3 className="font-semibold">{tr("Alumnos")}</h3>
            <table className="mt-3 w-full">
              <thead className="border-b border-slate-200">
                <tr>
                  {[tr("Alumno"), ...(hasContact ? [tr("Contacto")] : []), tr("Grupo"), tr("Nota"), ...(hasTest ? [tr("Aciertos"), tr("Errores"), tr("En blanco")] : []), ...(hasCases ? [tr("Casos")] : []), tr("Enviado"), ""].map((h, i) => (
                    <th key={i} className="th">
                      {h}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {attempts.map((a) => (
                  <tr key={a.id}>
                    <td className="td">
                      <button className="text-left font-medium text-brand-800 hover:underline" onClick={() => setOpen(a)}>
                        {a.student_label}
                      </button>
                    </td>
                    {hasContact && (
                      <td className="td text-xs text-slate-600">
                        {a.contact_email}
                        {a.contact_phone && <span className="block">{a.contact_phone}</span>}
                      </td>
                    )}
                    <td className="td text-slate-600">{a.group_label || "—"}</td>
                    {a.status === "revision" ? (
                      <td className="td">
                        <button className="badge bg-brand-100 text-brand-900 hover:underline" onClick={() => setOpen(a)}>
                          {tr("Por revisar")}
                        </button>
                      </td>
                    ) : a.status !== "corregido" ? (
                      <td className="td">
                        <span className="badge bg-amber-100 text-amber-900">{tr("Pendiente")}</span>
                      </td>
                    ) : (
                      <td className={`td font-semibold tabular-nums ${Number(a.score) < 5 ? "text-red-700" : "text-emerald-700"}`}>{fmtNum(Number(a.score), 2)}</td>
                    )}
                    {hasTest && (
                      <>
                        <td className="td tabular-nums">{a.n_correct}</td>
                        <td className="td tabular-nums">{a.n_wrong}</td>
                        <td className="td tabular-nums">{a.n_blank}</td>
                      </>
                    )}
                    {hasCases && <td className="td tabular-nums text-slate-700">{(a.cases ?? []).map((c) => fmtNum(Number(c.nota), 1)).join(" · ") || "—"}</td>}
                    <td className="td text-slate-600">{fmtDateTime(a.submitted_at)}</td>
                    <td className="td text-right">
                      <button className="text-xs text-red-700 hover:underline" onClick={() => confirm(tr("¿Eliminar el intento de {name}?", { name: a.student_label })) && void act(() => db.remove("ai_quiz_attempts", { id: a.id }))}>
                        {tr("Eliminar")}
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </section>
        </>
      )}
      {open && (
        <Modal title={open.status === "revision" ? `${open.student_label} · ${tr("Por revisar")}` : `${open.student_label} · ${fmtNum(Number(open.score), 2)}`} onClose={() => setOpen(null)} wide>
          {hasCases && (open.status === "revision" || open.status === "corregido") && (
            <PublishBar
              attempt={open}
              onDone={async () => {
                setOpen(null);
                await load();
              }}
            />
          )}
          <ol className="max-h-[70vh] space-y-3 overflow-auto text-sm">
            {quiz.questions.map((q, i) => {
              if (isCase(q)) {
                const g = open.cases?.find((c) => c.q === i);
                return (
                  <li key={i} className="space-y-2 border-b border-slate-100 pb-3">
                    <p className="font-medium">
                      {i + 1}. {q.intro.split("\n")[0]} {g && <span className="badge ml-1 bg-slate-100 text-slate-700">{fmtNum(Number(g.nota), 2)} / 10</span>}
                    </p>
                    <p className="whitespace-pre-line rounded bg-slate-50 p-3 text-slate-700">{(open.answers[i] as string) || tr("En blanco")}</p>
                    {g?.payload && (
                      <div className="space-y-1 text-slate-700">
                        <p>
                          <b>{tr("Valoración de la IA")}:</b> {g.payload.resumen}
                        </p>
                        <ul className="list-disc pl-5">
                          {g.payload.criterios.map((c, k) => (
                            <li key={k}>
                              {c.criterio}: <b>{fmtNum(c.puntos, 2)}</b> / {fmtNum(c.puntos_max, 2)} — {c.comentario}
                            </li>
                          ))}
                        </ul>
                      </div>
                    )}
                    {!g && <p className="text-amber-800">{tr("Pendiente")}</p>}
                  </li>
                );
              }
              const v = open.answers[i] as number | null;
              const ok = v === q.correcta;
              return (
                <li key={i} className="border-b border-slate-100 pb-2">
                  <p className="font-medium">
                    {i + 1}. {q.enunciado}
                  </p>
                  <p className={v === null || v === undefined ? "text-amber-800" : ok ? "text-emerald-800" : "text-red-800"}>
                    {v === null || v === undefined ? tr("En blanco") : `${ok ? "✓" : "✗"} ${LETTERS[v].toLowerCase()}) ${q.opciones[v]}`}
                  </p>
                  {!ok && (
                    <p className="text-slate-600">
                      {tr("Correcta")}: {LETTERS[q.correcta].toLowerCase()}) {q.opciones[q.correcta]}
                    </p>
                  )}
                </li>
              );
            })}
          </ol>
        </Modal>
      )}
    </div>
  );
}

/**
 * @param items   preguntas del banco visibles en la carpeta abierta
 * @param inScope decide si un examen pertenece a la carpeta abierta (o a lo que cuelga de ella)
 */
/**
 * @param course  curso de la carpeta abierta (null en la raíz de la organización)
 * @param initial qué abrir al entrar: el formulario de examen nuevo o la lista de alumnos
 */
export default function Quizzes({ items, folders, course, initial, inScope, footer, onFolderChanged }: { items: AiItem[]; folderId: string | null; folders: AiFolder[]; course: Course; onFolderChanged: () => Promise<void>; initial?: "nuevo" | "alumnos" | "simulacro" | null; footer?: React.ReactNode; inScope: (folderId: string | null) => boolean; }) {
  const { db, org } = useSession();
  const [quizzes, setQuizzes] = useState<Quiz[] | null>(null);
  const [counts, setCounts] = useState<Record<string, { n: number; sum: number }>>({});
  const [students, setStudents] = useState<Student[]>([]);
  const [enrollments, setEnrollments] = useState<Enrollment[]>([]);
  const [roster, setRoster] = useState(initial === "alumnos");
  const [error, setError] = useState("");
  const [creating, setCreating] = useState(initial === "nuevo");
  const [mock, setMock] = useState(initial === "simulacro");
  const courseFolder = course ? (folders.find((f) => f.id === course.id) ?? null) : null;
  const [openId, setOpenId] = useState<string | null>(null);
  /** Alumno de vista previa: sus intentos no cuentan. */
  const [hidden, setHidden] = useState<Set<string>>(new Set());

  const load = useCallback(async () => {
    try {
      const [qs, as, st, en] = await Promise.all([
        db.select<Quiz>("ai_quizzes", { org_id: org.id }, { order: "created_at", asc: false }),
        db.select<{ quiz_id: string; score: number; student_id: string | null }>("ai_quiz_attempts", { org_id: org.id }, { columns: "quiz_id, score, student_id", limit: 20000 }),
        db.select<Student>("ai_students", { org_id: org.id }, { order: "name", limit: 2000 }),
        db.select<Enrollment>("ai_enrollments", { org_id: org.id }, { columns: "student_id, folder_id", limit: 20000 }),
      ]);
      setEnrollments(en);
      const { real, previewIds } = splitPreview(st);
      setHidden(previewIds);
      setStudents([...real].sort((a, b) => a.group_label.localeCompare(b.group_label, "es") || a.name.localeCompare(b.name, "es")));
      const c: Record<string, { n: number; sum: number }> = {};
      for (const a of as) {
        if (a.student_id && previewIds.has(a.student_id)) continue;
        c[a.quiz_id] ??= { n: 0, sum: 0 };
        c[a.quiz_id].n++;
        c[a.quiz_id].sum += Number(a.score);
      }
      setQuizzes(qs);
      setCounts(c);
      setError("");
    } catch (e) {
      setError((e as Error).message);
    }
  }, [db, org.id]);
  useEffect(() => void load(), [load]);

  const shown = (quizzes ?? []).filter((q) => inScope(q.folder_id));
  const current = quizzes?.find((q) => q.id === openId);
  if (!quizzes) return error ? <ErrorBox error={error} onRetry={load} /> : <Spinner />;
  const mine = courseStudents(students, enrollments, course?.id);
  if (current) return <QuizDetail quiz={current} hidden={hidden} students={courseStudents(students, enrollments, current.course_id)} onBack={() => setOpenId(null)} onChanged={load} />;
  if (roster) return <Students all={students} enrollments={enrollments} course={course} courseFolder={courseFolder} folders={folders} items={items} quizzes={quizzes} backLabel={initial === "alumnos" ? "" : tr("Exámenes")} onBack={() => setRoster(false)} onChanged={load} onFolderChanged={onFolderChanged} />;
  if (creating || mock)
    return (
      <NewExam
        folders={folders}
        students={mine}
        items={items}
        course={courseFolder}
        initialMode="curso"
        onCancel={() => {
          setCreating(false);
          setMock(false);
        }}
        onCreated={async (q) => {
          setCreating(false);
          setMock(false);
          await load();
          setOpenId(q.id);
        }}
      />
    );
  async function remove(q: Quiz) {
    if (!confirm(tr("¿Eliminar «{title}» con todos sus resultados? El enlace dejará de funcionar.", { title: q.title }))) return;
    try {
      await db.remove("ai_quizzes", { id: q.id });
      await load();
    } catch (e) {
      setError((e as Error).message);
    }
  }
  return (
    <div className="space-y-4" data-testid="ai-quizzes">
      <ErrorBox error={error} />
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="mr-auto">
          <h2 className="text-lg font-semibold">{tr("Exámenes ({n})", { n: shown.length })}</h2>
          <p className="text-sm text-slate-600">{tr("Montas un examen con preguntas del curso, envías el enlace y se corrige solo.")}</p>
        </div>
        <button className="btn-primary" onClick={() => setCreating(true)} data-testid="quiz-new-open">
          + {tr("Nuevo examen")}
        </button>
      </div>
      {!shown.length ? (
        <p className="text-sm text-slate-500">{tr("Todavía no hay exámenes en línea aquí.")}</p>
      ) : (
        <ul className="space-y-3">
          {shown.map((q) => (
            <li key={q.id} className="card p-4">
              <div className="flex flex-wrap items-center gap-2">
                <button className="mr-auto text-left font-semibold text-brand-800 hover:underline" onClick={() => setOpenId(q.id)}>
                  {q.title}
                </button>
                <span className={`badge ${q.open ? "bg-emerald-100 text-emerald-800" : "bg-slate-200 text-slate-700"}`}>{q.open ? tr("Abierto") : tr("Cerrado")}</span>
                <button className="btn btn-sm" onClick={() => setOpenId(q.id)}>
                  {tr("Ver resultados")}
                </button>
                <button className="btn-ghost btn-sm text-red-700" onClick={() => void remove(q)}>
                  {tr("Eliminar")}
                </button>
              </div>
              <p className="mt-1 text-xs text-slate-500">
                {tr("{n} preguntas", { n: q.questions.length })} · {tr("{n} respuestas", { n: counts[q.id]?.n ?? 0 })}
                {counts[q.id]?.n ? ` · ${tr("media {x}", { x: fmtNum(counts[q.id].sum / counts[q.id].n, 2) })}` : ""}
              </p>
              <div className="mt-2">
                <ShareBox quiz={q} />
              </div>
            </li>
          ))}
        </ul>
      )}
      {footer}
    </div>
  );
}
