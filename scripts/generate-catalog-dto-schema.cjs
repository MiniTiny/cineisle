const assert = require('node:assert/strict'), fs = require('node:fs'), path = require('node:path'), crypto = require('node:crypto');
const root = path.resolve(__dirname, '..');
const input = path.join(root, 'scripts/inputs/jellyfin-sdk-1.4.6-catalog.json');
const output = path.join(root, 'entry/src/main/ets/api/CatalogDtoSchema.ts');
const bytes = fs.readFileSync(input), data = JSON.parse(bytes);
assert.equal(data.sdkVersion, '1.4.6'); assert.equal(data.kotlinVersion, '1.9.22'); assert.equal(data.serializationVersion, '1.6.2');
assert.equal(Object.keys(data.definitions).length, 11); assert.equal(data.definitions[data.root.name].fields.length, 151);
const known = new Set(['CLASS', 'OBJECT', 'LIST', 'MAP', 'ENUM', 'STRING', 'BOOLEAN', 'INT', 'LONG', 'FLOAT', 'DOUBLE']);
function checkType(type) {
  assert.ok(known.has(type.kind) && typeof type.nullable === 'boolean' && typeof type.name === 'string');
  if (type.kind === 'CLASS' || type.kind === 'OBJECT') assert.ok(data.definitions[type.name]);
  if (type.kind === 'LIST') checkType(type.item);
  if (type.kind === 'MAP') { checkType(type.key); checkType(type.value); }
  if (type.kind === 'ENUM') assert.ok(type.values.length > 0 && new Set(type.values).size === type.values.length);
}
const definitions = Object.entries(data.definitions).map(([name, definition]) => {
  const fields = definition.fields.map(field => {
    assert.equal(typeof field.optional, 'boolean'); checkType(field.type);
    if (field.optional) { assert.equal(field.default, null); assert.equal(field.type.nullable, true); }
    return { name: field.field, optional: field.optional, type: field.type };
  });
  assert.equal(new Set(fields.map(field => field.name)).size, fields.length); return { name, fields };
});
assert.equal(definitions.reduce((total, value) => total + value.fields.length, 0), 289);
const digest = crypto.createHash('sha256').update(bytes).digest('hex');
const header = '// Generated from pinned Jellyfin SDK1.4.6 / Kotlin1.9.22 / serialization1.6.2 descriptors. Do not edit.\n// Input SHA256: ' + digest + '\n';
const declarations = 'export interface CatalogDtoType { name: string; kind: string; nullable: boolean; item?: CatalogDtoType; key?: CatalogDtoType; value?: CatalogDtoType; values?: string[] }\nexport interface CatalogDtoField { name: string; optional: boolean; type: CatalogDtoType }\nexport interface CatalogDtoDefinition { name: string; fields: CatalogDtoField[] }\n';
const result = header + declarations + 'export const catalogDtoRoot: CatalogDtoType = ' + JSON.stringify(data.root) + ';\nexport const catalogDtoQueryRoot: CatalogDtoType = ' + JSON.stringify(data.queryRoot) + ';\nexport const catalogDtoDefinitions: CatalogDtoDefinition[] = [\n' + definitions.map(value => '  ' + JSON.stringify(value)).join(',\n') + '\n];\n';
if (process.argv.includes('--check')) { assert.equal(fs.readFileSync(output, 'utf8'), result); console.log('Catalog DTO schema matches the pinned SDK descriptor input.'); }
else { fs.mkdirSync(path.dirname(output), { recursive: true }); fs.writeFileSync(output, result); console.log('Generated11 catalog DTO declarations with289 fields.'); }
