import type { LayoutDoc, SheetConfig } from '../omr/layout';
import type { Mark } from '../omr/group';
import { tr } from '../i18n/app';

export type OrgRole = 'admin' | 'profesor';
export type ExamStatus = 'borrador' | 'hojas_descargadas' | 'con_resultados' | 'cerrado';

export const STATUS_LABEL: Record<ExamStatus, string> = {
  borrador: tr('Borrador'),
  hojas_descargadas: tr('Hojas descargadas'),
  con_resultados: tr('Con resultados'),
  cerrado: tr('Cerrado'),
};

export interface Organization {
  id: string;
  name: string;
  /** Propietario: el administrador que controla la organización y su facturación. */
  owner_id?: string | null;
  retention_months: number | null;
  exam_defaults?: ExamDefaults | null;
  /** Color de la marca (#rrggbb): tiñe el panel y las páginas del alumno. */
  brand_color?: string | null;
  created_at: string;
}
export interface Profile {
  id: string;
  email: string;
  full_name: string;
  /** Cuándo se le envió el correo de bienvenida. */
  welcomed_at?: string | null;
  /** Cuándo vio el tutorial de inicio. */
  onboarded_at?: string | null;
}
/** Carpeta personal de exámenes (privada de cada profesor). */
export interface ExamFolder {
  id: string;
  user_id: string;
  name: string;
  created_at: string;
}
export interface ExamFolderItem {
  user_id: string;
  exam_id: string;
  folder_id: string;
}
export interface Membership {
  org_id: string;
  user_id: string;
  role: OrgRole;
  created_at: string;
}
export interface Invitation {
  id: string;
  org_id: string;
  email: string;
  role: OrgRole;
  invited_by: string | null;
  created_at: string;
  accepted_at: string | null;
}

/** Plan y consumo del usuario (función my_plan() de la base de datos). */
export interface PlanInfo {
  plan: 'free' | 'plus';
  used: number;
  limit: number;
  period_end: string | null;
  cancel_at_period_end: boolean;
  status: string | null;
  interval: 'month' | 'year' | null;
  /** Organizaciones del usuario con plan Academy (sin límite de exámenes). */
  academy_orgs: string[];
}

export type Formula = 'none' | 'classic' | 'custom';
export interface GradingConfig {
  /** none: sin penalización · classic: errores/(k−1) · custom: penalización fija por error */
  formula: Formula;
  /** Puntos que resta cada error con la fórmula personalizada. */
  penalty: number;
  /** Nota máxima (por defecto 10). */
  scale: number;
  decimals: number;
  /** Permitir notas negativas (por defecto la mínima es 0). */
  allowNegative: boolean;
  /** Puntos que resta cada pregunta en blanco (por defecto 0: no restan). */
  blankPenalty?: number;
}
export const DEFAULT_GRADING: GradingConfig = { formula: 'none', penalty: 0.25, scale: 10, decimals: 2, allowNegative: false, blankPenalty: 0 };

/** Valores por defecto de la organización para los exámenes nuevos. */
export interface ExamDefaults {
  logo?: string;
  title?: string;
  idLabel?: string;
  idDigits?: number;
  /** Idioma de la hoja de respuestas: 'es' (por defecto), 'ca' o 'en'. */
  lang?: 'es' | 'ca' | 'en';
  grading?: GradingConfig;
}

/** Correspondencia entre modelos: modelo → (pregunta del modelo → pregunta del modelo A). */
export type ModelMap = Record<string, Record<string, number>>;

export interface Exam {
  id: string;
  org_id: string;
  owner_id: string;
  code: string;
  title: string;
  subject: string;
  group_name: string;
  session: string;
  exam_date: string | null;
  status: ExamStatus;
  sheet_config: SheetConfig;
  grading_config: GradingConfig;
  model_map: ModelMap;
  closed_at: string | null;
  images_purged_at: string | null;
  /** Primera subida de hojas: desde aquí cuenta el plazo de subida (PLAN.uploadWindowDays). */
  first_upload_at?: string | null;
  /** Respuestas correctas visibles para los alumnos en /comprobar. */
  answers_published?: boolean;
  /** Desde cuándo se ven (null = todavía no se han publicado nunca). */
  answers_publish_at?: string | null;
  /** Código elegido por el profesor; null = vale el código del examen. */
  answers_code?: string | null;
  /** Ofrecer a los alumnos la calculadora de nota. */
  answers_calculator?: boolean;
  created_at: string;
  updated_at: string;
}

