import { CatalogCaseData } from './CatalogCaseData';
const simpleCases = new Map<number, number>();
for (let i = 0; i < CatalogCaseData.simpleCasePairs.length; i += 2) {
  simpleCases.set(CatalogCaseData.simpleCasePairs[i], CatalogCaseData.simpleCasePairs[i + 1]);
}
const lowerMappings = new Map<number, string>();
for (const entry of CatalogCaseData.lowerMappings) { lowerMappings.set(entry.code, entry.value); }
const whitespace: Set<number> = new Set(CatalogCaseData.whitespace);
const capitalSigma: number = 0x03A3;
const requiresNativeCase: RegExp = /[\u0130\uD800-\uDBFF]/;
export function inRanges(code: number, ranges: number[]): boolean {
  let first = 0; let last = ranges.length / 2 - 1;
  while (first <= last) {
    const middle = Math.floor((first + last) / 2); const start = ranges[middle * 2]; const end = ranges[middle * 2 + 1];
    if (code < start) { last = middle - 1; } else if (code > end) { first = middle + 1; } else { return true; }
  }
  return false;
}
export function catalogTextOrder(left: string, right: string): number {
  return left < right ? -1 : left > right ? 1 : 0;
}
export function catalogTrim(value: string): string {
  let start = 0; let end = value.length;
  while (start < end && whitespace.has(value.charCodeAt(start))) { start++; }
  while (end > start && whitespace.has(value.charCodeAt(end - 1))) { end--; }
  return value.slice(start, end);
}
export function catalogCaseKey(value: string): string {
  const parts: string[] = [];
  // Android ignoreCase compares UTF16 code units, including unchanged surrogates.
  for (let i = 0; i < value.length; ++i) {
    const code = value.charCodeAt(i); parts.push(String.fromCharCode(simpleCases.get(code) ?? code));
  }
  return parts.join('');
}
export function catalogIgnoreCase(left: string, right: string): boolean {
  if (left.length !== right.length) { return false; }
  for (let i = 0; i < left.length; ++i) {
    const a = left.charCodeAt(i); const b = right.charCodeAt(i);
    if (a !== b && (simpleCases.get(a) ?? a) !== (simpleCases.get(b) ?? b)) { return false; }
  }
  return true;
}
export function catalogLowercase(value: string): string {
  const parts: string[] = [];
  if (!value.includes('\u03A3')) {
    for (let i = 0; i < value.length;) {
      const code = value.codePointAt(i)!; const width = code > 0xFFFF ? 2 : 1;
      parts.push(lowerMappings.get(code) ?? value.slice(i, i + width)); i += width;
    }
    return parts.join('');
  }
  if (!requiresNativeCase.test(value)) {
    // CaseMapper's ordinary path checks only adjacent UTF16 chars, not ignorable sequences.
    for (let i = 0; i < value.length; ++i) {
      const code = value.charCodeAt(i);
      if (code === capitalSigma) {
        const before = i > 0 && inRanges(value.charCodeAt(i - 1), CatalogCaseData.javaCasedRanges);
        const after = i + 1 < value.length && inRanges(value.charCodeAt(i + 1), CatalogCaseData.javaCasedRanges);
        parts.push(before && !after ? '\u03C2' : '\u03C3');
      } else { parts.push(lowerMappings.get(code) ?? value[i]); }
    }
    return parts.join('');
  }
  // Dotted capital I or any high surrogate makes the entire source use native ICU context.
  const points: number[] = [];
  for (let i = 0; i < value.length;) { const code = value.codePointAt(i)!; points.push(code); i += code > 0xFFFF ? 2 : 1; }
  let precededByCased = false;
  for (let i = 0; i < points.length; ++i) {
    const code = points[i];
    if (code === capitalSigma) {
      let followedByCased = false;
      for (let next = i + 1; next < points.length; ++next) {
        if (!inRanges(points[next], CatalogCaseData.ignorableRanges)) {
          followedByCased = inRanges(points[next], CatalogCaseData.casedRanges); break;
        }
      }
      parts.push(precededByCased && !followedByCased ? '\u03C2' : '\u03C3');
    } else { parts.push(lowerMappings.get(code) ?? String.fromCodePoint(code)); }
    if (!inRanges(code, CatalogCaseData.ignorableRanges)) { precededByCased = inRanges(code, CatalogCaseData.casedRanges); }
  }
  return parts.join('');
}
