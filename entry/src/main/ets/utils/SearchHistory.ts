// Search history storage policy. Length uses UTF-16 code units for format compatibility.
export class SearchHistoryRules {
  static readonly maxTermCodeUnits: number = 128;
  static readonly maxEntries: number = 20;
  static readonly maxSuggestions: number = 10;
}

// Match Android ArrayAdapter prefixes without changing the stored spelling or recency.
export function searchSuggestions(history: string[], draft: string): string[] {
  const prefix = draft.toLowerCase();
  const matches: string[] = [];
  const seen = new Set<string>();
  for (const term of history) {
    const key = term.toLowerCase();
    if (!key.trim() || seen.has(key)) { continue; }
    if (key.startsWith(prefix) || key.split(' ').some((word: string): boolean => word.startsWith(prefix))) {
      matches.push(term);
      seen.add(key);
      if (matches.length === SearchHistoryRules.maxSuggestions) { break; }
    }
  }
  return matches;
}
