import { describe, expect, it } from 'vitest';
import { pickVoice, speechLang, voiceQuality, type VoiceInfo } from './voices';

const voice = (name: string, lang: string, extra: Partial<VoiceInfo> = {}): VoiceInfo => ({
  name,
  lang,
  localService: true,
  isDefault: false,
  ...extra,
});

describe('pickVoice', () => {
  it('never chooses a network voice, even the default one', () => {
    const network = voice('Google español', 'es-ES', { localService: false, isDefault: true });
    const local = voice('Mónica', 'es-ES');
    expect(pickVoice([network, local], 'es', [])).toBe(local);
    expect(pickVoice([network], 'es', ['es-ES'])).toBeUndefined();
  });

  it('normalizes "es_MX" (Android style) and matches the preferred region', () => {
    const spain = voice('Mónica', 'es-ES', { isDefault: true });
    const mexico = voice('Paulina', 'es_MX');
    expect(pickVoice([spain, mexico], 'es', ['es-MX', 'en-US'])).toBe(mexico);
    expect(pickVoice([spain, mexico], 'es', ['ES-mx'])).toBe(mexico); // tags compare case-insensitively
  });

  it('uses the first preferred tag of the requested language only', () => {
    // "Alma" would win on name, so only the region rule can pick Argentina.
    const argentina = voice('Diego', 'es-AR');
    const mexico = voice('Alma', 'es-MX');
    expect(pickVoice([mexico, argentina], 'es', ['en-GB', 'es-AR', 'es-MX'])).toBe(argentina);
  });

  it('prefers the default voice when no region matches', () => {
    const us = voice('Alex', 'en-US');
    const uk = voice('Daniel', 'en-GB', { isDefault: true });
    expect(pickVoice([us, uk], 'en', ['es-MX'])).toBe(uk);
  });

  it('breaks the remaining ties by name, then by lang', () => {
    const zoe = voice('Zoe', 'en-US');
    const alexUs = voice('Alex', 'en-US');
    const alexAu = voice('Alex', 'en-AU');
    expect(pickVoice([zoe, alexUs, alexAu], 'en', [])).toBe(alexAu);
  });

  it('gives the same voice in any input order when only the tag spelling differs', () => {
    const underscore = voice('Paulina', 'es_MX');
    const dash = voice('Paulina', 'es-mx');
    expect(pickVoice([underscore, dash], 'es', [])).toBe(pickVoice([dash, underscore], 'es', []));
  });

  it('matches the primary language subtag exactly', () => {
    const french = voice('Thomas', 'fr-FR');
    const english = voice('Alex', 'en');
    expect(pickVoice([french, english], 'es', ['es-MX'])).toBeUndefined();
    expect(pickVoice([french, english], 'en', [])).toBe(english);
  });

  it('returns undefined for an empty voice list', () => {
    expect(pickVoice([], 'en', ['en-US'])).toBeUndefined();
  });
});

describe('speechLang (spec b design §2.2, Req 4.6)', () => {
  it('uses the first preferred tag of the language', () => {
    expect(speechLang('es', ['es-AR'])).toBe('es-AR');
    expect(speechLang('es', ['en-US', 'es-AR', 'es-MX'])).toBe('es-AR');
    expect(speechLang('en', ['es-AR', 'en-GB'])).toBe('en-GB');
  });

  it('falls back to es-MX and en-US when nothing preferred matches', () => {
    expect(speechLang('es', [])).toBe('es-MX');
    expect(speechLang('en', [])).toBe('en-US');
    expect(speechLang('es', ['en-GB', 'fr-FR'])).toBe('es-MX');
  });

  it('returns well-formed BCP 47 tags: dashes, lowercase language, uppercase region', () => {
    expect(speechLang('en', ['en_GB'])).toBe('en-GB');
    expect(speechLang('es', ['ES-mx'])).toBe('es-MX');
    expect(speechLang('es', ['es-419'])).toBe('es-419');
    expect(speechLang('es', ['es'])).toBe('es');
  });

  it('matches the primary subtag exactly ("eso" is not Spanish)', () => {
    expect(speechLang('es', ['eso-XX', 'es-CO'])).toBe('es-CO');
  });
});

