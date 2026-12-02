export type AppearanceTheme = 'system' | 'light' | 'dark';
export class AppearanceOptions {
  amoled: boolean = false;
  extraInfo: boolean = false;
  dynamicColors?: boolean = true;
  theme?: AppearanceTheme;
}
export function validAppearance(value: AppearanceOptions): boolean {
  return !!value && typeof value.amoled === 'boolean' && typeof value.extraInfo === 'boolean' &&
    (value.dynamicColors === undefined || typeof value.dynamicColors === 'boolean') &&
    (value.theme === undefined || value.theme === 'system' || value.theme === 'light' || value.theme === 'dark');
}
export function copyAppearance(value: AppearanceOptions): AppearanceOptions {
  const copy: AppearanceOptions = { amoled: value.amoled, extraInfo: value.extraInfo, dynamicColors: value.dynamicColors ?? true };
  // Missing theme keeps the existing dark default and does not rewrite legacy payloads.
  if (value.theme !== undefined) { copy.theme = value.theme; }
  return copy;
}
export function appearanceTheme(value: AppearanceOptions): AppearanceTheme { return value.theme ?? 'dark'; }
export function appearanceIsLight(value: AppearanceOptions, systemIsLight: boolean): boolean {
  const theme = appearanceTheme(value);
  return theme === 'light' || (theme === 'system' && systemIsLight);
}
export function appearanceAmoled(value: AppearanceOptions, systemIsLight: boolean): boolean {
  return value.amoled && !appearanceIsLight(value, systemIsLight);
}
