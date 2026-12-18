import Alert from "@cloudscape-design/components/alert";
import Button from "@cloudscape-design/components/button";
import Spinner from "@cloudscape-design/components/spinner";
import { useQuery } from "@tanstack/react-query";
import { Suspense, lazy } from "react";
import { Navigate, Route, Routes } from "react-router-dom";
import { ApiError, get } from "./api/client";
import type { Me } from "./api/types";
import { ErrorBoundary } from "./components/ErrorBoundary";
import { Layout } from "./components/Layout";

// Each page is its own chunk: the sign-in screen should not download the whole app.
const AccountsPage = lazy(() => import("./pages/Accounts").then((x) => ({ default: x.AccountsPage })));
const ProjectsPage = lazy(() => import("./pages/Projects").then((x) => ({ default: x.ProjectsPage })));
const ProjectDetailPage = lazy(() => import("./pages/ProjectDetail").then((x) => ({ default: x.ProjectDetailPage })));
const AssistantPage = lazy(() => import("./pages/Assistant").then((x) => ({ default: x.AssistantPage })));
const AiSettingsPage = lazy(() => import("./pages/AiSettings").then((x) => ({ default: x.AiSettingsPage })));
const BudgetsPage = lazy(() => import("./pages/Budgets").then((x) => ({ default: x.BudgetsPage })));
const AuditPage = lazy(() => import("./pages/Audit").then((x) => ({ default: x.AuditPage })));
const CategoryPage = lazy(() => import("./pages/Category").then((x) => ({ default: x.CategoryPage })));
const AuthPage = lazy(() => import("./pages/Auth").then((x) => ({ default: x.AuthPage })));
const ContactsPage = lazy(() => import("./pages/Contacts").then((x) => ({ default: x.ContactsPage })));
const FilesPage = lazy(() => import("./pages/Files").then((x) => ({ default: x.FilesPage })));
const ImportPage = lazy(() => import("./pages/Import").then((x) => ({ default: x.ImportPage })));
const ImportReviewPage = lazy(() => import("./pages/ImportReview").then((x) => ({ default: x.ImportReviewPage })));
const MembersPage = lazy(() => import("./pages/Members").then((x) => ({ default: x.MembersPage })));
const PersonPage = lazy(() => import("./pages/Person").then((x) => ({ default: x.PersonPage })));
const Overview = lazy(() => import("./pages/Overview").then((x) => ({ default: x.Overview })));
const RegisterPage = lazy(() => import("./pages/Register").then((x) => ({ default: x.RegisterPage })));
const ReportsPage = lazy(() => import("./pages/Reports").then((x) => ({ default: x.ReportsPage })));
const RulesPage = lazy(() => import("./pages/Rules").then((x) => ({ default: x.RulesPage })));
const TransactionsPage = lazy(() => import("./pages/Transactions").then((x) => ({ default: x.TransactionsPage })));
const TrendsPage = lazy(() => import("./pages/Trends").then((x) => ({ default: x.TrendsPage })));
const SecurityPage = lazy(() => import("./pages/Security").then((x) => ({ default: x.SecurityPage })));

export function App() {
  const me = useQuery({ queryKey: ["me"], queryFn: () => get<Me>("/me") });

  if (me.isPending) return <div className="center"><Spinner size="large" /></div>;
  if (me.isError) {
    if (me.error instanceof ApiError && me.error.status === 401) return <AuthPage />;
    return (
      <div className="center">
        <Alert type="error" header="Cannot reach the API" action={<Button onClick={() => me.refetch()}>Retry</Button>}>{me.error.message}</Alert>
      </div>
    );
  }

  return (
    <Layout me={me.data}>
      <ErrorBoundary>
      <Suspense fallback={<Spinner size="large" />}>
      <Routes>
        <Route path="/" element={<Overview me={me.data} />} />
        <Route path="/accounts" element={<AccountsPage me={me.data} />} />
        <Route path="/accounts/:id" element={<RegisterPage />} />
        <Route path="/transactions" element={<TransactionsPage me={me.data} />} />
        <Route path="/projects" element={<ProjectsPage me={me.data} />} />
        <Route path="/projects/:id" element={<ProjectDetailPage me={me.data} />} />
        <Route path="/budgets" element={<BudgetsPage me={me.data} />} />
        <Route path="/reports" element={<ReportsPage />} />
        <Route path="/import" element={<ImportPage me={me.data} />} />
        <Route path="/import/:id" element={<ImportReviewPage me={me.data} />} />
        <Route path="/rules" element={<RulesPage me={me.data} />} />
        <Route path="/contacts" element={<ContactsPage me={me.data} />} />
        <Route path="/contacts/:id" element={<PersonPage me={me.data} />} />
        <Route path="/categories/:id" element={<CategoryPage me={me.data} />} />
        <Route path="/trends" element={<TrendsPage me={me.data} />} />
        <Route path="/files" element={<FilesPage />} />
        <Route path="/assistant" element={<AssistantPage me={me.data} />} />
        <Route path="/ai" element={<AiSettingsPage />} />
        <Route path="/members" element={<MembersPage me={me.data} />} />
        <Route path="/security" element={<SecurityPage me={me.data} />} />
        <Route path="/audit" element={<AuditPage />} />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
      </Suspense>
      </ErrorBoundary>
    </Layout>
  );
}
