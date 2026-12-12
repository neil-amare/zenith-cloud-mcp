import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { Toaster } from "sonner";

import "./index.css";
import type { PortalData } from "../../src/auth/portalData";
import { TooltipProvider } from "@/components/ui/tooltip";
import { readPortalData } from "@/lib/portal";
import { ConsentPage, LoginPage, ResetExpiredPage, ResetPasswordPage, SignupPage } from "@/pages/AuthPages";
import { BenchmarksPage } from "@/pages/BenchmarksPage";
import { ConnectionsPage } from "@/pages/ConnectionsPage";
import { MonitorPage } from "@/pages/MonitorPage";
import { SetupPage } from "@/pages/SetupPage";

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
        <Page data={data} />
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
