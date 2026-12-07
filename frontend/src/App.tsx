import { useQuery } from "@tanstack/react-query";
import { Navigate, Route, Routes } from "react-router-dom";
import { ApiError, get } from "./api/client";
import type { Me } from "./api/types";
import { Layout } from "./components/Layout";
import { AccountsPage } from "./pages/Accounts";
import { AuditPage } from "./pages/Audit";
import { CategoryPage } from "./pages/Category";
import { AuthPage } from "./pages/Auth";
import { ContactsPage } from "./pages/Contacts";
import { FilesPage } from "./pages/Files";
import { ImportPage } from "./pages/Import";
import { ImportReviewPage } from "./pages/ImportReview";
import { MembersPage } from "./pages/Members";
import { PersonPage } from "./pages/Person";
import { Overview } from "./pages/Overview";
import { RegisterPage } from "./pages/Register";
import { ReportsPage } from "./pages/Reports";
import { RulesPage } from "./pages/Rules";
import { TransactionsPage } from "./pages/Transactions";
import { TrendsPage } from "./pages/Trends";
import { SecurityPage } from "./pages/Security";

export function App() {
  const me = useQuery({ queryKey: ["me"], queryFn: () => get<Me>("/me") });

  if (me.isPending) return <p className="center muted">Loading…</p>;
  if (me.isError) {
    if (me.error instanceof ApiError && me.error.status === 401) return <AuthPage />;
    return <p className="center error">Cannot reach the API: {me.error.message}</p>;
  }

  return (
    <Layout me={me.data}>
      <Routes>
        <Route path="/" element={<Overview me={me.data} />} />
        <Route path="/accounts" element={<AccountsPage me={me.data} />} />
        <Route path="/accounts/:id" element={<RegisterPage />} />
        <Route path="/transactions" element={<TransactionsPage me={me.data} />} />
        <Route path="/reports" element={<ReportsPage />} />
        <Route path="/import" element={<ImportPage me={me.data} />} />
        <Route path="/import/:id" element={<ImportReviewPage me={me.data} />} />
        <Route path="/rules" element={<RulesPage me={me.data} />} />
        <Route path="/contacts" element={<ContactsPage me={me.data} />} />
        <Route path="/contacts/:id" element={<PersonPage me={me.data} />} />
        <Route path="/categories/:id" element={<CategoryPage me={me.data} />} />
        <Route path="/trends" element={<TrendsPage me={me.data} />} />
        <Route path="/files" element={<FilesPage />} />
        <Route path="/members" element={<MembersPage me={me.data} />} />
        <Route path="/security" element={<SecurityPage me={me.data} />} />
        <Route path="/audit" element={<AuditPage />} />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
    </Layout>
  );
}
