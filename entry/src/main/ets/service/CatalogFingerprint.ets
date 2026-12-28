import crypto from '@ohos.security.cryptoFramework';
import util from '@ohos.util';

export class CatalogFingerprint {
  static async digest(input: string, admitted: () => Promise<void>): Promise<string> {
    if (typeof input !== 'string' || !input.startsWith('jellyfin-sdk1.4.6-typed-v1\n')) { throw new Error('api_response_invalid'); }
    await admitted();
    const md = crypto.createMd('SHA256');
    await md.update({ data: new util.TextEncoder().encodeInto(input) }); await admitted();
    const bytes = await md.digest(); await admitted();
    return Array.from(bytes.data).map((value: number) => value.toString(16).padStart(2, '0')).join('');
  }
}
