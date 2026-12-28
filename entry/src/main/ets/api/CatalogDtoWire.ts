import { MediaIdentity } from '../utils/MediaIdentity';
import { CatalogJsonValue, CatalogWireJson } from './CatalogWireJson';
import { CatalogDtoDate } from './CatalogDtoDate';
import { CatalogDtoNumbers } from './CatalogDtoNumbers';
import { CatalogDtoType, CatalogDtoDefinition, catalogDtoDefinitions, catalogDtoRoot, catalogDtoQueryRoot } from './CatalogDtoSchema';

export class CatalogTypedItem {
  readonly payload: string;
  readonly fingerprintInput: string;
  readonly domainPayload: string;
  readonly id: string;
  readonly type: string;
  constructor(value: CatalogJsonValue, domain: CatalogJsonValue) {
    this.domainPayload = domain.render(); this.payload = value.render(); this.fingerprintInput = 'jellyfin-sdk1.4.6-typed-v1\n' + this.payload;
    this.id = value.members!.get('Id')!.text; this.type = value.members!.get('Type')!.text;
  }
}
export interface CatalogTypedPage { items: CatalogTypedItem[]; total: number; start: number }

// The private Harmony signature format preserves SDK DTO change equivalence; it is not a shared Android database digest.
export class CatalogDtoWire {
  private readonly definitions: Map<string, CatalogDtoDefinition> = new Map(catalogDtoDefinitions.map((definition: CatalogDtoDefinition) => [definition.name, definition]));
  constructor(private readonly dates: CatalogDtoDate) {}
  item(source: string): CatalogTypedItem {
    const raw = new CatalogWireJson(source).parse();
    return new CatalogTypedItem(this.value(raw, catalogDtoRoot), this.value(raw, catalogDtoRoot, true));
  }
  page(source: string): CatalogTypedPage {
    const raw = new CatalogWireJson(source).parse(), value = this.value(raw, catalogDtoQueryRoot), members = value.members!;
    const rawItems = raw.members!.get('Items')?.values ?? [];
    const items = members.get('Items');
    return { items: (items?.values ?? []).map((item: CatalogJsonValue, index: number) => new CatalogTypedItem(item, this.value(rawItems[index], catalogDtoRoot, true))),
      total: Number(members.get('TotalRecordCount')!.text), start: Number(members.get('StartIndex')!.text) };
  }
  private value(raw: CatalogJsonValue, type: CatalogDtoType, domain: boolean = false): CatalogJsonValue {
    if (raw.kind === 'null') { if (type.nullable) { return raw; } throw new Error('api_response_invalid'); }
    if (type.kind === 'CLASS' || type.kind === 'OBJECT') {
      if (raw.kind !== 'object') { throw new Error('api_response_invalid'); }
      const definition = this.definitions.get(type.name); if (!definition) { throw new Error('api_response_invalid'); }
      const result = CatalogJsonValue.object();
      for (const field of definition.fields) {
        const value = raw.members!.get(field.name);
        if (value === undefined || (value.kind === 'null' && field.optional)) {
          if (field.optional) { continue; } throw new Error('api_response_invalid');
        }
        result.members!.set(field.name, this.value(value, field.type, domain));
      }
      return result;
    }
    if (type.kind === 'LIST') {
      if (raw.kind !== 'array') { throw new Error('api_response_invalid'); }
      const result = CatalogJsonValue.array(); result.values = raw.values!.map((value: CatalogJsonValue) => this.value(value, type.item!, domain)); return result;
    }
    if (type.kind === 'MAP') {
      if (raw.kind !== 'object') { throw new Error('api_response_invalid'); }
      const result = CatalogJsonValue.object();
      raw.members!.forEach((value: CatalogJsonValue, key: string) => {
        const normalized = this.value(new CatalogJsonValue('string', key), type.key!, domain);
        result.members!.set(normalized.text, this.value(value, type.value!, domain));
      });
      return result;
    }
    if (type.kind === 'STRING' || type.kind === 'ENUM') {
      if (raw.kind !== 'string') { throw new Error('api_response_invalid'); }
      if (type.kind === 'ENUM' && !type.values!.includes(raw.text)) { throw new Error('api_response_invalid'); }
      if (type.name === 'UUID') { const id = MediaIdentity.require(raw.text); return new CatalogJsonValue('string', domain ? raw.text : id); }
      return new CatalogJsonValue('string', type.name === 'LocalDateTime' ? (domain ? this.dates.localUtc(raw.text) : this.dates.normalize(raw.text)) : raw.text);
    }
    if (type.kind === 'BOOLEAN') {
      if ((raw.kind !== 'boolean' && raw.kind !== 'string') || !/^(true|false)$/i.test(raw.text)) { throw new Error('api_response_invalid'); }
      return new CatalogJsonValue('boolean', raw.text.toLowerCase());
    }
    if (raw.kind !== 'number' && raw.kind !== 'string') { throw new Error('api_response_invalid'); }
    if (type.kind === 'INT' || type.kind === 'LONG') { return new CatalogJsonValue('number', CatalogDtoNumbers.integer(raw.text, type.kind === 'INT' ? 32 : 64)); }
    if (type.kind === 'FLOAT' || type.kind === 'DOUBLE') { return new CatalogJsonValue('number', CatalogDtoNumbers.floating(raw.text, type.kind === 'FLOAT' ? 32 : 64)); }
    throw new Error('api_response_invalid');
  }
}
