import { lazy, Suspense } from "react";
import { BrowserRouter, Routes, Route } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { TooltipProvider } from "@/components/ui/tooltip";
import { Toaster } from "@/components/ui/sonner";
import { AuthProvider } from "@/contexts/AuthContext";
import ProtectedRoute from "@/components/ProtectedRoute";
import SGLayout from "@/components/SGLayout";
import Login from "@/pages/Login";
import Dashboard from "@/pages/Dashboard";

const Canais = lazy(() => import("@/pages/Canais"));
const Supply = lazy(() => import("@/pages/Supply"));
const SupplierPortal = lazy(() => import("@/pages/SupplierPortal"));
const FinanceiroCancelamentos = lazy(() => import("@/pages/FinanceiroCancelamentos"));
const FinanceiroNFEsRecebidas = lazy(() => import("@/pages/FinanceiroNFEsRecebidas"));

// SupplierPortal lives outside SGLayout, so it needs its own Suspense.
const PortalFallback = () => (
  <div className="flex items-center justify-center min-h-screen text-sg-text-tertiary text-sm">
    Carregando...
  </div>
);

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 1000 * 60 * 5,
      retry: 1,
      refetchOnWindowFocus: false,
    },
  },
});

export default function App() {
  return (
    <QueryClientProvider client={queryClient}>
      <TooltipProvider>
        <Toaster richColors position="top-right" />
        <BrowserRouter>
          <AuthProvider>
            <Routes>
              <Route path="/login" element={<Login />} />
              <Route
                path="/supplier"
                element={
                  <Suspense fallback={<PortalFallback />}>
                    <SupplierPortal />
                  </Suspense>
                }
              />
              <Route element={<ProtectedRoute />}>
                <Route element={<SGLayout />}>
                  <Route index element={<Dashboard />} />
                  <Route path="canais" element={<Canais />} />
                  <Route path="supply" element={<Supply />} />
                  <Route path="financeiro/cancelamentos" element={<FinanceiroCancelamentos />} />
                  <Route path="financeiro/nfs-recebidas" element={<FinanceiroNFEsRecebidas />} />
                </Route>
              </Route>
            </Routes>
          </AuthProvider>
        </BrowserRouter>
      </TooltipProvider>
    </QueryClientProvider>
  );
}
