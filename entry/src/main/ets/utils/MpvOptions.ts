import { MpvBridgeLimits } from './MpvLimits';

// Preferences admission uses UTF-16 code units, independently of native option byte budgets.
const maximumSerializedOptionsCodeUnits: number = 1024;

export type MpvHardware = 'no' | 'ohcodec' | 'ohcodec-copy';
export type MpvVideo = 'gpu-next' | 'gpu';
export type MpvAudio = 'ohaudio' | 'opensles';
export interface MpvOptions { hwdec: MpvHardware; vo: MpvVideo; ao: MpvAudio }
export const MPV_HARDWARE_MODES: MpvHardware[] = ['no', 'ohcodec', 'ohcodec-copy'];
export const MPV_VIDEO_OUTPUTS: MpvVideo[] = ['gpu-next', 'gpu'];
export const MPV_AUDIO_OUTPUTS: MpvAudio[] = ['ohaudio', 'opensles'];
export function defaultMpvOptions(): MpvOptions { return { hwdec: 'ohcodec', vo: 'gpu-next', ao: 'ohaudio' }; }
export function validMpvOptions(value: MpvOptions): boolean {
  if (!value) { return false; }
  const keys = Object.keys(value);
  return keys.length === 3 && keys.includes('hwdec') && keys.includes('vo') && keys.includes('ao') && MPV_HARDWARE_MODES.includes(value.hwdec) && MPV_VIDEO_OUTPUTS.includes(value.vo) && MPV_AUDIO_OUTPUTS.includes(value.ao);
}
export function copyMpvOptions(value: MpvOptions): MpvOptions { return { hwdec: value.hwdec, vo: value.vo, ao: value.ao }; }
export function decodeMpvOptions(raw: string): MpvOptions | undefined {
  if (raw === '') { return defaultMpvOptions(); }
  if (raw.length > maximumSerializedOptionsCodeUnits) { return undefined; }
  try {
    const value = JSON.parse(raw) as MpvOptions;
    // Read the exact previous two-field format without rewriting it on load.
    // Unknown fields and invalid old values remain repairable configuration errors.
    if (value && Object.keys(value).length === 2 && Object.keys(value).includes('hwdec') && Object.keys(value).includes('vo') &&
      MPV_HARDWARE_MODES.includes(value.hwdec) && MPV_VIDEO_OUTPUTS.includes(value.vo)) {
      return { hwdec: value.hwdec, vo: value.vo, ao: 'ohaudio' };
    }
    return validMpvOptions(value) ? copyMpvOptions(value) : undefined;
  }
  catch (_) { return undefined; }
}
export function mpvHardwareCaption(value: MpvHardware): string {
  return value === 'no' ? 'mpv_hardware_software' : value === 'ohcodec-copy' ? 'mpv_hardware_copy' : 'mpv_hardware_ohcodec';
}

export function mpvAudioCaption(value: MpvAudio): string {
  return value === 'opensles' ? 'mpv_audio_opensles' : 'mpv_audio_ohaudio';
}

// Persisted preferences remain readable across systems; admission is checked separately.
export function mpvAudioSupported(value: MpvAudio, api: number): boolean {
  return value === 'ohaudio' || (value === 'opensles' && Number.isInteger(api) && api >= MpvBridgeLimits.minOpenSlesFocusApi);
}
