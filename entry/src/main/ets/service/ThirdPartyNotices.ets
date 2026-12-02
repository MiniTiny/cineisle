import resourceManager from '@ohos.resourceManager';
import util from '@ohos.util';
import { NoticeLimits, NoticeRecord, validNoticeRecord, decodeNoticeCatalogue, noticePages } from '../utils/ThirdPartyNotices';

export class ThirdPartyNotices {
  static async catalogue(manager: resourceManager.ResourceManager): Promise<NoticeRecord[]> {
    try {
      const bytes = await manager.getRawFileContent('third_party/notices.json');
      if (bytes.byteLength === 0 || bytes.byteLength > NoticeLimits.catalogueBytes) { throw new Error('invalid'); }
      return decodeNoticeCatalogue(new util.TextDecoder('utf-8', { fatal: true }).decodeToString(bytes));
    } catch (_) { throw new Error('third_party_unavailable'); }
  }
  static async read(manager: resourceManager.ResourceManager, file: NoticeRecord): Promise<string[]> {
    try {
      if (!validNoticeRecord(file)) { throw new Error('invalid'); }
      const bytes = await manager.getRawFileContent('third_party/' + file.path);
      if (bytes.byteLength !== file.bytes || bytes.byteLength > NoticeLimits.fileBytes) { throw new Error('invalid'); }
      return noticePages(new util.TextDecoder('utf-8', { fatal: true }).decodeToString(bytes));
    } catch (_) { throw new Error('third_party_unavailable'); }
  }
}
