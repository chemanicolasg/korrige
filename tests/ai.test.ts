/** Módulo de IA: validación de peticiones, comprobación de citas y estadísticas de las correcciones. */
import { describe, expect, it } from "vitest";
import {
  GRADE_SCHEMA,
  TEST_SCHEMA,
  caseAsText,
  checkQuestions,
  generatePrompt,
  normalizeGrading,
  parseRequest,
  folderChain,
  folderSubtree,
  standingInstructions,
  OFFICIAL_STYLE,
  SUPUESTO_SCHEMA,
  SYSTEM_GENERATE,
  applyExplanations,
  explainPrompt,
  readImported,
} from "../supabase/functions/_shared/ai";
import {
  AiGrading,
  aiStats,
  docxXmlToText,
  itemsAsCsv,
  itemsAsText,
  scopeMaterials,
  level,
} from "../src/lib/ai";

const ORG = "11111111-1111-4111-8111-111111111111";
const MAT = "22222222-2222-4222-8222-222222222222";

describe("petición a la función ai", () => {
  it("acepta una generación válida y normaliza los valores", () => {
    const r = parseRequest({
      action: "generate",
      org_id: ORG,
      folder_id: null,
      material_ids: [MAT],
      kind: "test",
      count: "10",
      difficulty: "rara",
      instructions: "  plazos  ",
    });
    expect(r).toEqual({
      ok: true,
      req: {
        action: "generate",
        org_id: ORG,
        folder_id: null,
        material_ids: [MAT],
        kind: "test",
        practical: false,
        count: 10,
        options: 4,
        difficulty: "media",
        instructions: "plazos",
        avoid: [],
      },
    });
  });
  it.each([
    [
      {
        action: "generate",
        org_id: "x",
        material_id: MAT,
        kind: "test",
        count: 5,
      },
      "org_id",
    ],
    [
      {
        action: "generate",
        org_id: ORG,
        material_id: MAT,
        kind: "test",
        count: 21,
      },
      "count",
    ],
    [
      {
        action: "generate",
        org_id: ORG,
        material_id: MAT,
        kind: "caso",
        count: 4,
      },
      "count",
    ],
    [
      {
        action: "generate",
        org_id: ORG,
        material_id: MAT,
        kind: "test",
        count: 5,
        options: 6,
      },
      "options",
    ],
    [
      {
        action: "grade",
        org_id: ORG,
        answer: "una respuesta suficientemente larga",
      },
      "case_text",
    ],
    [{ action: "grade", org_id: ORG, item_id: MAT, answer: "corta" }, "answer"],
    [{ action: "otra", org_id: ORG }, "action"],
    [null, "json"],
  ])("rechaza %j", (body, error) => {
    expect(parseRequest(body)).toEqual({ ok: false, error });
  });
  it("recorta los textos largos", () => {
    const r = parseRequest({
      action: "grade",
      org_id: ORG,
      item_id: MAT,
      answer: "a".repeat(70_000),
      student_label: "x".repeat(200),
    });
    expect(
      r.ok &&
        r.req.action === "grade" && [
          r.req.answer.length,
          r.req.student_label.length,
        ],
    ).toEqual([60_000, 80]);
  });
});

describe("esquemas y prompts", () => {
  const walk = (s: unknown): void => {
    if (!s || typeof s !== "object") return;
    const o = s as Record<string, unknown>;
    if (o.type === "object") {
      expect(o.additionalProperties).toBe(false);
      expect(o.required).toEqual(Object.keys(o.properties as object));
    }
    // las salidas estructuradas no admiten límites numéricos ni de longitud
    for (const k of [
      "minimum",
      "maximum",
      "minLength",
      "maxLength",
      "minItems",
      "maxItems",
    ])
      expect(o).not.toHaveProperty(k);
    Object.values(o).forEach(walk);
  };
  it("los esquemas cumplen las reglas de las salidas estructuradas", () => {
    walk(TEST_SCHEMA);
    walk(GRADE_SCHEMA);
  });
  it("el prompt recoge cantidad, opciones e indicaciones", () => {
    const p = generatePrompt({
      action: "generate",
      org_id: ORG,
      folder_id: null,
      material_ids: [MAT],
      kind: "test",
      practical: false,
      count: 7,
      options: 3,
      difficulty: "dificil",
      instructions: "solo el capítulo II",
    });
    expect(p).toContain("7 preguntas");
    expect(p).toContain("3 opciones");
    expect(p).toContain("solo el capítulo II");
  });
  it("un caso generado se convierte en enunciado y criterios", () => {
    const t = caseAsText({
      titulo: "Licencia",
      enunciado: "Hechos",
      preguntas: ["¿Plazo?"],
      solucion: "Un mes",
      criterios: [{ criterio: "Plazo", puntos: 10 }],
      fundamentos: [],
      tema: "T4",
    });
    expect(t.caseText).toContain("1. ¿Plazo?");
    expect(t.rubric).toBe("- Plazo (10 puntos)");
  });
});

describe("comprobación de lo que devuelve el modelo", () => {
  const material =
    "Artículo 21. El plazo máximo para notificar\n la resolución expresa   será de tres meses.";
  const q = (over: object) => ({
    enunciado: "¿Plazo?",
    opciones: ["1", "2", "3", "4"],
    correcta: 2,
    fundamento: "art. 21",
    cita_literal:
      "el plazo máximo para notificar la resolución expresa será de tres meses",
    explicacion: "",
    tema: "T4",
    ...over,
  });
  it("verifica la cita aunque cambien espacios, saltos de línea y mayúsculas", () => {
    expect(
      checkQuestions([q({})], material, 4).questions[0].cita_verificada,
    ).toBe(true);
  });
  it("marca la cita que no está en el temario y descarta las preguntas mal formadas", () => {
    const r = checkQuestions(
      [
        q({ cita_literal: "el plazo será de seis meses en todo caso" }),
        q({ correcta: 4 }),
        q({ opciones: ["1", "2"] }),
      ],
      material,
      4,
    );
    expect(r.questions.map((x) => x.cita_verificada)).toEqual([false]);
    expect(r.dropped).toBe(2);
  });
  it("ajusta la nota y los puntos a sus límites", () => {
    const g = normalizeGrading({
      nota: 11.456,
      resumen: "",
      criterios: [{ criterio: "a", puntos_max: 4, puntos: 6, comentario: "" }],
      aciertos: [],
      errores: [
        { tipo: "inventado" as never, descripcion: "", fundamento: "" },
      ],
      recomendaciones: [],
      tema: "",
    });
    expect([g.nota, g.criterios[0].puntos, g.errores[0].tipo]).toEqual([
      10,
      4,
      "otros",
    ]);
  });
});

