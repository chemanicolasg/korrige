import { Suspense, lazy } from 'react';
import { Link, Navigate, Route, Routes } from 'react-router-dom';
import { Spinner } from '../components/ui';
import { tr } from '../i18n/app';
import AppShell from './AppShell';
import { AuthProvider, useAuth } from './AuthContext';
import { ExamList, ExamNew } from './ExamList';
import Guide from './Guide';
import Login from './Login';

const ExamPage = lazy(() => import('./ExamPage'));
const OrgPage = lazy(() => import('./OrgPage'));
const AccountPage = lazy(() => import('./AccountPage'));
const PlanPage = lazy(() => import('./PlanPage'));
const CheckAnswers = lazy(() => import('./CheckAnswers'));
const AiPage = lazy(() => import('./ai/AiPage'));
const QuizPage = lazy(() => import('./QuizPage'));
const PracticePage = lazy(() => import('./PracticePage'));
const Demo = lazy(() => import('./Demo'));
const DevOmr = lazy(() => import('./DevOmr'));

function NotFound() {
  return (
    <div className="p-16 text-center">
      <h1 className="text-2xl font-semibold">{tr('Página no encontrada')}</h1>
      <Link to="/" className="btn mt-4">
        {tr('Ir al inicio')}
      </Link>
    </div>
  );
}

/**
 * Inicio de la aplicación. Las organizaciones con el asistente (academias) entran directamente
 * a su panel de cursos; el resto, a la lista de exámenes en papel.
 */
function Home() {
  const { org, aiOrgs } = useAuth();
  return org && aiOrgs.includes(org.id) ? <Navigate to="/app/ia" replace /> : <ExamList />;
}

function Private() {
  return (
    <AuthProvider fallback={<Spinner label={tr('Conectando…')} />}>
      <Routes>
        <Route path="/acceso" element={<Login />} />
        <Route path="/app" element={<AppShell />}>
          <Route index element={<Home />} />
          <Route path="examenes" element={<ExamList />} />
          <Route path="examenes/nuevo" element={<ExamNew />} />
          <Route path="examenes/:id/*" element={<ExamPage />} />
          <Route path="ia" element={<AiPage />} />
          <Route path="organizacion" element={<OrgPage />} />
          <Route path="plan" element={<PlanPage />} />
          <Route path="cuenta" element={<AccountPage />} />
          <Route path="guia" element={<Guide />} />
        </Route>
        <Route path="*" element={<NotFound />} />
      </Routes>
    </AuthProvider>
  );
}

/** Rutas de la aplicación (todo lo que no es la landing). */
export default function AppRoutes() {
  return (
    <Suspense fallback={<Spinner />}>
      <Routes>
        <Route path="/demo" element={<Demo />} />
        {/* pública, sin sesión: respuestas correctas de un examen publicado */}
        <Route path="/comprobar" element={<CheckAnswers />} />
        <Route path="/comprobar/:code" element={<CheckAnswers />} />
        {/* pública, sin sesión: el alumno contesta un examen en línea */}
        <Route path="/e" element={<QuizPage />} />
        <Route path="/e/:code" element={<QuizPage />} />
        <Route path="/e/:code/:pin" element={<QuizPage />} />
        {/* pública, sin sesión: portal del alumno de un curso (exámenes pendientes y práctica libre) */}
        <Route path="/p/:code" element={<PracticePage />} />
        <Route path="/p/:code/:pin" element={<PracticePage />} />
        <Route path="/dev/omr" element={<DevOmr />} />
        <Route path="*" element={<Private />} />
      </Routes>
    </Suspense>
  );
}
