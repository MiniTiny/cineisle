import { TrackChoice } from './Playback';

export class PlaybackPreferences {
  version: number = 1;
  audioLanguage: string = '';
  subtitleLanguage: string = '';
  subtitlesOff: boolean = false;
}

// Raw editor length is independent of the normalized tag admission below.
export class PlaybackLanguageInput {
  static readonly maximumRawCodeUnits: number = 63;
}

class PlaybackLanguageRules {
  static readonly maximumTagCodeUnits: number = 63;
  static readonly exactScore: number = 100;
  static readonly compatibleScriptScore: number = 80;
  static readonly regionalFallbackScore: number = 40;
  static readonly baseFallbackScore: number = 50;
}

const aliases: Record<string, string> = {
  eng: 'en', zho: 'zh', chi: 'zh', jpn: 'ja', kor: 'ko', fra: 'fr', fre: 'fr', deu: 'de', ger: 'de',
  spa: 'es', ita: 'it', por: 'pt', rus: 'ru', ara: 'ar', hin: 'hi', tha: 'th', vie: 'vi', ind: 'id',
  nld: 'nl', dut: 'nl', tur: 'tr', pol: 'pl', ces: 'cs', cze: 'cs', ell: 'el', gre: 'el', swe: 'sv',
  dan: 'da', nor: 'no', fin: 'fi', heb: 'he', hun: 'hu', ron: 'ro', rum: 'ro', ukr: 'uk', msa: 'ms', may: 'ms'
};

// Fixed Media3 1.2.1 language identities, observed on Android API34. These expansions
// are for track comparison only; the existing preference admission and saved spelling stay unchanged.
const trackLanguageAliases: Record<string, string> = {
  "aar": "aa", "abk": "ab", "afr": "af", "aka": "ak",
  "alb": "sq", "amh": "am", "ara": "ar", "arb": "ar-arb",
  "arg": "an", "arm": "hy", "asm": "as", "ava": "av",
  "ave": "ae", "aym": "ay", "aze": "az", "bak": "ba",
  "bam": "bm", "baq": "eu", "bel": "be", "ben": "bn",
  "bis": "bi", "bod": "bo", "bos": "hbs-bos", "bre": "br",
  "bs": "hbs-bos", "bul": "bg", "bur": "my", "cat": "ca",
  "ces": "cs", "cha": "ch", "che": "ce", "chi": "zh",
  "chu": "cu", "chv": "cv", "cmn": "zh-cmn", "cor": "kw",
  "cos": "co", "cre": "cr", "cym": "cy", "cze": "cs",
  "dan": "da", "deu": "de", "div": "dv", "dut": "nl",
  "dzo": "dz", "ell": "el", "eng": "en", "epo": "eo",
  "est": "et", "eus": "eu", "ewe": "ee", "fao": "fo",
  "fas": "fa", "fij": "fj", "fin": "fi", "fra": "fr",
  "fre": "fr", "fry": "fy", "ful": "ff", "geo": "ka",
  "ger": "de", "gla": "gd", "gle": "ga", "glg": "gl",
  "glv": "gv", "gre": "el", "grn": "gn", "guj": "gu",
  "hak": "zh-hak", "hat": "ht", "hau": "ha", "heb": "he",
  "her": "hz", "hin": "hi", "hmo": "ho", "hr": "hbs-hrv",
  "hrv": "hbs-hrv", "hsn": "zh-hsn", "hun": "hu", "hye": "hy",
  "ibo": "ig", "ice": "is", "id": "ms-ind", "ido": "io",
  "iii": "ii", "iku": "iu", "ile": "ie", "in": "ms-ind",
  "ina": "ia", "ind": "ms-ind", "ipk": "ik", "isl": "is",
  "ita": "it", "iw": "he", "jav": "jv", "ji": "yi",
  "jpn": "ja", "kal": "kl", "kan": "kn", "kas": "ks",
  "kat": "ka", "kau": "kr", "kaz": "kk", "khm": "km",
  "kik": "ki", "kin": "rw", "kir": "ky", "kom": "kv",
  "kon": "kg", "kor": "ko", "kua": "kj", "kur": "ku",
  "lao": "lo", "lat": "la", "lav": "lv", "lim": "li",
  "lin": "ln", "lit": "lt", "ltz": "lb", "lub": "lu",
  "lug": "lg", "mac": "mk", "mah": "mh", "mal": "ml",
  "mao": "mi", "mar": "mr", "may": "ms", "mkd": "mk",
  "mlg": "mg", "mlt": "mt", "mon": "mn", "mri": "mi",
  "msa": "ms", "mya": "my", "nan": "zh-nan", "nau": "na",
  "nav": "nv", "nb": "no-nob", "nbl": "nr", "nde": "nd",
  "ndo": "ng", "nep": "ne", "nld": "nl", "nn": "no-nno",
  "nno": "no-nno", "nob": "no-nob", "nor": "no", "nya": "ny",
  "oci": "oc", "oji": "oj", "ori": "or", "orm": "om",
  "oss": "os", "pan": "pa", "per": "fa", "pli": "pi",
  "pol": "pl", "por": "pt", "pus": "ps", "que": "qu",
  "roh": "rm", "ron": "ro", "rum": "ro", "run": "rn",
  "rus": "ru", "sag": "sg", "san": "sa", "scc": "hbs-srp",
  "sin": "si", "slk": "sk", "slo": "sk", "slv": "sl",
  "sme": "se", "smo": "sm", "sna": "sn", "snd": "sd",
  "som": "so", "sot": "st", "spa": "es", "sqi": "sq",
  "sr": "hbs-srp", "srd": "sc", "srp": "hbs-srp", "ssw": "ss",
  "sun": "su", "swa": "sw", "swe": "sv", "tah": "ty",
  "tam": "ta", "tat": "tt", "tel": "te", "tgk": "tg",
  "tha": "th", "tib": "bo", "tir": "ti", "ton": "to",
  "tsn": "tn", "tso": "ts", "tuk": "tk", "tur": "tr",
  "tw": "ak-twi", "twi": "ak-twi", "uig": "ug", "ukr": "uk",
  "urd": "ur", "uzb": "uz", "ven": "ve", "vie": "vi",
  "vol": "vo", "wel": "cy", "wln": "wa", "wol": "wo",
  "xho": "xh", "yid": "yi", "yor": "yo", "zha": "za",
  "zho": "zh", "zul": "zu"
};
const trackLegacyAliases: Record<string, string> = {
  "i-lux": "lb",
  "i-hak": "zh-hak",
  "i-navajo": "nv",
  "no-bok": "no-nob",
  "no-nyn": "no-nno",
  "zh-guoyu": "zh-cmn",
  "zh-hakka": "zh-hak",
  "zh-min-nan": "zh-nan",
  "zh-xiang": "zh-hsn"
};