describe("estadísticas de las correcciones", () => {
  const g = (
    student: string,
    topic: string,
    score: number,
    tipos: string[],
  ): AiGrading =>
    ({
      id: `${student}${topic}${score}`,
      student_label: student,
      group_label: "",
      topic,
      score,
      payload: {
        errores: tipos.map((tipo) => ({
          tipo,
          descripcion: "",
          fundamento: "",
        })),
      },
    }) as unknown as AiGrading;
  const s = aiStats([
    g("A", "T7", 3, ["plazos", "plazos"]),
    g("A", "T4", 6, ["omision"]),
    g("B", "T7", 5, ["plazos"]),
    g("B", "T4", 9, []),
    g("", "T4", 9, []),
  ]);
  it("media, temas de peor a mejor y reparto de errores", () => {
    expect(s.n).toBe(5);
    expect(s.avg).toBeCloseTo(6.4);
    expect(s.byTopic.map((t) => [t.topic, t.avg])).toEqual([
      ["T7", 4],
      ["T4", 8],
    ]);
    expect(s.byError.map((e) => [e.tipo, e.n, e.pct])).toEqual([
      ["plazos", 3, 75],
      ["omision", 1, 25],
    ]);
  });
  it("alumnos: los que no tienen alias no cuentan; tema débil y error habitual", () => {
    expect([s.students, s.below]).toEqual([2, 1]);
    expect(s.weak).toEqual([
      { label: "A", n: 2, avg: 4.5, topic: "T7", error: "plazos" },
    ]);
  });
  it("semáforo", () => {
    expect([level(4.9), level(5), level(6.5)]).toEqual([
      "crit",
      "warn",
      "good",
    ]);
  });
});

describe("texto", () => {
  it("extrae los párrafos de un document.xml de Word", () => {
    const xml =
      '<w:document><w:body><w:p><w:r><w:t>Artículo 1.</w:t></w:r><w:r><w:tab/><w:t xml:space="preserve"> Objeto &amp; fin</w:t></w:r></w:p><w:p><w:r><w:t>Segundo</w:t><w:br/><w:t>párrafo</w:t></w:r></w:p></w:body></w:document>';
    expect(docxXmlToText(xml)).toBe(
      "Artículo 1. Objeto & fin\nSegundo\npárrafo",
    );
  });
  it("exporta una pregunta con su respuesta", () => {
    const txt = itemsAsText([
      {
        id: "1",
        org_id: ORG,
        folder_id: null,
        material_id: null,
        kind: "test",
        topic: "",
        created_at: "",
        payload: {
          enunciado: "¿Plazo?",
          opciones: ["Uno", "Dos"],
          correcta: 1,
          fundamento: "art. 21",
          cita_literal: "",
          explicacion: "",
          tema: "",
        },
      },
    ]);
    expect(txt).toContain("1. ¿Plazo?");
    expect(txt).toContain("B) Dos");
    expect(txt).toContain("Respuesta correcta: B");
  });
});

describe("IA · carpetas", () => {
  const f = (id: string, parent_id: string | null, instructions = "") => ({
    id,
    parent_id,
    name: id.toUpperCase(),
    instructions,
  });
  const tree = [
    f("curso", null, "cuatro opciones"),
    f("tema1", "curso", "sin negativas"),
    f("tema2", "curso"),
    f("carpeta", "tema1"),
    f("otro", null),
  ];
  const mat = (id: string, folder_id: string | null) => ({
    id,
    org_id: ORG,
    folder_id,
    kind: "temario" as const,
    title: id,
    chars: 10,
    created_at: "",
  });
  it("el camino va del curso a la carpeta", () => {
    expect(folderChain(tree, "carpeta").map((x) => x.id)).toEqual([
      "curso",
      "tema1",
      "carpeta",
    ]);
    expect(folderChain(tree, null)).toEqual([]);
    expect(folderChain(tree, "no-existe")).toEqual([]);
  });
  it("el subárbol incluye todo lo que cuelga", () => {
    expect([...folderSubtree(tree, "curso")].sort()).toEqual([
      "carpeta",
      "curso",
      "tema1",
      "tema2",
    ]);
    expect(folderSubtree(tree, null).size).toBe(5);
  });
  it("las instrucciones se acumulan de lo general a lo particular", () => {
    expect(
      standingInstructions("en catalán", folderChain(tree, "carpeta")),
    ).toBe(
      "- General: en catalán\n- CURSO: cuatro opciones\n- TEMA1: sin negativas",
    );
    expect(standingInstructions("", folderChain(tree, "otro"))).toBe("");
  });
  it("reparte los materiales en propios, heredados y de niveles inferiores", () => {
    const ms = [
      mat("general", null),
      mat("del-curso", "curso"),
      mat("del-tema", "tema1"),
      mat("de-la-carpeta", "carpeta"),
      mat("de-otro-tema", "tema2"),
      mat("de-otro-curso", "otro"),
    ];
    const s = scopeMaterials(ms, tree, "tema1");
    expect(s.own.map((m) => m.id)).toEqual(["del-tema"]);
    expect(s.inherited.map((m) => m.id)).toEqual(["general", "del-curso"]);
    expect(s.below.map((m) => m.id)).toEqual(["de-la-carpeta"]);
    const root = scopeMaterials(ms, tree, null);
    expect(root.own.map((m) => m.id)).toEqual(["general"]);
    expect(root.inherited).toEqual([]);
    expect(root.below).toHaveLength(5);
  });
  it("valida la carpeta y la lista de temarios de la petición", () => {
    const base = { action: "generate", org_id: ORG, kind: "test", count: 5 };
    expect(parseRequest({ ...base, material_ids: [] })).toEqual({
      ok: false,
      error: "material_ids",
    });
    expect(
      parseRequest({ ...base, material_ids: [MAT], folder_id: "x" }),
    ).toEqual({ ok: false, error: "folder_id" });
    const r = parseRequest({ ...base, material_ids: [MAT, MAT], folder_id: ORG });
    expect(r.ok && r.req.action === "generate" && r.req.material_ids).toEqual([
      MAT,
    ]);
  });
});

