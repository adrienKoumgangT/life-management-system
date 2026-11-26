import { useQuery } from "@tanstack/react-query";
import { Navigate, Route, Routes } from "react-router-dom";
import { ApiError, get } from "./api/client";
import type { Me } from "./api/types";
import { Layout } from "./components/Layout";
import { AuditPage } from "./pages/Audit";
import { AuthPage } from "./pages/Auth";
import { FilesPage } from "./pages/Files";
import { MembersPage } from "./pages/Members";
import { Overview } from "./pages/Overview";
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
        <Route path="/files" element={<FilesPage />} />
        <Route path="/members" element={<MembersPage me={me.data} />} />
        <Route path="/security" element={<SecurityPage me={me.data} />} />
        <Route path="/audit" element={<AuditPage />} />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
    </Layout>
  );
}