// Accept a language code with optional script/region subtags; names and undetermined tracks never match.
export function normalizeLanguage(value: string): string {
  if (typeof value !== 'string') { return ''; }
  const tag = value.trim().toLowerCase().replace(/_/g, '-');
  if (tag.length > PlaybackLanguageRules.maximumTagCodeUnits || !/^[a-z]{2,3}(?:-[a-z0-9]{2,8})*$/.test(tag)) { return ''; }
  const parts = tag.split('-');
  if (parts[0] === 'und' || parts[0] === 'zxx' || parts[0] === 'mul') { return ''; }
  parts[0] = aliases[parts[0]] ?? parts[0];
  return parts.join('-');
}

export function copyPreferences(value: PlaybackPreferences): PlaybackPreferences {
  return { version: 1, audioLanguage: value.audioLanguage, subtitleLanguage: value.subtitleLanguage, subtitlesOff: value.subtitlesOff };
}

export function validPreferences(value: PlaybackPreferences): boolean {
  return !!value && value.version === 1 && typeof value.audioLanguage === 'string' && typeof value.subtitleLanguage === 'string' &&
    typeof value.subtitlesOff === 'boolean' &&
    (!value.audioLanguage.trim() || !!normalizeLanguage(value.audioLanguage)) && (!value.subtitleLanguage.trim() || !!normalizeLanguage(value.subtitleLanguage));
}

export function canonicalPreferences(value: PlaybackPreferences): PlaybackPreferences {
  if (!validPreferences(value)) { throw new Error('playback_language_invalid'); }
  return { version: 1, audioLanguage: normalizeLanguage(value.audioLanguage), subtitleLanguage: normalizeLanguage(value.subtitleLanguage), subtitlesOff: value.subtitlesOff };
}

function script(tag: string): string {
  const parts = tag.split('-');
  const explicit = parts.slice(1).find((part: string) => /^[a-z]{4}$/.test(part));
  if (explicit) { return explicit; }
  if (parts[0] === 'zh') {
    if (parts.some((part: string) => ['tw', 'hk', 'mo'].includes(part))) { return 'hant'; }
    if (parts.some((part: string) => ['cn', 'sg'].includes(part))) { return 'hans'; }
  }
  return '';
}

function languageScore(wanted: string, available: string): number {
  if (!available || wanted.split('-')[0] !== available.split('-')[0]) { return 0; }
  if (wanted === available) { return PlaybackLanguageRules.exactScore; }
  const wantedScript = script(wanted); const actualScript = script(available);
  if (wantedScript && actualScript && wantedScript !== actualScript) { return 0; }
  if (wantedScript && wantedScript === actualScript) { return PlaybackLanguageRules.compatibleScriptScore; }
  return available.includes('-') ? PlaybackLanguageRules.regionalFallbackScore : PlaybackLanguageRules.baseFallbackScore;
}

function trackLanguageIdentity(tag: string): string {
  const separator = tag.indexOf('-');
  const primary = separator < 0 ? tag : tag.slice(0, separator);
  const identity = (trackLanguageAliases[primary] ?? primary) + tag.slice(primary.length);
  for (const legacy of Object.keys(trackLegacyAliases)) {
    if (identity.startsWith(legacy)) { return trackLegacyAliases[legacy] + identity.slice(legacy.length); }
  }
  return identity;
}

export function preferredTrack(tracks: TrackChoice[], language: string, selected: string): string | undefined {
  const wanted = trackLanguageIdentity(normalizeLanguage(language));
  if (!wanted) { return undefined; }
  let key: string | undefined = undefined; let best = 0;
  for (const track of tracks) {
    const score = languageScore(wanted, trackLanguageIdentity(normalizeLanguage(track.language ?? '')));
    // The low bit retains the selected track only when the language scores tie.
    const ranked = score ? score * 2 + (track.key === selected ? 1 : 0) : 0;
    if (ranked > best) { best = ranked; key = track.key; }
  }
  return key;
}
