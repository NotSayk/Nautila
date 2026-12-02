import { db } from "../db";

/**
 * Réglages synchronisés entre les appareils (table `settings`), en JSON. Les préférences propres à
 * un appareil (thème, largeur de la barre latérale…) restent dans le stockage local du navigateur.
 */
export async function getSetting(key: string): Promise<unknown> {
  const [row] = await db().all<{ value: string }>("SELECT value FROM settings WHERE key = ?", [key]);
  if (!row) return undefined;
  try {
    return JSON.parse(row.value);
  } catch {
    return undefined;
  }
}

/** Enregistre un réglage ; rien n'est écrit (ni synchronisé) si la valeur n'a pas changé. */
export async function setSetting(key: string, value: unknown): Promise<void> {
  const json = JSON.stringify(value);
  await db().run(
    `INSERT INTO settings (key, value, updated_at) VALUES (?, ?, ?)
     ON CONFLICT (key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at
     WHERE settings.value IS NOT excluded.value`,
    [key, json, Date.now()],
  );
}
