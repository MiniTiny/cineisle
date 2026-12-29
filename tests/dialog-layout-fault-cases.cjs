const layout = 'entry/src/main/ets/utils/UiLayout.ts';
const dialog = 'entry/src/main/ets/components/CompactDialog.ets';
const recipes = [
  ['dialog-button-index-drift',dialog,'this.data.choose(index)','this.data.choose(index === 0 ? 1 : 0)','action account-remove'],
  ['height-drift',layout,'compactDialogHeightVp: number = 440','compactDialogHeightVp: number = 441','entry account-remove'],
  ['height-compare',layout,'height < UiLayout.compactDialogHeightVp','height <= UiLayout.compactDialogHeightVp','entry account-remove'],
  ['wide-drift',layout,'wideDialogWidthVp: number = 600','wideDialogWidthVp: number = 601','bottom 600 439 2'],
  ['wide-compare',layout,'width >= UiLayout.wideDialogWidthVp','width > UiLayout.wideDialogWidthVp','bottom 600 439 2'],
  ['width-drift',layout,'maximumDialogWidthVp: number = 720','maximumDialogWidthVp: number = 721','bottom 753 439 2'],
  ['insets-drift',layout,'dialogHorizontalInsetsVp: number = 32','dialogHorizontalInsetsVp: number = 31','bottom 31 439 2'],
  ['height-ratio-drift',layout,'dialogHeightRatio: number = 0.9','dialogHeightRatio: number = 0.89','entry account-remove'],
  ['width-cap-removed',layout,'Math.min(UiLayout.maximumDialogWidthVp, width - UiLayout.dialogHorizontalInsetsVp)','width - UiLayout.dialogHorizontalInsetsVp','bottom 753 439 2'],
  ['dispatch-compare',dialog,'!AppLock.enabled && height >= UiLayout.compactDialogHeightVp','!AppLock.enabled && height > UiLayout.compactDialogHeightVp','entry downloads-remove'],
  ['dispatch-native-only',dialog,'!AppLock.enabled && height >= UiLayout.compactDialogHeightVp','!AppLock.enabled && true','entry downloads-remove','native-alert'],
  ['dispatch-custom-only',dialog,'!AppLock.enabled && height >= UiLayout.compactDialogHeightVp','!AppLock.enabled && false','entry downloads-remove'],
  ['dispatch-nan-complement',dialog,'!AppLock.enabled && height >= UiLayout.compactDialogHeightVp','!AppLock.enabled && !UiLayout.compactDialog(height)','entry malformed height dispatch'],
  ['render-width-drift',dialog,'UiLayout.dialogWidth(this.data.width)).height','UiLayout.dialogWidth(this.data.width) - 1).height','bottom 600 439 2'],
  ['render-height-drift',dialog,'.height(UiLayout.dialogHeight(this.data.height))','.height(UiLayout.dialogHeight(this.data.height) - 1)','bottom 600 439 2'],
  ['single-action-guard-removed',dialog,'UiLayout.wideDialog(this.data.width) && this.data.actions.length > 1','UiLayout.wideDialog(this.data.width)','bottom 600 439 1'],
  ['wide-message-branch-removed',dialog,'if (UiLayout.wideDialog(this.data.width))','if (false)','bottom 600 439 2'],
  ['repeated-action-guard-removed',dialog,'closing || released ||','released ||','bottom ordered close release action disposal'],
  ['retired-action-guard-removed',dialog,'closing || released ||','closing ||','bottom disappearance retires action and disposes once'],
  ['index-integer-guard-removed',dialog,'!Number.isInteger(index) ||','', 'bottom ordered close release action disposal'],
  ['index-range-guard-removed',dialog,'index < 0 || index >= actions.length','false','bottom ordered close release action disposal'],
  ['dispose-once-guard-removed',dialog,'if (released) { return; }','if (false) { return; }','bottom disappearance retires action and disposes once'],
  ['action-before-close',dialog,'closing = true;\n      prompt.closeCustomDialog(content)','closing = true; actions[index].action();\n      prompt.closeCustomDialog(content)','bottom ordered close release action disposal'],
  ['release-before-close',dialog,'closing = true;\n      prompt.closeCustomDialog(content)','closing = true; release();\n      prompt.closeCustomDialog(content)','bottom ordered close release action disposal'],
  ['open-error-presentation-drift',dialog,'    if (!hidden) { prompt.showToast({ message: errorText(e) }); }\n  });',"    if (!hidden) { prompt.showToast({ message: 'wrong error' }); }\n  });",'bottom error dialog-open'],
  ['close-error-presentation-drift',dialog,'        if (!hidden) { prompt.showToast({ message: errorText(e) }); }',"        if (!hidden) { prompt.showToast({ message: 'wrong error' }); }",'bottom error dialog-close']
].map(([id,file,old,replacement,name,phase]) => ({id,file,old,replacement,name,phase:phase||'content-create'}));
// Select a unique production call line, then mutate one consumer within that line.
const consumers = [
 ['account-remove','Accounts',null],
 ['server-remove','Accounts',null],
 ['accounts-reset','Accounts',null],
 ['detail-download','Detail','title: stopping ?'],
 ['detail-delete','Detail',null],
 ['detail-batch','Detail',"title: $r('app.string.batch_download')"],
 ['downloads-remove','Downloads',"title: cancel ? $r('app.string.stop_download')"],
 ['favorites-remove','Favorites',"title: $r('app.string.batch_unfavorite')"],
 ['posters-clear','Settings','showBrandDialog(() => this.getUIContext(), { width:'],
 ['index-reason','Index','title: title, message: message'],
 ['index-remove','Index',"title: stopping ? $r('app.string.stop_download')"],
 ['index-logout','Index',"title: $r('app.string.change_account')"]
];
for(const [id,page,line] of consumers)for(const [property,old,replacement] of [
 ['width','UiLayout.dialogWidth(this.viewportWidth)','UiLayout.dialogWidth(this.viewportWidth) - 1'],
 ['height','UiLayout.dialogHeightPercent()',"'89%'"]
]){
 // The three credential actions share one dialog. Its dimensions and the movie dialog's are on separate lines.
 const anchor=line??('      '+property+': UiLayout.compactDialog');
 recipes.push({id:id+'-'+property,file:'entry/src/main/ets/pages/'+page+'.ets',line:anchor,old,replacement,name:'entry '+id,phase:'content-create'});
}
// Each real page and the independent export must detect a confirmed action lost
// when the lifecycle release races the pending close continuation.
for (const [id] of consumers.filter(([id]) => id !== 'index-reason')) recipes.push({
 id: id+'-pending-close-action-lost', file: dialog,
 old: 'if (!hidden) { actions[index].action(); }',
 replacement: 'if (!hidden && !released) { actions[index].action(); }',
 name: 'pending close disappearance '+id, phase: 'dialog-close'
});
for (const [id,old,replacement] of [
 ['bottom-pending-close-action-lost','if (!hidden) { actions[index].action(); }','if (!hidden && !released) { actions[index].action(); }'],
 ['bottom-pending-close-action-duplicated','if (!hidden) { actions[index].action(); }','if (!hidden) { actions[index].action(); if (released) { actions[index].action(); } }'],
 ['bottom-pending-close-dispose-guard-removed','if (released) { return; }','if (false) { return; }']
]) recipes.push({id,file:dialog,old,replacement,name:'bottom pending close disappearance preserves confirmed action',phase:'dialog-close'});
module.exports={recipes};
