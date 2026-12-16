// Explicit Harmony timezone and SHA256 adapters backed by host ICU/Node crypto.
// These exercise product orchestration; they do not prove the native platform implementations.
const crypto = require('node:crypto');
exports.install = platform => {
  class TimeZone {
    constructor(id = new Intl.DateTimeFormat().resolvedOptions().timeZone) { this.id = id; }
    getID() { return this.id; }
    getOffset(instant) {
      const label = new Intl.DateTimeFormat('en-US', { timeZone: this.id, timeZoneName: 'longOffset' }).formatToParts(new Date(instant)).find(p => p.type === 'timeZoneName').value;
      if (label === 'GMT' || label === 'UTC') return 0;
      const match = /^GMT([+-])(\d{2}):(\d{2})(?::(\d{2}))?$/.exec(label);
      if (!match) throw Error('Unsupported explicit ICU offset fixture');
      return (match[1] === '-' ? -1 : 1) * (Number(match[2]) * 3600 + Number(match[3]) * 60 + Number(match[4] || 0)) * 1000;
    }
    static getAvailableIDs() { return ['UTC', ...Intl.supportedValuesOf('timeZone')]; }
  }
  Object.assign(platform.get('@ohos.i18n'), { TimeZone, getTimeZone: id => new TimeZone(id) });
  Object.assign(platform.get('@ohos.security.cryptoFramework'), { createMd(algorithm) {
    if (algorithm !== 'SHA256') throw Error('Unexpected catalog digest algorithm');
    const md = crypto.createHash('sha256');
    return { async update(value) { md.update(value.data); }, async digest() { return { data: new Uint8Array(md.digest()) }; } };
  } });
};
