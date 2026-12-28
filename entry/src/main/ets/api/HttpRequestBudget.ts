// Optional owner-supplied budget across metadata probes, reads and endpoint recovery.
// Ordinary foreground clients continue to use the saved NetworkOptions unchanged.
export interface HttpRequestBudget {
  remainingMs: () => number;
  requestCapMs: number;
  exhausted: () => Error;
  // Revalidate the owner before each HTTP read, including anonymous recovery probes.
  admit?: () => Promise<void>;
}
