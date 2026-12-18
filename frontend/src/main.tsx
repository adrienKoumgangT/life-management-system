import React from "react";
import ReactDOM from "react-dom/client";
import { BrowserRouter } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import "@cloudscape-design/global-styles/index.css";
import { applyMode, Mode } from "@cloudscape-design/global-styles";
import { App } from "./App";
import { StepUpProvider } from "./components/StepUp";
import "./styles.css";

// Follow the operating system's light/dark preference.
const dark = window.matchMedia("(prefers-color-scheme: dark)");
const syncMode = () => applyMode(dark.matches ? Mode.Dark : Mode.Light);
syncMode();
dark.addEventListener("change", syncMode);

const queryClient = new QueryClient({
  defaultOptions: { queries: { retry: false, refetchOnWindowFocus: false } },
});

ReactDOM.createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    <QueryClientProvider client={queryClient}>
      <BrowserRouter>
        <StepUpProvider>
          <App />
        </StepUpProvider>
      </BrowserRouter>
    </QueryClientProvider>
  </React.StrictMode>,
);
