import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./App";
import { isTauri } from "./db";
import { ErrorBoundary } from "./views/ErrorBoundary";
import "./index.css";
import { installDocFonts } from "./editor/docFonts";

// Polices proposées par le style du document (chargées seulement si une page les utilise).
installDocFonts();

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <ErrorBoundary>
      <App />
    </ErrorBoundary>
  </StrictMode>,
);

if (import.meta.env.PROD && !isTauri() && "serviceWorker" in navigator) {
  navigator.serviceWorker.register("/sw.js").catch(() => {
    /* sans service worker, l'app marche quand même en ligne */
  });
}