describe("IA · formato de examen oficial", () => {
  const base = {
    action: "generate" as const,
    org_id: ORG,
    folder_id: null,
    material_ids: [MAT],
    options: 4,
    difficulty: "media" as const,
    instructions: "",
  };
  it("el estilo oficial va por defecto en las instrucciones del sistema", () => {
    expect(SYSTEM_GENERATE).toContain(OFFICIAL_STYLE);
    expect(OFFICIAL_STYLE).toContain("Supuesto práctico tipo test");
    expect(OFFICIAL_STYLE).toContain("Temarios técnicos");
  });
  it("distingue preguntas teóricas, prácticas y supuesto", () => {
    expect(
      generatePrompt({ ...base, kind: "test", practical: false, count: 5 }),
    ).toContain("teóricas");
    expect(
      generatePrompt({ ...base, kind: "test", practical: true, count: 5 }),
    ).toContain("mini-supuesto");
    const p = generatePrompt({
      ...base,
      kind: "supuesto",
      practical: false,
      count: 18,
    });
    expect(p).toContain("3 situaciones");
    expect(p).toContain("18 preguntas");
  });
  it("valida el supuesto: entre 5 y 25 preguntas, y «practical» solo en test", () => {
    const req = { ...base, kind: "supuesto", practical: true };
    expect(parseRequest({ ...req, count: 4 })).toEqual({
      ok: false,
      error: "count",
    });
    expect(parseRequest({ ...req, count: 26 })).toEqual({
      ok: false,
      error: "count",
    });
    const r = parseRequest({ ...req, count: 12 });
    expect(r.ok && r.req.action === "generate" && r.req.practical).toBe(false);
    const t = parseRequest({ ...base, kind: "test", practical: true, count: 3 });
    expect(t.ok && t.req.action === "generate" && t.req.practical).toBe(true);
  });
  it("el esquema del supuesto cumple las reglas de las salidas estructuradas", () => {
    const walk = (o: unknown) => {
      if (!o || typeof o !== "object") return;
      const x = o as Record<string, unknown>;
      if (x.type === "object") {
        expect(x.additionalProperties).toBe(false);
        expect(x.required).toEqual(Object.keys(x.properties as object));
      }
      Object.values(x).forEach(walk);
    };
    walk(SUPUESTO_SCHEMA);
  });
  it("exporta un supuesto con sus situaciones y preguntas numeradas", () => {
    const q = {
      enunciado: "¿Qué plazo tiene?",
      opciones: ["Diez días", "Un mes"],
      correcta: 0,
      fundamento: "art. 1",
      cita_literal: "",
      explicacion: "",
      tema: "",
    };
    const txt = itemsAsText([
      {
        id: "1",
        org_id: ORG,
        folder_id: null,
        material_id: null,
        kind: "supuesto",
        topic: "",
        created_at: "",
        payload: {
          titulo: "Beca denegada",
          contexto: "La señora Alicia trabaja en el registro.",
          situaciones: [
            { titulo: "Situación 1", enunciado: "Llega una solicitud.", preguntas: [q] },
            { titulo: "Situación 2", enunciado: "Falta un documento.", preguntas: [q] },
          ],
          tema: "",
        },
      },
    ]);
    expect(txt).toContain("1. Beca denegada");
    expect(txt).toContain("Situación 2");
    expect(txt).toContain("1.2. ¿Qué plazo tiene?");
  });
});

describe("exámenes en línea", () => {
  const q = (enunciado: string, correcta: number, tema: string) => ({
    enunciado,
    opciones: ["a", "b", "c", "d"],
    correcta,
    fundamento: "art. 1",
    cita_literal: "",
    explicacion: "porque sí",
    tema,
  });
  const item = (id: string, kind: "test" | "supuesto" | "caso", payload: unknown) =>
    ({ id, org_id: ORG, folder_id: null, material_id: null, kind, topic: "", created_at: "", payload }) as never;
  const supuesto = {
    titulo: "Beca",
    contexto: "La señora Alicia trabaja en el registro.",
    tema: "Procedimiento",
    situaciones: [
      { titulo: "Situación 1", enunciado: "Llega una solicitud.", preguntas: [q("S1a", 0, ""), q("S1b", 1, "Plazos")] },
      { titulo: "Situación 2", enunciado: "Falta un documento.", preguntas: [q("S2a", 2, "")] },
    ],
  };
  it("aplana el banco: el planteamiento va delante de la primera pregunta de cada situación", async () => {
    const { quizQuestions, itemQuestionCount, isQuizItem } = await import("../src/lib/quiz");
    const items = [item("1", "test", q("T1", 3, "Silencio")), item("2", "supuesto", supuesto), item("3", "caso", { titulo: "C", enunciado: "E", preguntas: ["¿?"], solucion: "S", criterios: [], fundamentos: [], tema: "" })];
    expect(items.map(isQuizItem)).toEqual([true, true, true]);
    expect(itemQuestionCount(items[1])).toBe(3);
    const qs = quizQuestions(items);
    expect(qs.map((x) => x.enunciado)).toEqual(["T1", "S1a", "S1b", "S2a", "1. ¿?"]);
    expect(qs[0].intro).toBe("");
    expect(qs[1].intro).toBe("Beca\n\nLa señora Alicia trabaja en el registro.\n\nSituación 1\nLlega una solicitud.");
    expect(qs[2].intro).toBe("");
    expect(qs[3].intro).toBe("Situación 2\nFalta un documento.");
    // una pregunta sin tema hereda el del supuesto
    expect(qs.map((x) => x.tema)).toEqual(["Silencio", "Procedimiento", "Plazos", "Procedimiento", ""]);
  });
  it("calcula la nota con penalización y nunca baja de cero", async () => {
    const { quizScore } = await import("../src/lib/quiz");
    expect(quizScore(7, 3, 10, 0)).toBe(7);
    expect(quizScore(7, 3, 10, 0.3333)).toBe(6);
    expect(quizScore(1, 9, 10, 0.5)).toBe(0);
    expect(quizScore(0, 0, 0, 0)).toBe(0);
  });
  it("resume los intentos por pregunta y por tema, y exporta a CSV", async () => {
    const { quizStats, attemptsCsv } = await import("../src/lib/quiz");
    const quiz = {
      id: "z", org_id: ORG, folder_id: null, title: "Simulacro", code: "ABCD2345", open: true, show_results: true, penalty: 0, minutes: null, access: "open" as const, group_filter: "", max_attempts: null, case_weight: 0.5, created_at: "",
      questions: [
        { ...q("P1", 0, "Plazos"), intro: "" },
        { ...q("P2", 1, "Plazos"), intro: "" },
        { ...q("P3", 2, "Silencio"), intro: "" },
      ],
    };
    const att = (name: string, answers: (number | null)[], score: number) => ({ id: name, quiz_id: "z", student_label: name, group_label: "Tarde", answers, student_id: null, status: "corregido" as const, test_score: score, cases: [], n_correct: 0, n_wrong: 0, n_blank: 0, score, submitted_at: "2026-12-08T10:00:00Z" });
    const s = quizStats(quiz, [att("Ana; García", [0, 3, 2], 6.67), att("Luis", [0, 3, null], 3.33)]);
    expect(s.n).toBe(2);
    expect(s.avg).toBe(5);
    expect(s.below).toBe(1);
    expect(s.questions[1]).toEqual({ correct: 0, wrong: 2, blank: 0, pct: 0, topWrong: 3 });
    expect(s.questions[2].blank).toBe(1);
    expect(s.topics).toEqual([
      { topic: "Plazos", questions: 2, pct: 50 },
      { topic: "Silencio", questions: 1, pct: 50 },
    ]);
    const csv = attemptsCsv(quiz, [att("Ana; García", [0, 3, null], 6.67)]).split("\n");
    expect(csv[0]).toBe("Alumno;Grupo;Nota;Aciertos;Errores;En blanco;Fecha;P1;P2;P3");
    expect(csv[1]).toBe('"Ana; García";Tarde;6,67;0;0;0;2026-12-08 10:00;A;D;');
  });
});

