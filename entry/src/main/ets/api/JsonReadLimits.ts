// Shared inbound JSON nesting budget; preserves the existing native transport limit.
export class JsonReadLimits {
  static readonly maximumDepth: number = 128;
}
