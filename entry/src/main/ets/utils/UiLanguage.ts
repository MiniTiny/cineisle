export type UiLanguage = 'system' | 'zh-CN' | 'zh-TW' | 'en-US' | 'fr-FR' | 'es-ES' | 'de-DE' | 'it-IT' | 'pt-PT' | 'pt-BR' | 'ko-KR' | 'ru-RU' | 'pl-PL' | 'he-IL' | 'nl-NL' | 'sv-SE' | 'es-419' | 'es-MX' | 'cs-CZ' | 'uk-UA' | 'bg-BG' | 'hu-HU' | 'sk-SK' | 'vi-VN' | 'sl-SI' | 'ro-RO' | 'yue';
export const UI_LANGUAGES: UiLanguage[] = ['system', 'zh-CN', 'zh-TW', 'en-US', 'fr-FR', 'es-ES', 'de-DE', 'it-IT', 'pt-PT', 'pt-BR', 'ko-KR', 'ru-RU', 'pl-PL', 'he-IL', 'nl-NL', 'sv-SE', 'es-419', 'es-MX', 'cs-CZ', 'uk-UA', 'bg-BG', 'hu-HU', 'sk-SK', 'vi-VN', 'sl-SI', 'ro-RO', 'yue'];
// Independently observed Android resource fallback with separate es/419/MX packs.
// Normalize before Harmony matching, which otherwise picks MX for e.g. AR/CL/US.
const LATIN_AMERICAN_SPANISH_REGIONS: string[] = ['ar', 'bo', 'br', 'bz', 'cl', 'co', 'cr', 'cu', 'do', 'ec', 'gt', 'hn', 'ni', 'pa', 'pe', 'pr', 'py', 'sv', 'us', 'uy', 've', '419'];
// Fixed Android API34 resource lookup without an explicit Chinese script.
const TRADITIONAL_CHINESE_REGIONS: string[] = ['au', 'bn', 'gb', 'gf', 'hk', 'id', 'mo', 'pa', 'pf', 'ph', 'sr', 'th', 'tw', 'us', 'vn'];
export function validUiLanguage(value: string): boolean { return UI_LANGUAGES.includes(value as UiLanguage); }
export function uiLanguageCaption(choice: UiLanguage, systemLabel: string): string {
  if (choice === 'system') { return systemLabel; }
  if (choice === 'zh-CN') { return '简体中文'; }
  if (choice === 'pt-PT') { return 'Português (Portugal)'; }
  if (choice === 'pt-BR') { return 'Português (Brasil)'; }
  if (choice === 'ko-KR') { return '한국어'; }
  if (choice === 'ru-RU') { return 'Русский'; }
  if (choice === 'pl-PL') { return 'Polski'; }
  if (choice === 'he-IL') { return 'עברית'; }
  if (choice === 'nl-NL') { return 'Nederlands'; }
  if (choice === 'sv-SE') { return 'Svenska'; }
  if (choice === 'cs-CZ') { return 'Čeština'; }
  if (choice === 'uk-UA') { return 'Українська'; }
  if (choice === 'bg-BG') { return 'Български'; }
  if (choice === 'hu-HU') { return 'Magyar'; }
  if (choice === 'sk-SK') { return 'Slovenčina'; }
  if (choice === 'vi-VN') { return 'Tiếng Việt'; }
  if (choice === 'sl-SI') { return 'Slovenščina'; }
  if (choice === 'yue') { return '粵語'; }
  if (choice === 'ro-RO') { return 'Română'; }
  if (choice === 'it-IT') { return 'Italiano'; }
  if (choice === 'de-DE') { return 'Deutsch'; }
  if (choice === 'es-ES') { return 'Español (España)'; }
  if (choice === 'es-419') { return 'Español (Latinoamérica)'; }
  if (choice === 'es-MX') { return 'Español (México)'; }
  if (choice === 'fr-FR') { return 'Français'; }
  return choice === 'zh-TW' ? '繁體中文' : 'English';
}
// In the Android phone resource probe, Tibetan and Uyghur have no matching
// app or library locale. Other locales such as ja and ar can select the
// default English string even when a translated language follows them.
function skippedUiLanguage(tag: string): string {
  const match = /^(bo|ug)(?:[-_][a-z0-9]{1,8})*$/i.exec(tag.trim());
  return match ? match[1].toLowerCase() : '';
}