describe("exámenes en línea: identidad y casos de desarrollo", () => {
  it("un caso del banco entra como pregunta de desarrollo, con su solución y criterios", async () => {
    const { quizQuestions, isCase } = await import("../src/lib/quiz");
    const [q] = quizQuestions([
      {
        id: "c", org_id: ORG, folder_id: null, material_id: null, kind: "caso", topic: "", created_at: "",
        payload: { titulo: "Licencia", enunciado: "Doña Marta pide una licencia.", preguntas: ["¿Plazo?", "¿Silencio?"], solucion: "Tres meses.", criterios: [{ criterio: "Plazo", puntos: 6 }, { criterio: "Silencio", puntos: 4 }], fundamentos: ["art. 21", "art. 24"], tema: "Procedimiento" },
      },
    ]);
    expect(isCase(q)).toBe(true);
    expect(q.intro).toBe("Licencia\n\nDoña Marta pide una licencia.");
    expect(q.enunciado).toBe("1. ¿Plazo?\n2. ¿Silencio?");
    expect(q.criterios).toBe("- Plazo (6 puntos)\n- Silencio (4 puntos)");
    expect(q.solucion).toBe("Tres meses.");
    expect(q.opciones).toEqual([]);
  });
  it("lee una lista de alumnos pegada, con o sin grupo y sin repetidos", async () => {
    const { parseRoster } = await import("../src/lib/quiz");
    expect(parseRoster("Laia Ferrer; Tarda\nMarc Vidal\tMatí\n\nlaia ferrer;tarda\nPons, Núria, Tarda\nSolo Nombre")).toEqual([
      { name: "Laia Ferrer", group_label: "Tarda" },
      { name: "Marc Vidal", group_label: "Matí" },
      { name: "Pons, Núria", group_label: "Tarda" },
      { name: "Solo Nombre", group_label: "" },
    ]);
  });
  it("lee el correo del alumno si viene en la línea, en cualquier posición", async () => {
    const { parseRoster, splitPreview } = await import("../src/lib/quiz");
    expect(parseRoster("Laia Ferrer; Tarda; Laia@Correo.cat\nMarc Vidal\tmarc@x.org\tMatí\nPons, Núria, nuria.pons@uni.edu\nJoan Roca <joan@roca.cat>\nSense Correu; Tarda")).toEqual([
      { name: "Laia Ferrer", group_label: "Tarda", email: "laia@correo.cat" },
      { name: "Marc Vidal", group_label: "Matí", email: "marc@x.org" },
      { name: "Pons", group_label: "Núria", email: "nuria.pons@uni.edu" },
      { name: "Joan Roca", group_label: "", email: "joan@roca.cat" },
      { name: "Sense Correu", group_label: "Tarda" },
    ]);
    const st = (id: string, preview = false) => ({ id, org_id: "o", name: id, group_label: "", pin: "", created_at: "", preview });
    const { real, previewIds } = splitPreview([st("a"), st("v", true)]);
    expect([real.map((s) => s.id), [...previewIds]]).toEqual([["a"], ["v"]]);
  });

  it("la nota final pondera el test y los casos", async () => {
    const { quizFinalScore } = await import("../supabase/functions/_shared/ai");
    expect(quizFinalScore(8, [], 0.5)).toBe(8);
    expect(quizFinalScore(null, [6, 7], 0.5)).toBe(6.5);
    expect(quizFinalScore(8, [4], 0.5)).toBe(6);
    expect(quizFinalScore(8, [4], 0.25)).toBe(7);
    expect(quizFinalScore(null, [], 0.5)).toBe(0);
  });
  it("las estadísticas del test ignoran las preguntas de desarrollo", async () => {
    const { quizStats } = await import("../src/lib/quiz");
    const base = { opciones: ["a", "b"], fundamento: "", explicacion: "", intro: "" };
    const quiz = {
      id: "z", org_id: ORG, folder_id: null, title: "", code: "", open: true, show_results: true, penalty: 0, minutes: null, access: "roster" as const, group_filter: "", max_attempts: 1, case_weight: 0.5, created_at: "",
      questions: [{ ...base, enunciado: "P1", correcta: 0, tema: "Plazos" }, { ...base, tipo: "desarrollo" as const, enunciado: "Caso", opciones: [], correcta: -1, tema: "Casos" }],
    };
    const s = quizStats(quiz, [{ id: "a", quiz_id: "z", student_id: null, student_label: "x", group_label: "", answers: [0, "mi respuesta"], status: "corregido", test_score: 10, cases: [{ q: 1, nota: 6, payload: null }], n_correct: 1, n_wrong: 0, n_blank: 0, score: 8, submitted_at: "" }]);
    expect(s.topics).toEqual([{ topic: "Plazos", questions: 1, pct: 100 }]);
  });
});