describe('pickVoice: the most natural local voice (voice mini-batch)', () => {
  it('EN: an Enhanced or Premium macOS voice beats the compact one and the default', () => {
    const compact = voice('Samantha', 'en-US', { isDefault: true });
    const enhanced = voice('Samantha (Enhanced)', 'en-US');
    const premium = voice('Ava (Premium)', 'en-US');
    expect(pickVoice([compact, enhanced], 'en', ['en-US'])).toBe(enhanced);
    expect(pickVoice([compact, premium, enhanced], 'en', [])).toBe(premium); // same tier: name order
  });
  it('ES: quality comes before the region; the region still decides within a tier', () => {
    const monica = voice('Mónica', 'es-ES');
    const paulina = voice('Paulina (Premium)', 'es-MX');
    const marisol = voice('Marisol (Enhanced)', 'es-ES');
    expect(pickVoice([monica, paulina], 'es', ['es-ES'])).toBe(paulina);
    expect(pickVoice([monica, paulina, marisol], 'es', ['es-ES'])).toBe(marisol);
  });
  it('flags in the name count: Natural, Neural, Google (local, as on Android)', () => {
    const plain = voice('Microsoft Sabina', 'es-MX');
    for (const name of ['Microsoft Dalia (Natural)', 'Neural es voice', 'Google español de Estados Unidos']) {
      expect(pickVoice([plain, voice(name, 'es-US')], 'es', ['es-MX'])?.name).toBe(name);
    }
  });
  it('a natural network voice is still never chosen (its text would leave the device)', () => {
    const online = voice('Microsoft Aria Online (Natural)', 'en-US', { localService: false, isDefault: true });
    const alex = voice('Alex', 'en-US');
    expect(pickVoice([online, alex], 'en', ['en-US'])).toBe(alex);
  });
  it('known robotic voices go last, even when one is the default or has the preferred region', () => {
    const fred = voice('Fred', 'en-US', { isDefault: true });
    const espeak = voice('eSpeak English', 'en-GB');
    const daniel = voice('Daniel', 'en-AU');
    expect(pickVoice([fred, espeak, daniel], 'en', ['en-GB'])).toBe(daniel);
    expect(pickVoice([voice('Eddy (Spanish (Mexico))', 'es-MX'), voice('Mónica', 'es-ES')], 'es', ['es-MX'])?.name).toBe('Mónica');
  });
  it('only robotic voices: one of them is still chosen, so the ghost can speak', () => {
    const only = [voice('Zarvox', 'en-US'), voice('Fred', 'en-US', { isDefault: true }), voice('Bad News', 'en-US')];
    expect(pickVoice(only, 'en', ['en-US'])?.name).toBe('Fred'); // the default, within the robotic tier
  });
  it('missing voices: none at all, or none in the language', () => {
    expect(pickVoice([], 'es', ['es-MX'])).toBeUndefined();
    expect(pickVoice([voice('Samantha (Enhanced)', 'en-US'), voice('Thomas', 'fr-FR')], 'es', ['es-MX'])).toBeUndefined();
  });
  it('voiceQuality: 0 natural, 1 ordinary, 2 robotic; whole words only, any case', () => {
    expect(['Ava (Premium)', 'Samantha (enhanced)', 'X Natural', 'NEURAL Y', 'Google UK English Female'].map(voiceQuality)).toEqual([0, 0, 0, 0, 0]);
    expect(['Alex', 'Mónica', 'Fredrik', 'Albertina', 'Googled', 'Alfred'].map(voiceQuality)).toEqual([1, 1, 1, 1, 1, 1]);
    expect(voiceQuality('Whisper (Enhanced)')).toBe(2); // a novelty voice stays robotic whatever its tag
    expect(['Fred', 'Albert', 'Zarvox', 'Bad News', 'eSpeak-NG', 'Grandpa (English (US))', 'Rocko'].map(voiceQuality)).toEqual([2, 2, 2, 2, 2, 2, 2]);
  });
});
