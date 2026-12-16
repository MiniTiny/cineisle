// WebVTT cue metadata uses canvas fractions/numbered lines, not ASS's nine anchors.
// Kept separate from the parser so shared presentation has no parser dependency.
export class WebVttLayout {
  static readonly unset: number = -2147483648;
  line: number | undefined = undefined;
  lineType: number = 1;
  lineAnchor: number = 0;
  position: number = 0.5;
  positionAnchor: number = 1;
  size: number = 1;
  verticalType: number = WebVttLayout.unset;
  alignment: 'start' | 'center' | 'end' = 'center';

  copy(): WebVttLayout {
    const value = new WebVttLayout();
    value.line = this.line; value.lineType = this.lineType; value.lineAnchor = this.lineAnchor;
    value.position = this.position; value.positionAnchor = this.positionAnchor;
    value.size = this.size; value.verticalType = this.verticalType; value.alignment = this.alignment;
    return value;
  }
}