describe("alumnos por curso", () => {
  it("un curso solo cuenta a sus matriculados; sin curso, a toda la organización", async () => {
    const { courseStudents } = await import("../src/lib/quiz");
    const st = (id: string) => ({ id, org_id: ORG, name: id, group_label: "", pin: "", created_at: "" });
    const all = [st("a"), st("b"), st("c")];
    const en = [
      { student_id: "a", folder_id: "mossos" },
      { student_id: "b", folder_id: "mossos" },
      { student_id: "b", folder_id: "auxiliar" },
    ];
    expect(courseStudents(all, en, "mossos").map((s) => s.id)).toEqual(["a", "b"]);
    expect(courseStudents(all, en, "auxiliar").map((s) => s.id)).toEqual(["b"]);
    expect(courseStudents(all, en, null)).toHaveLength(3);
    expect(courseStudents(all, en, "otro")).toEqual([]);
  });
});

describe("catálogo de cursos", () => {
  it("lee un programa pegado con «Tema N» y une sus líneas", async () => {
    const { parseProgram } = await import("../src/lib/catalog");
    const t = parseProgram("Programa de la convocatoria\n\nTema 1. La Constitución española de 1978:\nestructura y contenido.\nTema 2\nEl Estatuto de autonomía.\n\nTEMA 3: Procedimiento administrativo. 1. Fases. 2. Plazos.");
    expect(t).toEqual([
      { n: 1, text: "La Constitución española de 1978: estructura y contenido." },
      { n: 2, text: "El Estatuto de autonomía." },
      { n: 3, text: "Procedimiento administrativo. 1. Fases. 2. Plazos." },
    ]);
  });
  it("lee una lista numerada sin la palabra «Tema» y no confunde números sueltos", async () => {
    const { parseProgram } = await import("../src/lib/catalog");
    const t = parseProgram("1. La vía y sus usuarios\n2. Señales: en total hay\n30. tipos distintos\n3. Velocidad");
    expect(t.map((x) => x.n)).toEqual([1, 2, 3]);
    expect(t[1].text).toBe("Señales: en total hay 30. tipos distintos");
  });
  it("pone nombre a cada tema y monta las carpetas, con partes si hay varias", async () => {
    const { topicName, planFolders, topicInstructions, countTopics } = await import("../src/lib/catalog");
    expect(topicName({ n: 3, text: "Transparència i accés a la informació pública: principis generals. Regulació de la transparència." })).toBe("Tema 3. Transparència i accés a la informació pública");
    const long = topicName({ n: 12, text: "Organització de l'Administració de la Generalitat de Catalunya i del seu sector públic institucional" });
    expect(long.length).toBeLessThanOrEqual(80);
    expect(long.endsWith("…")).toBe(true);
    expect(topicInstructions({ n: 1, text: "A. B." })).toContain("Epígrafes del programa oficial de este tema: A. B.");
    const one = [{ name: "", topics: [{ n: 1, text: "Uno" }, { n: 2, text: "Dos" }] }];
    expect(planFolders(one).map((f) => f.name)).toEqual(["Tema 1. Uno", "Tema 2. Dos"]);
    const two = [{ name: "Part comuna", topics: [{ n: 1, text: "Uno" }] }, { name: "Part específica, opció jurídica", topics: [{ n: 1, text: "Uno" }] }];
    const plan = planFolders(two);
    expect(plan.map((f) => [f.name, f.children.length])).toEqual([["Part comuna", 1], ["Part específica, opció jurídica", 1]]);
    expect(countTopics(two)).toBe(2);
    // dos temas con el mismo nombre en la misma parte no chocan
    const dup = planFolders([{ name: "", topics: [{ n: 1, text: "Uno" }, { n: 1, text: "Uno" }] }]);
    expect(new Set(dup.map((f) => f.name.toLowerCase())).size).toBe(2);
  });
  it("busca en el catálogo sin distinguir acentos ni mayúsculas", async () => {
    const { searchCatalog } = await import("../src/lib/catalog");
    const e = (title: string, group: string) => ({ id: title, title, part: "General", group, year: "2022", regime: "", topics: 10 });
    const all = [e("Cos auxiliar d'administració · Auxiliar administrativa", "C2"), e("Cos de titulació superior · Geologia", "A1")];
    expect(searchCatalog(all, "AUXILIAR administracio").map((x) => x.group)).toEqual(["C2"]);
    expect(searchCatalog(all, "", "A1")).toHaveLength(1);
    expect(searchCatalog(all, "veterinaria")).toEqual([]);
  });
  it("el catálogo publicado es coherente e incluye los programas añadidos a mano", async () => {
    const fs = await import("node:fs");
    const index = JSON.parse(fs.readFileSync("public/catalogo/index.json", "utf8")) as { entries: { id: string; topics: number }[] };
    expect(index.entries.length).toBeGreaterThan(100);
    for (const e of index.entries.slice(0, 15)) {
      const p = JSON.parse(fs.readFileSync(`public/catalogo/g/${e.id}.json`, "utf8")) as { sections: { topics: { n: number; text: string }[] }[] };
      expect(p.sections.reduce((n, s) => n + s.topics.length, 0)).toBe(e.topics);
    }
    const extra = JSON.parse(fs.readFileSync("public/catalogo/extra.json", "utf8")) as { entries: { id: string; topics: number; body: string }[] };
    const byId = Object.fromEntries(extra.entries.map((e) => [e.id, e.topics]));
    expect(byId["mossos-escala-basica"]).toBe(20);
    expect(byId["age-auxiliar-2026"]).toBe(28);
    expect(byId["justicia-auxilio-2025"]).toBe(26);
    expect(byId["policia-nacional-escala-basica-2026"]).toBe(45);
    expect(byId["guardia-civil-cabos-y-guardias"]).toBe(25);
    expect(byId["bombers-generalitat-2026"]).toBe(34);
    expect(byId["instituciones-penitenciarias-ayudantes-2026"]).toBe(50);
    expect(byId["seguridad-social-administrativo-2025"]).toBe(36);
    expect(byId["agentes-hacienda-publica-2025"]).toBe(32);
    // la Guardia Civil trae además el formato de sus preguntas, que se guarda como instrucciones del curso
    expect(JSON.parse(fs.readFileSync("public/catalogo/g/guardia-civil-cabos-y-guardias.json", "utf8")).instructions).toContain("INCORRECTA");
    for (const e of extra.entries) {
      expect(e.body).toBeTruthy();
      const p = JSON.parse(fs.readFileSync(`public/catalogo/g/${e.id}.json`, "utf8")) as { sections: { topics: unknown[] }[] };
      expect(p.sections.reduce((n, s) => n + s.topics.length, 0)).toBe(e.topics);
    }
  });
});

