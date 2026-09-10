// ============================================================
// src/utils/searchHelpers.ts
// Utilitaires de recherche : normalisation sans accent, recherche floue
// ============================================================

/**
 * Normalise une chaîne de caractères en supprimant les accents,
 * les espaces superflus et en passant en minuscules.
 * Ex: "Crème Brûlée" -> "creme brulee"
 */
export function normalizeSearchText(str: string | null | undefined): string {
  if (!str) return '';
  return str
    .toString()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .trim();
}

/**
 * Vérifie si un texte cible contient tous les termes de recherche (insensible aux accents et à la casse).
 */
export function matchesSearch(target: string | null | undefined, query: string): boolean {
  if (!query) return true;
  if (!target) return false;
  
  const normalizedTarget = normalizeSearchText(target);
  const terms = normalizeSearchText(query).split(/\s+/).filter(Boolean);
  
  return terms.every(term => normalizedTarget.includes(term));
}
