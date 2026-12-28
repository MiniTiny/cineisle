import WorkSchedulerExtensionAbility from '@ohos.WorkSchedulerExtensionAbility';
import workScheduler from '@ohos.resourceschedule.workScheduler';
import { CatalogWork } from '../service/CatalogWork';
import { initializeStrings } from '../utils/Strings';

export default class CatalogSyncAbility extends WorkSchedulerExtensionAbility {
  onWorkStart(work: workScheduler.WorkInfo): void {
    if (work.workId !== CatalogWork.WORK_ID) { return; }
    initializeStrings(this.context.resourceManager);
    CatalogWork.configure(this.context);
    CatalogWork.run(true);
  }
  onWorkStop(work: workScheduler.WorkInfo): void {
    if (work.workId === CatalogWork.WORK_ID) { CatalogWork.stop(); }
  }
}