describe("catálogo: programas añadidos a mano", () => {
  it("cada programa se convierte en carpetas válidas (nombres únicos y de 80 caracteres como mucho)", async () => {
    const fs = await import("node:fs");
    const { planFolders } = await import("../src/lib/catalog");
    const extra = JSON.parse(fs.readFileSync("public/catalogo/extra.json", "utf8")) as { entries: { id: string }[] };
    for (const e of extra.entries) {
      const p = JSON.parse(fs.readFileSync(`public/catalogo/g/${e.id}.json`, "utf8"));
      const plan = planFolders(p.sections);
      const check = (list: { name: string; instructions: string; children: unknown[] }[]) => {
        expect(new Set(list.map((f) => f.name.toLowerCase())).size).toBe(list.length);
        for (const f of list) {
          expect(f.name.length).toBeGreaterThan(3);
          expect(f.name.length).toBeLessThanOrEqual(80);
          expect(f.instructions.length).toBeLessThanOrEqual(4000);
        }
      };
      check(plan);
      plan.forEach((f) => check(f.children as never));
    }
    const mossos = planFolders(JSON.parse(fs.readFileSync("public/catalogo/g/mossos-escala-basica.json", "utf8")).sections);
    expect(mossos.map((f) => [f.name, f.children.length])).toEqual([
      ["Àmbit A · Coneixements de l'entorn", 7],
      ["Àmbit B · Institucional", 8],
      ["Àmbit C · De seguretat i policia", 5],
    ]);
    expect(mossos[0].children[0].name).toBe("Tema 1. Història de Catalunya (part I)");
  });
});

describe("exámenes oficiales", () => {
  const entry = { id: "x-1", title: "Cos auxiliar d'administració", kind: "Test de coneixements part general", group: "C2", year: "2024", shift: "Torn lliure", questions: 2, practical: 0 };
  const q = (enunciado: string, intro = "") => ({ intro, enunciado, opciones: ["a", "b", "c", "d"], correcta: 2 });
  it("un test se añade pregunta a pregunta, con su procedencia", async () => {
    const { officialToItems, importedIds } = await import("../src/lib/official");
    const items = officialToItems({ ...entry, source: "", key_source: "", items: [q("P1"), q("P2")] });
    expect(items.map((i) => i.kind)).toEqual(["test", "test"]);
    expect(items[0].payload).toMatchObject({ enunciado: "P1", correcta: 2, origen: "Cos auxiliar d'administració · 2024", origen_id: "x-1" });
    expect(items[0].topic).toBe("Cos auxiliar d'administració · 2024");
    expect([...importedIds(items)]).toEqual(["x-1"]);
  });
  it("un supuesto se añade entero, con una situación por cada planteamiento", async () => {
    const { officialToItems } = await import("../src/lib/official");
    const intro = "La senyora Alícia treballa al registre. ".repeat(5);
    const [item, ...rest] = officialToItems({ ...entry, kind: "Supòsit pràctic", source: "", key_source: "", items: [q("P1", intro), q("P2"), q("P3", "Situació 2. " + intro), q("P4")] });
    expect(rest).toEqual([]);
    expect(item.kind).toBe("supuesto");
    const s = item.payload as { situaciones: { enunciado: string; preguntas: unknown[] }[]; origen_id: string };
    expect(s.situaciones.map((x) => x.preguntas.length)).toEqual([2, 2]);
    expect(s.situaciones[1].enunciado.startsWith("Situació 2.")).toBe(true);
    expect(s.origen_id).toBe("x-1");
  });
  it("elige al azar sin repetir y sin pasarse", async () => {
    const { pickRandom } = await import("../src/lib/official");
    const list = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10];
    const got = pickRandom(list, 4, () => 0.42);
    expect(got).toHaveLength(4);
    expect(new Set(got).size).toBe(4);
    expect(pickRandom(list, 50)).toHaveLength(10);
    expect(pickRandom(list, 0)).toEqual([]);
    expect(list).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
  });
  it("el banco publicado es coherente: cada pregunta tiene una respuesta válida", async () => {
    const fs = await import("node:fs");
    const index = JSON.parse(fs.readFileSync("public/examenes/index.json", "utf8")) as { entries: { id: string; questions: number }[] };
    expect(index.entries.length).toBeGreaterThan(200);
    for (const e of index.entries.filter((_, i) => i % 9 === 0)) {
      const exam = JSON.parse(fs.readFileSync(`public/examenes/e/${e.id}.json`, "utf8")) as { items: { enunciado: string; opciones: string[]; correcta: number }[] };
      expect(exam.items).toHaveLength(e.questions);
      for (const it of exam.items) {
        expect(it.enunciado.length).toBeGreaterThan(7);
        expect(it.opciones.length).toBeGreaterThanOrEqual(3);
        expect(it.correcta).toBeGreaterThanOrEqual(0);
        expect(it.correcta).toBeLessThan(it.opciones.length);
      }
    }
  });
});

