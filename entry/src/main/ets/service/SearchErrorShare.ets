import common from '@ohos.app.ability.common';
import uniformTypeDescriptor from '@ohos.data.uniformTypeDescriptor';
import { systemShare } from '@kit.ShareKit';
import { SearchErrorReport } from '../utils/SearchErrorReport';

export class SearchErrorShare {
  static async show(context: common.UIAbilityContext, report: SearchErrorReport): Promise<void> {
    if (!canIUse('SystemCapability.Collaboration.SystemShare')) { throw new Error('share_open_failed'); }
    try {
      const data = new systemShare.SharedData({
        utd: uniformTypeDescriptor.UniformDataType.PLAIN_TEXT,
        content: report.content
      });
      const controller = new systemShare.ShareController(data);
      await controller.show(context, {});
    } catch (_) {
      throw new Error('share_open_failed');
    }
  }
}