function orderedUiLocale(system: string, readPreferred: () => string[]): string {
  const primary = skippedUiLanguage(system);
  if (!primary) { return system; }
  const languages = readPreferred();
  // Configuration can change between the two native reads.
  if (!Array.isArray(languages) || typeof languages[0] !== 'string' ||
    skippedUiLanguage(languages[0]) !== primary) {
    return system;
  }
  for (let i = 1; i < languages.length; i++) {
    const tag = languages[i];
    if (typeof tag !== 'string' || tag.trim() === '') { return system; }
    if (!skippedUiLanguage(tag)) { return tag; }
  }
  return system;
}

export function effectiveUiLanguage(choice: UiLanguage, system: string, readPreferred?: () => string[]): string {
  if (choice !== 'system') { return choice; }
  const locale = readPreferred ? orderedUiLocale(system, readPreferred) : system;
  const parts = locale.trim().replace(/_/g, '-').toLowerCase().split('-');
  const cantoneseStart = parts[0] === 'zh' && parts[1] === 'yue' ? 1 : 0;
  if (parts[cantoneseStart] === 'yue') {
    if (parts.some(part => !/^[a-z0-9]{1,8}$/.test(part))) { return 'en-US'; }
    // Android resolves bare yue-CN as Simplified, while explicit Hant takes precedence.
    const script = /^[a-z]{4}$/.test(parts[cantoneseStart + 1] ?? '') ? parts[cantoneseStart + 1] : '';
    if (script !== '' && script !== 'hant') { return 'en-US'; }
    const region = parts[cantoneseStart + (script === '' ? 1 : 2)] ?? '';
    if (script === '' && region === 'cn') { return 'en-US'; }
    return region === '' || /^[a-z]{2}$|^\d{3}$/.test(region) || region.length === 1 || localeVariant(region) ? 'yue' : 'en-US';
  }
  if (parts[0] === 'uk' || parts[0] === 'bg') {
    if (parts.some(part => !/^[a-z0-9]{1,8}$/.test(part))) { return 'en-US'; }
    // These packs serve Cyrillic Ukrainian and Bulgarian locales.
    let regionIndex = 1;
    if (/^[a-z]{4}$/.test(parts[1] ?? '')) {
      if (parts[1] !== 'cyrl') { return 'en-US'; }
      regionIndex = 2;
    }
    const region = parts[regionIndex] ?? '';
    if (region === '' || /^[a-z]{2}$|^\d{3}$/.test(region) || region.length === 1 || localeVariant(region)) { return parts[0] === 'bg' ? 'bg-BG' : 'uk-UA'; }
    return 'en-US';
  }
  if (parts[0] === 'cs' || parts[0] === 'hu' || parts[0] === 'sk' || parts[0] === 'vi' || parts[0] === 'sl' || parts[0] === 'ro') {
    if (parts.some(part => !/^[a-z0-9]{1,8}$/.test(part))) { return 'en-US'; }
    // Fixed Android uses one Latin resource pack for each of these languages.
    let regionIndex = 1;
    if (/^[a-z]{4}$/.test(parts[1] ?? '')) {
      if (parts[1] !== 'latn') { return 'en-US'; }
      regionIndex = 2;
    }
    const region = parts[regionIndex] ?? '';
    if (region === '' || /^[a-z]{2}$|^\d{3}$/.test(region) || region.length === 1 || localeVariant(region)) {
      if (parts[0] === 'sk') { return 'sk-SK'; }
      if (parts[0] === 'vi') { return 'vi-VN'; }
      if (parts[0] === 'sl') { return 'sl-SI'; }
      if (parts[0] === 'ro') { return 'ro-RO'; }
      return parts[0] === 'hu' ? 'hu-HU' : 'cs-CZ';
    }
    return 'en-US';
  }
  if (parts[0] === 'sv') {
    if (parts.some(part => !/^[a-z0-9]{1,8}$/.test(part))) { return 'en-US'; }
    // One Latin Swedish pack serves Swedish locales; incompatible scripts keep the fallback.
    let regionIndex = 1;
    if (/^[a-z]{4}$/.test(parts[1] ?? '')) {
      if (parts[1] !== 'latn') { return 'en-US'; }
      regionIndex = 2;
    }
    const region = parts[regionIndex] ?? '';
    if (region === '' || /^[a-z]{2}$|^\d{3}$/.test(region) || region.length === 1 || localeVariant(region)) { return 'sv-SE'; }
    return 'en-US';
  }
  if (parts[0] === 'nl') {
    if (parts.some(part => !/^[a-z0-9]{1,8}$/.test(part))) { return 'en-US'; }
    // One Latin Dutch pack serves Dutch locales; incompatible scripts keep the fallback.
    let regionIndex = 1;
    if (/^[a-z]{4}$/.test(parts[1] ?? '')) {
      if (parts[1] !== 'latn') { return 'en-US'; }
      regionIndex = 2;
    }
    const region = parts[regionIndex] ?? '';
    if (region === '' || /^[a-z]{2}$|^\d{3}$/.test(region) || region.length === 1 || localeVariant(region)) { return 'nl-NL'; }
    return 'en-US';
  }
  if (parts[0] === 'he' || parts[0] === 'iw') {
    if (parts.some(part => !/^[a-z0-9]{1,8}$/.test(part))) { return 'en-US'; }
    // Android declares the legacy iw identity; both system aliases use the Hebrew pack.
    let regionIndex = 1;
    if (/^[a-z]{4}$/.test(parts[1] ?? '')) {
      if (parts[1] !== 'hebr') { return 'en-US'; }
      regionIndex = 2;
    }
    const region = parts[regionIndex] ?? '';
    if (region === '' || /^[a-z]{2}$|^\d{3}$/.test(region) || region.length === 1 || localeVariant(region)) { return 'he-IL'; }
    return 'en-US';
  }
  if (parts[0] === 'pl') {
    if (parts.some(part => !/^[a-z0-9]{1,8}$/.test(part))) { return 'en-US'; }
    // One Latin Polish pack serves Polish locales; incompatible scripts keep the fallback.
    let regionIndex = 1;
    if (/^[a-z]{4}$/.test(parts[1] ?? '')) {
      if (parts[1] !== 'latn') { return 'en-US'; }
      regionIndex = 2;
    }
    const region = parts[regionIndex] ?? '';
    if (region === '' || /^[a-z]{2}$|^\d{3}$/.test(region) || region.length === 1 || localeVariant(region)) { return 'pl-PL'; }
    return 'en-US';
  }
  if (parts[0] === 'ru') {
    if (parts.some(part => !/^[a-z0-9]{1,8}$/.test(part))) { return 'en-US'; }
    // One Cyrillic Russian pack serves Russian locales; incompatible scripts keep the fallback.
    let regionIndex = 1;
    if (/^[a-z]{4}$/.test(parts[1] ?? '')) {
      if (parts[1] !== 'cyrl') { return 'en-US'; }
      regionIndex = 2;
    }
    const region = parts[regionIndex] ?? '';
    if (region === '' || /^[a-z]{2}$|^\d{3}$/.test(region) || region.length === 1 || localeVariant(region)) { return 'ru-RU'; }
    return 'en-US';
  }
  if (parts[0] === 'ko') {
    if (parts.some(part => !/^[a-z0-9]{1,8}$/.test(part))) { return 'en-US'; }
    // The Korean pack serves Korean regions; incompatible explicit scripts keep the fallback.
    let regionIndex = 1;
    if (/^[a-z]{4}$/.test(parts[1] ?? '')) {
      if (parts[1] !== 'kore' && parts[1] !== 'hang') { return 'en-US'; }
      regionIndex = 2;
    }
    const region = parts[regionIndex] ?? '';
    if (region === '' || /^[a-z]{2}$|^\d{3}$/.test(region) || region.length === 1 || localeVariant(region)) { return 'ko-KR'; }
    return 'en-US';
  }
  if (parts[0] === 'pt') {
    if (parts.some(part => !/^[a-z0-9]{1,8}$/.test(part))) { return 'en-US'; }
    // Only the region subtag selects Brazil; extension/private-use BR is not a region.
    // The independent Portugal pack also serves generic Latin Portuguese.
    let regionIndex = 1;
    if (/^[a-z]{4}$/.test(parts[1] ?? '')) {
      if (parts[1] !== 'latn') { return 'en-US'; }
      regionIndex = 2;
    }
    const region = parts[regionIndex] ?? '';
    if (region === 'br') { return 'pt-BR'; }
    if (region === '' || /^[a-z]{2}$|^\d{3}$/.test(region) || region.length === 1 || localeVariant(region)) { return 'pt-PT'; }
    return 'en-US';
  }
  if (parts[0] === 'fr' || parts[0] === 'de' || parts[0] === 'it') {
    // Fixed Android's Latin packs do not match an incompatible explicit script.
    // A four-digit variant is not a four-letter script.
    if (/^[a-z]{4}$/.test(parts[1] ?? '') && parts[1] !== 'latn') { return 'en-US'; }
    if (parts[0] === 'fr') { return 'fr-FR'; }
    return parts[0] === 'de' ? 'de-DE' : 'it-IT';
  }
  if (parts[0] === 'es') {
    if (parts.some(part => !/^[a-z0-9]{1,8}$/.test(part))) { return 'en-US'; }
    let regionIndex = 1;
    if (/^[a-z]{4}$/.test(parts[1] ?? '')) {
      if (parts[1] !== 'latn') { return 'en-US'; }
      regionIndex = 2;
    }
    const region = parts[regionIndex] ?? '';
    if (region === 'mx') { return 'es-MX'; }
    if (LATIN_AMERICAN_SPANISH_REGIONS.includes(region)) { return 'es-419'; }
    if (region === '' || /^[a-z]{2}$|^\d{3}$/.test(region) || region.length === 1 || localeVariant(region)) { return 'es-ES'; }
    return 'en-US';
  }
  if (parts[0] !== 'zh') { return 'en-US'; }
  if (parts.some(part => !/^[a-z0-9]{1,8}$/.test(part))) { return 'en-US'; }
  const subtag = parts[1] ?? '';
  // A script is four letters; a four-digit variant such as 1996 is not a script.
  if (/^[a-z]{4}$/.test(subtag)) {
    if (subtag === 'hant') { return 'zh-TW'; }
    return subtag === 'hans' ? 'zh-CN' : 'en-US';
  }
  if (/^[a-z]{2}$|^\d{3}$/.test(subtag)) {
    return TRADITIONAL_CHINESE_REGIONS.includes(subtag) ? 'zh-TW' : 'zh-CN';
  }
  // Variants and extension/private-use payloads do not supply the primary region or script.
  if (subtag === '' || subtag.length === 1 || /^[a-z0-9]{5,8}$|^\d[a-z0-9]{3}$/.test(subtag)) { return 'zh-CN'; }
  return 'en-US';
}

// Variants are four alphanumerics starting with a digit, or five to eight alphanumerics.
// They do not select a different region or an explicit writing system.
function localeVariant(value: string): boolean {
  return /^\d[a-z0-9]{3}$|^[a-z0-9]{5,8}$/.test(value);
}