describe("repartir preguntas por temas", () => {
  it("los temas son las carpetas sin subcarpetas que cuelgan del curso", async () => {
    const { leafTopics } = await import("../supabase/functions/_shared/ai");
    const f = (id: string, parent_id: string | null) => ({ id, parent_id, name: id, instructions: "" });
    const tree = [f("curso", null), f("parte", "curso"), f("t1", "parte"), f("t2", "parte"), f("t3", "curso"), f("otro", null), f("x", "otro")];
    expect(leafTopics(tree, "curso").map((x) => x.id)).toEqual(["t1", "t2", "t3"]);
    expect(leafTopics(tree, "parte").map((x) => x.id)).toEqual(["t1", "t2"]);
    expect(leafTopics(tree, "t1")).toEqual([]);
  });
  it("solo acepta asignaciones válidas, una por pregunta, y deja fuera las dudosas", async () => {
    const { readAssignments, classifyPrompt, parseRequest: parse } = await import("../supabase/functions/_shared/ai");
    const map = readAssignments(
      [{ pregunta: 1, tema: 2 }, { pregunta: 2, tema: 0 }, { pregunta: 3, tema: 9 }, { pregunta: 1, tema: 1 }, { pregunta: 7, tema: 1 }, { pregunta: 4, tema: 1 }],
      4,
      3,
    );
    expect([...map]).toEqual([[0, 1], [3, 0]]);
    const p = classifyPrompt([{ name: "Tema 1. Plazos", text: "Cómputo. Ampliación." }], [{ enunciado: "¿Qué plazo…?", correcta: "Tres meses" }]);
    expect(p).toContain("1. Tema 1. Plazos — Cómputo. Ampliación.");
    expect(p).toContain("1. ¿Qué plazo…? [Respuesta: Tres meses]");
    expect(parse({ action: "classify", org_id: ORG, folder_id: ORG, item_ids: [MAT, MAT] })).toEqual({ ok: true, req: { action: "classify", org_id: ORG, folder_id: ORG, item_ids: [MAT] } });
    expect(parse({ action: "classify", org_id: ORG, item_ids: [MAT] })).toEqual({ ok: false, error: "folder_id" });
    expect(parse({ action: "classify", org_id: ORG, folder_id: ORG, item_ids: [] })).toEqual({ ok: false, error: "item_ids" });
  });
  it("el banco incluye los exámenes de Mossos, con sus respuestas", async () => {
    const fs = await import("node:fs");
    const extra = JSON.parse(fs.readFileSync("public/examenes/extra.json", "utf8")) as { entries: { id: string; questions: number }[] };
    expect(extra.entries.map((e) => e.id).sort()).toEqual(["mossos-46-002-19", "mossos-46-002-23", "mossos-46-17", "mossos-46-23", "mossos-46-24"]);
    const exam = JSON.parse(fs.readFileSync("public/examenes/e/mossos-46-24.json", "utf8")) as { items: { enunciado: string; opciones: string[]; correcta: number }[] };
    expect(exam.items).toHaveLength(30);
    // primera pregunta del modelo 01: la plantilla oficial da la C
    expect(exam.items[0].opciones[exam.items[0].correcta]).toBe("Occidental.");
  });
});

describe("ficha del alumno", () => {
  it("junta exámenes y práctica: evolución, medias y temas de peor a mejor", async () => {
    const { studentStats } = await import("../src/lib/quiz");
    const base = { opciones: ["a", "b"], fundamento: "", explicacion: "", intro: "" };
    const quiz = {
      id: "z", org_id: ORG, folder_id: null, title: "Simulacro 1", code: "", open: true, show_results: true, penalty: 0, minutes: null, access: "roster" as const, group_filter: "", max_attempts: 1, case_weight: 0.5, created_at: "",
      questions: [
        { ...base, enunciado: "P1", correcta: 0, tema: "Plazos" },
        { ...base, enunciado: "P2", correcta: 1, tema: "Plazos" },
        { ...base, enunciado: "P3", correcta: 0, tema: "Silencio" },
        { ...base, tipo: "desarrollo" as const, enunciado: "Caso", opciones: [], correcta: -1, tema: "Casos" },
      ],
    };
    const att = (id: string, answers: (number | string | null)[], score: number, at: string, status: "corregido" | "pendiente" = "corregido") => ({ id, quiz_id: "z", student_id: "s", student_label: "x", group_label: "", answers, status, test_score: score, cases: [{ q: 3, nota: 4, payload: null }], n_correct: 0, n_wrong: 0, n_blank: 0, score, submitted_at: at });
    const ses = (id: string, results: { tema: string; ok: boolean | null }[], score: number | null, at: string | null) => ({ id, course_id: "c", student_id: "s", questions: results.map((r) => ({ enunciado: "", opciones: [], correcta: 0, tema: r.tema })), answers: null, results, n_correct: null, n_wrong: null, n_blank: null, score, created_at: at ?? "", submitted_at: at });
    const s = studentStats(
      [quiz],
      [att("a1", [0, 0, null, "texto"], 5, "2026-12-01T10:00:00Z"), att("a2", [0, 1, 0, "texto"], 9, "2026-12-05T10:00:00Z"), att("a3", [1, 1, 1, ""], 0, "2026-12-06T10:00:00Z", "pendiente")],
      [ses("p1", [{ tema: "Plazos", ok: false }, { tema: "Silencio", ok: true }, { tema: "Silencio", ok: null }, { tema: "", ok: true }], 5, "2026-12-03T10:00:00Z"), ses("p2", [{ tema: "Plazos", ok: true }], null, null)],
    );
    expect(s.exams).toBe(2);
    expect(s.practice).toBe(1);
    expect(s.avgExams).toBe(7);
    expect(s.avgPractice).toBe(5);
    expect(s.avgCases).toBe(4);
    expect(s.timeline.map((x) => [x.kind, x.score])).toEqual([["examen", 5], ["practica", 5], ["examen", 9]]);
    // Plazos: 3 de 5 (4 de exámenes + 1 de práctica); Silencio: 2 de 2 (una en blanco no cuenta) → no llega a 3 y no sale
    expect(s.topics).toEqual([{ topic: "Plazos", n: 5, ok: 3, pct: 60 }]);
  });
  it("las preguntas sin tema propio toman el de su carpeta al entrar en un examen", async () => {
    const { quizQuestions } = await import("../src/lib/quiz");
    const item = { id: "1", org_id: ORG, folder_id: "f1", material_id: null, kind: "test" as const, topic: "", created_at: "", payload: { enunciado: "P", opciones: ["a", "b"], correcta: 0, fundamento: "", cita_literal: "", explicacion: "", tema: "" } };
    expect(quizQuestions([item], () => "Tema 4. Plazos")[0].tema).toBe("Tema 4. Plazos");
    expect(quizQuestions([{ ...item, payload: { ...item.payload, tema: "Epígrafe propio" } }], () => "")[0].tema).toBe("Epígrafe propio");
  });
});

describe("generar en tandas sin repetir", () => {
  const base = { action: "generate", org_id: ORG, folder_id: null, material_ids: [MAT], kind: "test", count: 20 };
  it("acepta los enunciados ya redactados, recortados y sin vacíos", () => {
    const r = parseRequest({ ...base, avoid: ["  ¿Cuál es   el plazo?  ", "", "x".repeat(500), 7] });
    expect(r.ok && r.req.action === "generate" && r.req.avoid).toEqual(["¿Cuál es el plazo?", "x".repeat(160), "7"]);
  });
  it("los pasa al modelo para que no los repita", () => {
    const r = parseRequest({ ...base, avoid: ["¿Cuál es el plazo máximo para resolver?"] });
    if (!r.ok || r.req.action !== "generate") throw new Error("petición no válida");
    expect(generatePrompt(r.req)).toContain("- ¿Cuál es el plazo máximo para resolver?");
    const none = parseRequest(base);
    if (!none.ok || none.req.action !== "generate") throw new Error("petición no válida");
    expect(generatePrompt(none.req)).not.toContain("ya están redactadas");
  });
});

