import { lazy, StrictMode, Suspense } from "react";
import { createRoot } from "react-dom/client";
import { Toaster } from "sonner";

import "./index.css";
import type { PortalData } from "../../src/auth/portalData";
import { TooltipProvider } from "@/components/ui/tooltip";
import { readPortalData } from "@/lib/portal";
import { ConsentPage, LoginPage, ResetExpiredPage, ResetPasswordPage, SignupPage } from "@/pages/AuthPages";

const BenchmarksPage = lazy(() => import("@/pages/BenchmarksPage").then((m) => ({ default: m.BenchmarksPage })));
const ConnectionsPage = lazy(() => import("@/pages/ConnectionsPage").then((m) => ({ default: m.ConnectionsPage })));
const MonitorPage = lazy(() => import("@/pages/MonitorPage").then((m) => ({ default: m.MonitorPage })));
const SetupPage = lazy(() => import("@/pages/SetupPage").then((m) => ({ default: m.SetupPage })));
const SiteHealthPage = lazy(() => import("@/pages/SiteHealthPage").then((m) => ({ default: m.SiteHealthPage })));
const PageSpeedPage = lazy(() => import("@/pages/PageSpeedPage").then((m) => ({ default: m.PageSpeedPage })));

function Page({ data }: { data: PortalData }) {
  switch (data.page) {
    case "login":
      return <LoginPage data={data} />;
    case "signup":
      return <SignupPage data={data} />;
    case "reset":
      return <ResetPasswordPage data={data} />;
    case "reset-expired":
      return <ResetExpiredPage data={data} />;
    case "consent":
      return <ConsentPage data={data} />;
    case "setup":
      return <SetupPage data={data} />;
    case "connections":
      return <ConnectionsPage data={data} />;
    case "benchmarks":
      return <BenchmarksPage data={data} />;
    case "monitor":
      return <MonitorPage data={data} />;
    case "site-health":
      return <SiteHealthPage data={data} />;
    case "page-speed":
      return <PageSpeedPage data={data} />;
  }
}

async function boot() {
  let data = readPortalData();
  if (!data && import.meta.env.DEV) {
    const { devFixture } = await import("./dev/fixtures");
    data = devFixture(new URLSearchParams(window.location.search).get("page"));
  }
  const root = document.getElementById("root");
  if (!data || !root) return;
  createRoot(root).render(
    <StrictMode>
      <TooltipProvider>
        <Suspense fallback={<div className="shell pt-14 text-sm text-zinc-500">Loading...</div>}>
          <Page data={data} />
        </Suspense>
        <Toaster
          position="bottom-right"
          toastOptions={{
            classNames: {
              toast: "!font-sans !rounded-lg !border-zinc-200 !shadow-[0_8px_30px_-6px_rgba(0,0,0,0.14)] !text-[13px]",
              description: "!text-zinc-500",
            },
          }}
        />
      </TooltipProvider>
    </StrictMode>,
  );
}

void boot();
