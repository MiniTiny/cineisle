// Native Drawing and libass supply premultiplied RGBA. createPixelMap takes
// straight RGBA and applies alpha for its requested PREMUL output. Keep the
// native buffer immutable and undo its multiplication once at this boundary.
export function subtitlePixelMapInput(premultiplied: ArrayBuffer): ArrayBuffer {
  const pixels = new Uint8Array(premultiplied.slice(0));
  for (let offset = 0; offset < pixels.length; offset += 4) {
    const alpha = pixels[offset + 3];
    if (alpha === 255) { continue; }
    for (let channel = 0; channel < 3; ++channel) {
      pixels[offset + channel] = alpha === 0 ? 0 : Math.min(255, Math.round(pixels[offset + channel] * 255 / alpha));
    }
  }
  return pixels.buffer;
}