describe("banco como hoja de cálculo", () => {
  it("saca una fila por pregunta, también las de un supuesto, y escapa comillas y saltos", () => {
    const q = (enunciado: string) => ({ enunciado, opciones: ["Uno", 'Dos "bis"', "Tres"], correcta: 1, fundamento: "art. 21", cita_literal: "", explicacion: "Porque\nsí", tema: "", cita_verificada: true });
    const base = { org_id: ORG, folder_id: null, material_id: null, created_at: "" };
    const csv = itemsAsCsv([
      { ...base, id: "1", kind: "test", topic: "Plazos", payload: q("¿Plazo; máximo?") },
      { ...base, id: "2", kind: "supuesto", topic: "Registro", payload: { titulo: "S", contexto: "La Sra. Pons", tema: "", situaciones: [{ titulo: "1", enunciado: "presenta un escrito.", preguntas: [q("¿Qué hace?")] }] } },
      { ...base, id: "3", kind: "caso", topic: "", payload: { titulo: "C", enunciado: "", preguntas: [], solucion: "", criterios: [], fundamentos: [], tema: "" } },
    ] as never);
    const lines = csv.replace("\uFEFF", "").split("\r\n");
    expect(lines).toHaveLength(3);
    expect(lines[1]).toBe('"Plazos";"";"¿Plazo; máximo?";"Uno";"Dos ""bis""";"Tres";"";"";"B";"art. 21";"Porque sí";""');
    expect(lines[2]).toContain('"La Sra. Pons presenta un escrito.";"¿Qué hace?"');
  });
});

describe("importar y explicar preguntas", () => {
  it("valida las peticiones", () => {
    expect(parseRequest({ action: "import", org_id: ORG, text: "corto" })).toEqual({ ok: false, error: "text" });
    const ok = parseRequest({ action: "import", org_id: ORG, folder_id: null, text: " " + "x".repeat(50) });
    expect(ok.ok && ok.req.action === "import" && ok.req.text.length).toBe(50);
    expect(parseRequest({ action: "explain", org_id: ORG, item_ids: [] })).toEqual({ ok: false, error: "item_ids" });
    expect(parseRequest({ action: "explain", org_id: ORG, item_ids: Array(26).fill(0).map((_, i) => MAT.slice(0, -2) + String(10 + i)) })).toEqual({ ok: false, error: "item_ids" });
    const ex = parseRequest({ action: "explain", org_id: ORG, item_ids: [MAT, MAT] });
    expect(ex.ok && ex.req.action === "explain" && [ex.req.item_ids, ex.req.material_ids]).toEqual([[MAT], []]);
  });
  it("solo importa las preguntas que traen su respuesta", () => {
    const r = readImported([
      { enunciado: " ¿Plazo? ", opciones: ["Un mes", " Tres meses ", ""], correcta: 1, tema: "Tema 4" },
      { enunciado: "Sin respuesta", opciones: ["a", "b"], correcta: -1 },
      { enunciado: "Fuera de rango", opciones: ["a", "b"], correcta: 2 },
      { enunciado: "", opciones: ["a", "b"], correcta: 0 },
      { enunciado: "Una opción", opciones: ["a"], correcta: 0 },
    ]);
    expect([r.questions.length, r.noAnswer, r.dropped]).toEqual([1, 2, 2]);
    expect(r.questions[0]).toEqual({ enunciado: "¿Plazo?", opciones: ["Un mes", "Tres meses"], correcta: 1, fundamento: "", cita_literal: "", explicacion: "", tema: "Tema 4" });
  });
  it("aplica las explicaciones sin pisar el fundamento y solo guarda citas que están en el temario", () => {
    const q = (fundamento = "") => ({ enunciado: "¿Plazo?", opciones: ["Uno", "Tres"], correcta: 1, fundamento, cita_literal: "", explicacion: "", tema: "" });
    const temario = "Artículo 21. El plazo máximo será de tres meses cuando la norma no fije otro.";
    const out = [
      { pregunta: 1, explicacion: "Son tres meses.", fundamento: "art. 21.3", cita_literal: "El plazo máximo será de tres meses", revisar: "" },
      { pregunta: 2, explicacion: "Son tres meses.", fundamento: "art. 99", cita_literal: "una cita que no está en el texto", revisar: "La norma ha cambiado." },
      { pregunta: 3, explicacion: "", fundamento: "", cita_literal: "", revisar: "" },
      { pregunta: 9, explicacion: "No existe", fundamento: "", cita_literal: "", revisar: "" },
    ];
    const [a, b, c] = applyExplanations([q(), q("art. 21 (oficial)"), q()], out, temario);
    expect(a).toMatchObject({ explicacion: "Son tres meses.", fundamento: "art. 21.3", cita_verificada: true, explicacion_ia: true });
    expect(a?.sin_temario).toBeUndefined();
    expect(b).toMatchObject({ fundamento: "art. 21 (oficial)", cita_literal: "", revisar: "La norma ha cambiado." });
    expect(b?.cita_verificada).toBeUndefined();
    expect(c).toBeNull();
    const [d] = applyExplanations([q()], [out[0]], "");
    expect(d).toMatchObject({ sin_temario: true, cita_literal: "" });
  });
  it("manda al modelo la respuesta que consta como correcta", () => {
    expect(explainPrompt([{ enunciado: "¿Plazo?", opciones: ["Uno", "Tres"], correcta: 1 }])).toContain("Respuesta que consta como correcta: b");
  });
});

describe("idioma con el que nace un curso", () => {
  it("catalán para un programa en catalán, y el de la aplicación en los demás", async () => {
    const { courseLang } = await import("../src/app/ai/NewCourse");
    const fs = await import("node:fs");
    const cat = JSON.parse(fs.readFileSync("public/catalogo/g/2022355c.json", "utf8")).sections;
    const cas = JSON.parse(fs.readFileSync("public/catalogo/g/age-auxiliar-2026.json", "utf8")).sections;
    expect(courseLang(cat, "es")).toBe("ca");
    expect(courseLang(cas, "es")).toBeNull();
    expect(courseLang(cas, "ca")).toBe("ca");
    expect(courseLang([], "en")).toBe("en");
  });
});
