/**
 * Escape characters that have a meaning in regular expressions, so user input is matched
 * literally. Without this, a search for "a.*" or "(((((a)*)*)*)*" is treated as a pattern:
 * wrong results at best, and at worst a pattern that makes the regex engine work for a very
 * long time (ReDoS, regular-expression denial of service).
 */
export function escapeRegex(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}
