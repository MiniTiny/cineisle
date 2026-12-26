// Android API34 Character.digit(char, 10), captured for every BMP code unit.
// Supplementary digits are not accepted by Java's char-based numeric parsers.
const decimalZeroes: number[] = [48, 1632, 1776, 1984, 2406, 2534, 2662, 2790,
  2918, 3046, 3174, 3302, 3430, 3558, 3664, 3792, 3872, 4160, 4240, 6112, 6160,
  6470, 6608, 6784, 6800, 6992, 7088, 7232, 7248, 42528, 43216, 43264, 43472,
  43504, 43600, 44016, 65296];

export function subtitleDecimalDigit(codeUnit: number): number {
  if (!Number.isInteger(codeUnit)) { return -1; }
  for (const zero of decimalZeroes) {
    if (codeUnit < zero) { break; }
    if (codeUnit < zero + 10) { return codeUnit - zero; }
  }
  return -1;
}

export function subtitleUnsignedInteger(value: string): number | undefined {
  if (value.length === 0) { return undefined; }
  let number = 0;
  for (let i = 0; i < value.length; ++i) {
    const digit = subtitleDecimalDigit(value.charCodeAt(i));
    if (digit < 0) { return undefined; }
    number = number * 10 + digit;
    if (!Number.isSafeInteger(number)) { return undefined; }
  }
  return number;
}
