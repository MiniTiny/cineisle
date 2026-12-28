// Explicit SDK1.4.6 wire fixtures. IDs are deterministic UUID bytes, never product-ID rewriting.
const crypto = require('node:crypto');
const uuid = label => crypto.createHash('sha256').update('catalog-test:' + String(label), 'utf8').digest('hex').slice(0, 32);
const movie = (label, extra = {}) => ({ Id: uuid(label), Name: String(label), Type: 'Movie', People: [], ...extra });
const library = (type = 'movies', label = 'library') => ({ Id: uuid(label), Name: String(label), Type: 'CollectionFolder', CollectionType: type });
const page = (items, total = items.length, start = 0) => ({ Items: items, TotalRecordCount: total, StartIndex: start });
module.exports = { uuid, movie, library, page };
