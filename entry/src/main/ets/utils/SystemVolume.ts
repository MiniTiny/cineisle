export class SystemVolumeState {
  minimum: number = 0;
  maximum: number = 1;
  level: number = 0;
}

export function validSystemVolumeRange(minimum: number, maximum: number): boolean {
  return Number.isSafeInteger(minimum) && minimum >= 0 && Number.isSafeInteger(maximum) && maximum > minimum;
}

export function validSystemVolumeLevel(state: SystemVolumeState, level: number): boolean {
  return validSystemVolumeRange(state.minimum, state.maximum) && Number.isSafeInteger(level) && level >= state.minimum && level <= state.maximum;
}

export function systemVolumeFraction(state: SystemVolumeState): number {
  return (state.level - state.minimum) / (state.maximum - state.minimum);
}

export function systemVolumeLevel(state: SystemVolumeState, fraction: number): number | undefined {
  if (!validSystemVolumeLevel(state, state.level) || !Number.isFinite(fraction)) { return undefined; }
  // Preserve an exact readback round trip; integer output otherwise follows fixed Android's toInt().
  if (fraction === systemVolumeFraction(state)) { return state.level; }
  return state.minimum + Math.floor(Math.max(0, Math.min(1, fraction)) * (state.maximum - state.minimum));
}
