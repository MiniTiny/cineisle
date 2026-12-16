import { JsonReadLimits } from './JsonReadLimits';

export type CatalogJsonKind = 'object' | 'array' | 'string' | 'number' | 'boolean' | 'null';

// Numbers retain their original lexemes until the fixed SDK type is known.
export class CatalogJsonValue {
  members?: Map<string, CatalogJsonValue>;
  values?: CatalogJsonValue[];
  constructor(readonly kind: CatalogJsonKind, readonly text: string = '') {}
  static object(): CatalogJsonValue { const value = new CatalogJsonValue('object'); value.members = new Map(); return value; }
  static array(): CatalogJsonValue { const value = new CatalogJsonValue('array'); value.values = []; return value; }
  render(): string {
    if (this.kind === 'object') {
      return '{' + Array.from(this.members!.entries()).map(([key, value]) => JSON.stringify(key) + ':' + value.render()).join(',') + '}';
    }
    if (this.kind === 'array') { return '[' + this.values!.map((value: CatalogJsonValue) => value.render()).join(',') + ']'; }
    return this.kind === 'string' ? JSON.stringify(this.text) : this.text;
  }
}

export class CatalogWireJson {
  private position: number = 0;
  constructor(private readonly source: string) {}
  parse(): CatalogJsonValue {
    const value = this.value(0); this.space();
    if (this.position !== this.source.length) { throw new Error('api_response_invalid'); }
    return value;
  }
  private space(): void { while (this.position < this.source.length && /[\x20\x09\x0a\x0d]/.test(this.source[this.position])) { ++this.position; } }
  private take(expected: string): void {
    this.space(); if (this.source[this.position++] !== expected) { throw new Error('api_response_invalid'); }
  }
  private string(): string {
    this.space(); const start = this.position;
    if (this.source[this.position++] !== '"') { throw new Error('api_response_invalid'); }
    while (this.position < this.source.length) {
      const char = this.source[this.position++];
      if (char === '\\') { ++this.position; }
      else if (char === '"') {
        try { return JSON.parse(this.source.slice(start, this.position)) as string; }
        catch (e) { throw new Error('api_response_invalid'); }
      }
    }
    throw new Error('api_response_invalid');
  }
  private value(depth: number): CatalogJsonValue {
    if (depth > JsonReadLimits.maximumDepth) { throw new Error('api_response_invalid'); }
    this.space(); const char = this.source[this.position];
    if (char === '{') {
      ++this.position; const value = CatalogJsonValue.object(); this.space();
      if (this.source[this.position] === '}') { ++this.position; return value; }
      while (true) {
        const key = this.string(); this.take(':'); value.members!.set(key, this.value(depth + 1)); this.space();
        const next = this.source[this.position++]; if (next === '}') { return value; }
        if (next !== ',') { throw new Error('api_response_invalid'); }
      }
    }
    if (char === '[') {
      ++this.position; const value = CatalogJsonValue.array(); this.space();
      if (this.source[this.position] === ']') { ++this.position; return value; }
      while (true) {
        value.values!.push(this.value(depth + 1)); this.space();
        const next = this.source[this.position++]; if (next === ']') { return value; }
        if (next !== ',') { throw new Error('api_response_invalid'); }
      }
    }
    if (char === '"') { return new CatalogJsonValue('string', this.string()); }
    for (const literal of ['null', 'true', 'false']) {
      if (this.source.startsWith(literal, this.position)) {
        this.position += literal.length; return new CatalogJsonValue(literal === 'null' ? 'null' : 'boolean', literal);
      }
    }
    const start = this.position;
    while (this.position < this.source.length && !/[\x20\x09\x0a\x0d,\]}]/.test(this.source[this.position])) { ++this.position; }
    const text = this.source.slice(start, this.position);
    // The SDK admits special floating values while decoding, but its default encoder rejects them for known fields.
    if (!/^-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?$/.test(text) && !/^-?(?:NaN|Infinity)$/.test(text)) { throw new Error('api_response_invalid'); }
    return new CatalogJsonValue('number', text);
  }
}
