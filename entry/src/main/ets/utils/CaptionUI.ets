import { UIContext } from '@ohos.arkui.UIContext';

// Both ArkUI textShadow and NativeDrawing take physical pixels. Media3
// SubtitlePainter rounds the 2dp edge width before deriving half offsets.
const edgeWidthVp: number = 2;

function shadow(color: string, radius: number, x: number, y: number): ShadowOptions {
  return { color: color, radius: radius, offsetX: x, offsetY: y };
}

export function captionShadows(edge: string, context: UIContext): ShadowOptions[] {
  if (edge === 'none') { return [shadow('#00000000', 0, 0, 0)]; }
  const width = Math.round(context.vp2px(edgeWidthVp));
  const half = width / 2;
  if (edge === 'dropShadow') { return [shadow('#FF000000', width, width, width)]; }
  if (edge === 'raised' || edge === 'depressed') {
    const raised = edge === 'raised';
    return [shadow(raised ? '#FFFFFFFF' : '#FF000000', width, -half, -half),
      shadow(raised ? '#FF000000' : '#FFFFFFFF', width, half, half)];
  }
  if (edge === 'uniform') {
    // Keep the existing four-shadow approximation within the native layer limit.
    return [-half, half].flatMap((x: number): ShadowOptions[] =>
      [-half, half].map((y: number): ShadowOptions => shadow('#FF000000', 0, x, y)));
  }
  return [shadow('#00000000', 0, 0, 0)];
}
