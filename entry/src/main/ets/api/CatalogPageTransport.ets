import { ApiQuery, ApiTransport } from './generated/JellyfinApi';
import { BaseItemDto, BaseItemDtoQueryResult } from './generated/Models';
import { NativeHttpTransport } from './NativeHttpTransport';
import { CatalogDtoWire } from './CatalogDtoWire';

export class CatalogWirePage implements BaseItemDtoQueryResult {
  Items: BaseItemDto[] = [];
  TotalRecordCount: number = 0;
  StartIndex: number = 0;
  fingerprintInputs: string[] = [];
}

// The generated API retains route/version/query ownership; native HTTP retains its owner and budget.
export class CatalogPageTransport implements ApiTransport {
  private native: NativeHttpTransport;
  private codec: CatalogDtoWire;
  constructor(native: NativeHttpTransport, codec: CatalogDtoWire) { this.native = native; this.codec = codec; }
  async request<T>(path: string, method: string, query: ApiQuery[], body: string): Promise<T> {
    if (method !== 'GET' || body) { throw new Error('api_parameter_invalid'); }
    return this.native.requestDecoded<T>(path, method, query, body, (source: string): T => {
      const typed = this.codec.page(source), result = new CatalogWirePage();
      result.TotalRecordCount = typed.total; result.StartIndex = typed.start;
      for (const item of typed.items) {
        result.Items.push(JSON.parse(item.domainPayload) as BaseItemDto);
        result.fingerprintInputs.push(item.fingerprintInput);
      }
      return result as Object as T;
    });
  }
  text(path: string, method: string, query: ApiQuery[], body: string): Promise<string> { return this.native.text(path, method, query, body); }
  url(path: string, query: ApiQuery[]): string { return this.native.url(path, query); }
}
