declare module "hyphen/fr" {
  /** Coupures possibles d'un texte, marquées par `hyphenChar` (trait d'union conditionnel par défaut). */
  export function hyphenateSync(text: string, options?: { hyphenChar?: string; minWordLength?: number }): string;
}
