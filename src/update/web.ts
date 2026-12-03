import { create } from "zustand";
import { isTauri } from "../db";

/**
 * Version web : un onglet resté ouvert (ou une copie gardée par le service worker) continue d'exécuter
 * l'ancien code après une mise à jour du serveur, sans que rien ne le signale. On relit régulièrement
 * /version.json, écrit à chaque construction (voir vite.config.ts), et on propose de recharger dès qu'il
 * annonce une autre construction que celle qui tourne.
 */

export const WEB_VERSION = __APP_VERSION__;
const WEB_BUILD = __APP_BUILD__;

/** Première vérification peu après l'ouverture, puis toutes les 30 minutes et au retour sur l'onglet. */
const FIRST_CHECK_DELAY = 5_000;
const CHECK_INTERVAL = 30 * 60 * 1000;
const MIN_GAP = 5 * 60 * 1000;

type WebUpdateState = {
  /** Version en ligne, quand elle diffère de celle qui tourne. */
  found: { version: string; build: string } | null;
  /** Construction écartée par « Plus tard » : plus proposée pendant cette session. */
  dismissed: string | null;
};

export const useWebUpdate = create<WebUpdateState>(() => ({ found: null, dismissed: null }));

/** Construction annoncée par le serveur, si elle diffère de `build` ; null sinon ou si la réponse est illisible. */
export function newerBuild(remote: unknown, build: string): { version: string; build: string } | null {
  if (!remote || typeof remote !== "object") return null;
  const { version, build: other } = remote as Record<string, unknown>;
  if (typeof version !== "string" || typeof other !== "string" || !other || other === build) return null;
  return { version, build: other };
}

/** Relit /version.json ; une erreur (hors connexion, serveur trop ancien pour l'avoir) est ignorée. */
export async function checkWebVersion(): Promise<void> {
  try {
    const res = await fetch("/version.json", { cache: "no-store" });
    if (!res.ok) return;
    const found = newerBuild(await res.json(), WEB_BUILD);
    if (found) useWebUpdate.setState({ found });
  } catch {
    /* hors connexion, ou page d'entrée renvoyée à la place : rien à proposer */
  }
}

export const dismissWebUpdate = () => useWebUpdate.setState((s) => ({ dismissed: s.found?.build ?? null }));

/** Recharge l'onglet : l'éditeur enregistre ce qui est en cours à la fermeture de la page (pagehide). */
export const reloadForUpdate = () => window.location.reload();

/** Lance les vérifications (version web en production seulement) ; renvoie de quoi les arrêter. */
export function startWebUpdateChecks(): () => void {
  if (!import.meta.env.PROD || isTauri()) return () => undefined;
  let last = 0;
  const check = () => {
    if (Date.now() - last < MIN_GAP) return;
    last = Date.now();
    void checkWebVersion();
  };
  const onVisible = () => document.visibilityState === "visible" && check();
  const first = setTimeout(check, FIRST_CHECK_DELAY);
  const timer = setInterval(() => {
    last = 0;
    check();
  }, CHECK_INTERVAL);
  document.addEventListener("visibilitychange", onVisible);
  window.addEventListener("online", check);
  return () => {
    clearTimeout(first);
    clearInterval(timer);
    document.removeEventListener("visibilitychange", onVisible);
    window.removeEventListener("online", check);
  };
}