/** Lo que recibe la página pública /comprobar (función public_answer_key). */
export type PublicKey =
  | { status: 'not_found' }
  | { status: 'scheduled'; title: string; subject: string; publish_at: string }
  | {
      status: 'published';
      title: string;
      subject: string;
      session: string;
      exam_date: string | null;
      n_questions: number;
      n_options: number;
      models: { model: string; answers: KeyAnswers }[];
      published_at: string | null;
      updated_at: string | null;
      /** Solo si el profesor activó la calculadora de nota. */
      grading: GradingConfig | null;
    };

export interface ExamLayoutRow {
  exam_id: string;
  layout: LayoutDoc;
}

/** Respuesta correcta de una pregunta: c = letras aceptadas, v = anulada. */
export interface KeyEntry {
  c: string[];
  v?: boolean;
}
export type KeyAnswers = Record<string, KeyEntry>;

export interface AnswerKey {
  id: string;
  exam_id: string;
  model: string;
  version: number;
  answers: KeyAnswers;
  source: 'manual' | 'escaneo';
  note: string;
  created_by: string | null;
  created_at: string;
}

export interface Student {
  id: string;
  exam_id: string;
  identifier: string;
  last_name: string;
  first_name: string;
  email: string;
  group_name: string;
}

export interface Upload {
  id: string;
  exam_id: string;
  file_names: string[];
  n_pages: number;
  n_sheets: number;
  n_excluded: number;
  uploaded_by: string | null;
  created_at: string;
}

export interface SheetPage {
  hoja_pagina: number;
  archivo: string;
  pdf_pagina: number;
  image_path?: string | null;
  girada: boolean;
  legible: boolean;
  qr: string | null;
  incidencias: string[];
}

export interface Sheet {
  id: string;
  exam_id: string;
  upload_id: string;
  seq: number;
  pages: SheetPage[];
  identifier_read: string;
  identifier: string;
  model_read: string | null;
  model: string | null;
  is_key: boolean;
  answers_read: Record<string, string>;
  /** letra, '' (en blanco) o '*' (nula: cuenta como error) */
  answers: Record<string, string>;
  marks: Record<string, Mark>;
  scores: Record<string, number[]>;
  id_scores: number[][];
  model_scores: number[];
  incidents: string[];
  excluded: boolean;
  excluded_reason: string | null;
  created_at: string;
}

export interface Result {
  sheet_id: string;
  exam_id: string;
  key_version: number;
  n_correct: number;
  n_wrong: number;
  n_blank: number;
  n_void: number;
  raw: number;
  grade: number;
}

export type ReviewKind =
  | 'doble'
  | 'floja'
  | 'id_dudoso'
  | 'modelo'
  | 'qr'
  | 'id_no_en_lista'
  | 'en_blanco'
  | 'id_duplicado'
  | 'pagina_faltante'
  | 'ilegible';

export const KIND_LABEL: Record<ReviewKind, string> = {
  doble: tr('Doble marca'),
  floja: tr('Marca floja'),
  id_dudoso: tr('Identificador incompleto o dudoso'),
  modelo: tr('Modelo no marcado'),
  qr: tr('QR no leído'),
  id_no_en_lista: tr('Identificador que no está en la lista'),
  en_blanco: tr('Hoja en blanco'),
  id_duplicado: tr('Identificador duplicado'),
  pagina_faltante: tr('Falta una página'),
  ilegible: tr('Hoja ilegible'),
};

export interface ReviewItem {
  id: string;
  exam_id: string;
  sheet_id: string;
  kind: ReviewKind;
  question: number | null;
  detail: Record<string, unknown>;
  status: 'pendiente' | 'resuelta';
  resolution: Record<string, unknown> | null;
  resolved_by: string | null;
  resolved_at: string | null;
  created_at: string;
}

export interface AuditEntry {
  id: number;
  org_id: string;
  exam_id: string | null;
  user_id: string | null;
  user_email: string;
  action: string;
  details: Record<string, unknown>;
  created_at: string;
}

export const INVALID = '*';
