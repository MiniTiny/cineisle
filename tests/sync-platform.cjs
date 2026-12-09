// Explicit scheduler/network/file-lock fixtures. No OS persistence or background acceptance claim.
const fs = require('node:fs');
exports.install = platform => {
  // SDK startup time is monotonic milliseconds. Dedicated deadline suites may
  // override this explicitly; service fixtures still import the real worker.
  if (!platform.has('@ohos.systemDateTime')) platform.set('@ohos.systemDateTime', {
    TimeType: { STARTUP: 0, ACTIVE: 1 }, getUptime: () => Math.floor(performance.now()) });
  if (!platform.has('@ohos.resourceschedule.workScheduler')) {
    const jobs = new Map(), calls = [];
    platform.set('@ohos.resourceschedule.workScheduler', { jobs, calls, NetworkType: { NETWORK_TYPE_ANY: 0 },
      startWork(work) { calls.push(['start', work]); jobs.set(work.workId, work); },
      async getWorkStatus(id) { if (!jobs.has(id)) throw Error('missing'); return jobs.get(id); },
      async obtainAllWorks() { calls.push(['all']); return [...jobs.values()]; },
      stopWork(work, cancel) { calls.push(['stop', work.workId, cancel]); jobs.delete(work.workId); } });
  }
  platform.set('@ohos.WorkSchedulerExtensionAbility', class {});
};
exports.files = api => {
  const open = api.openSync, close = api.closeSync, read = api.readTextSync, held = new Map(), waiting = new Map();
  // Missing-file is the SDK numeric identity. Busy locks use the actual API26
  // cross-process13900010 result; declared13900034 has separate matrix coverage.
  api.readTextSync = (...args) => {
    try { return read(...args); }
    catch (e) { if (e.code === 'ENOENT') throw Object.assign(Error('SDK file absent fixture'), { code: 13900002 }); throw e; }
  };
  api.lstatSync = (...args) => {
    try { return fs.lstatSync(...args); }
    catch (e) { if (e.code === 'ENOENT') throw Object.assign(Error('SDK path absent fixture'), { code: 13900002 }); throw e; }
  };
  api.listFileSync = path => fs.readdirSync(path);
  api.OpenMode.READ_WRITE = fs.constants.O_RDWR;
  api.openSync = (name, flags) => {
    const file = name.endsWith('.lock') ? { fd: fs.openSync(name, fs.constants.O_CREAT | fs.constants.O_RDWR) } : open(name, flags);
    file.tryLock = () => { if (held.has(name)) throw Object.assign(Error('file_locked'), { code: 13900010 }); held.set(name, file); };
    file.lock = () => held.has(name) ? new Promise(resolve => { const q = waiting.get(name) || []; q.push(() => { held.set(name, file); resolve(); }); waiting.set(name, q); }) : Promise.resolve(file.tryLock());
    file.unlock = () => { if (held.get(name) === file) { held.delete(name); const next = waiting.get(name)?.shift(); if (next) next(); } };
    return file;
  };
  api.closeSync = file => { file.unlock?.(); close(file); };
};
