import common from '@ohos.app.ability.common';
import uniformTypeDescriptor from '@ohos.data.uniformTypeDescriptor';
import { systemShare } from '@kit.ShareKit';
import { ErrorReport } from '../utils/ReadErrorReport';

export class ReadErrorShare {
  static async show(context: common.UIAbilityContext, report: ErrorReport): Promise<void> {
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
