interface RadixValue { digits: string; scale: number }

// Fixed kotlinx.serialization1.6.2 integer lexer and Java Float/Double value semantics.
export class CatalogDtoNumbers {
  private static readonly longMagnitude: string = '9223372036854775808';
  private static readonly longMinimum: string = '-9223372036854775808';
  private static readonly longDoubleBoundary: number = 9223372036854775808;
  static integer(value: string, bits: number): string {
    const match = /^(-?)(\d+)(?:[eE]([+-]?\d+))?$/.exec(value); if (!match) { throw new Error('api_response_invalid'); }
    const digits = match[2].replace(/^0+/, '') || '0';
    if (digits.length > CatalogDtoNumbers.longMagnitude.length || (digits.length === CatalogDtoNumbers.longMagnitude.length && digits > CatalogDtoNumbers.longMagnitude)) { throw new Error('api_numeric_range'); }
    let result = (match[1] && digits !== '0' ? '-' : '') + digits;
    if (match[3] !== undefined) {
      // The fixed lexer first accumulates a negative Long, then uses Double for scientific notation.
      const negative = -Number(digits) * Math.pow(10, Number(match[3]));
      if (!Number.isFinite(negative) || Math.abs(negative) > CatalogDtoNumbers.longDoubleBoundary || Math.floor(negative) !== negative) { throw new Error('api_numeric_range'); }
      const internal = negative === -CatalogDtoNumbers.longDoubleBoundary ? CatalogDtoNumbers.longMinimum : negative.toFixed(0);
      if (!match[1] && internal === CatalogDtoNumbers.longMinimum) { throw new Error('api_numeric_range'); }
      result = match[1] ? internal : (internal[0] === '-' ? internal.slice(1) : internal);
    } else if (!match[1] && digits === CatalogDtoNumbers.longMagnitude) { throw new Error('api_numeric_range'); }
    if (result === '-0') { result = '0'; }
    if (bits === 32) {
      const number = Number(result); if (number < -2147483648 || number > 2147483647) { throw new Error('api_numeric_range'); }
    }
    return result;
  }
  private static normalize(value: RadixValue): RadixValue {
    value.digits = value.digits.replace(/^0+/, '') || '0';
    if (value.digits === '0') { return { digits: '0', scale: 0 }; }
    const trimmed = value.digits.replace(/0+$/, ''); value.scale += value.digits.length - trimmed.length; value.digits = trimmed; return value;
  }
  private static compare(left: RadixValue, right: RadixValue): number {
    const a = CatalogDtoNumbers.normalize(left), b = CatalogDtoNumbers.normalize(right);
    const magnitude = (a.digits.length + a.scale) - (b.digits.length + b.scale);
    if (magnitude) { return magnitude < 0 ? -1 : 1; }
    for (let i = 0; i < Math.max(a.digits.length, b.digits.length); ++i) {
      const x = a.digits[i] ?? '0', y = b.digits[i] ?? '0'; if (x !== y) { return x < y ? -1 : 1; }
    }
    return 0;
  }
  private static multiply(digits: string, factor: number): string {
    let result = '', carry = 0;
    for (let i = digits.length - 1; i >= 0; --i) {
      const n = Number(digits[i]) * factor + carry; result = String(n % 10) + result; carry = Math.floor(n / 10);
    }
    return (carry ? String(carry) : '') + result;
  }
  private static binary(value: number): RadixValue {
    const buffer = new ArrayBuffer(8), view = new DataView(buffer); view.setFloat64(0, value, false);
    const high = view.getUint32(0, false), low = view.getUint32(4, false), exponent = (high >>> 20) & 2047;
    const significand = (high & 1048575) * 4294967296 + low + (exponent ? 4503599627370496 : 0);
    return { digits: significand.toString(2), scale: (exponent ? exponent - 1023 : -1022) - 52 };
  }
  private static decimal(value: number): RadixValue {
    const binary = CatalogDtoNumbers.binary(value); let digits = parseInt(binary.digits, 2).toFixed(0), scale = 0;
    if (binary.scale >= 0) { for (let i = 0; i < binary.scale; ++i) { digits = CatalogDtoNumbers.multiply(digits, 2); } }
    else { for (let i = 0; i < -binary.scale; ++i) { digits = CatalogDtoNumbers.multiply(digits, 5); } scale = binary.scale; }
    return CatalogDtoNumbers.normalize({ digits: digits, scale: scale });
  }
  private static decimalLiteral(value: string): RadixValue {
    const match = /^([\d.]+)(?:[eE]([+-]?\d+))?$/.exec(value)!;
    const dot = match[1].indexOf('.'), fractional = dot < 0 ? 0 : match[1].length - dot - 1;
    return CatalogDtoNumbers.normalize({ digits: match[1].replace('.', ''), scale: Number(match[2] ?? 0) - fractional });
  }
  private static roundedBinary(value: RadixValue, precision: number, minimumExponent: number, maximumExponent: number): number {
    const digits = value.digits.replace(/^0+/, ''); if (!digits) { return 0; }
    const top = digits.length - 1 + value.scale, quantum = minimumExponent - (precision - 1);
    if (top > maximumExponent + 1) { return Infinity; }
    if (top < quantum - 1) { return 0; }
    const keep = Math.max(0, Math.min(precision, top - quantum + 1)), shift = Math.max(0, digits.length - keep);
    let significand = keep ? parseInt(digits.slice(0, keep), 2) : 0;
    if (shift > 0 && digits[keep] === '1' && (digits.slice(keep + 1).includes('1') || significand % 2 !== 0)) { ++significand; }
    const result = significand * Math.pow(2, value.scale + shift);
    return result >= Math.pow(2, maximumExponent + 1) ? Infinity : result;
  }
  private static hexadecimal(value: string): RadixValue {
    const match = /^0[xX]([\da-fA-F]*)(?:\.([\da-fA-F]*))?[pP]([+-]?\d+)$/.exec(value)!;
    const integer = match[1], fractional = match[2] ?? '';
    const digits = (integer + fractional).split('').map((char: string) => parseInt(char, 16).toString(2).padStart(4, '0')).join('');
    return { digits: digits, scale: Number(match[3]) - fractional.length * 4 };
  }
  private static floatNeighbor(value: number, direction: number): number {
    const view = new DataView(new ArrayBuffer(4)); view.setFloat32(0, value, false); view.setUint32(0, view.getUint32(0, false) + direction, false); return view.getFloat32(0, false);
  }
  private static roundedDecimalFloat(value: number, exact: RadixValue): number {
    const rounded = new Float32Array([value])[0]; if (rounded === value) { return rounded; }
    const lower = rounded === Infinity ? CatalogDtoNumbers.floatNeighbor(Infinity, -1) : value > rounded ? rounded : CatalogDtoNumbers.floatNeighbor(rounded, -1);
    const upper = rounded === Infinity ? Math.pow(2, 128) : value > rounded ? CatalogDtoNumbers.floatNeighbor(rounded, 1) : rounded;
    const midpoint = (lower + upper) / 2;
    if (value !== midpoint) { return rounded; }
    const order = CatalogDtoNumbers.compare(exact, CatalogDtoNumbers.decimal(midpoint));
    return order < 0 ? lower : order > 0 ? (upper === Math.pow(2, 128) ? Infinity : upper) : rounded;
  }
  static floating(value: string, bits: number): string {
    const text = value.replace(/^[\x00-\x20]+|[\x00-\x20]+$/g, '').replace(/[fFdD]$/, '');
    const negative = text[0] === '-', magnitude = /^[+-]/.test(text) ? text.slice(1) : text;
    const hex = /^0[xX](?:[\da-fA-F]+(?:\.[\da-fA-F]*)?|\.[\da-fA-F]+)[pP][+-]?\d+$/.test(magnitude);
    if (!hex && !/^(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?$/.test(magnitude)) { throw new Error('api_response_invalid'); }
    let number: number;
    if (hex) { number = CatalogDtoNumbers.roundedBinary(CatalogDtoNumbers.hexadecimal(magnitude), bits === 32 ? 24 : 53, bits === 32 ? -126 : -1022, bits === 32 ? 127 : 1023); }
    else {
      number = Number(magnitude);
      if (bits === 32 && Number.isFinite(number)) { number = CatalogDtoNumbers.roundedDecimalFloat(number, CatalogDtoNumbers.decimalLiteral(magnitude)); }
    }
    if (!Number.isFinite(number)) { throw new Error('api_numeric_range'); }
    if (negative) { number = -number; }
    return Object.is(number, -0) ? '-0' : number.toString();
  }
}
