import { describe, expect, it } from "vitest";
import { DADI_TTS_CONFIG, pickDadiVoice } from "./dadiVoice";

function voice(name: string, lang: string): SpeechSynthesisVoice {
  return {
    name,
    lang,
    default: false,
    localService: true,
    voiceURI: name,
  };
}

describe("dadiVoice", () => {
  it("uses the warm elder female Polly/TTS profile defaults", () => {
    expect(DADI_TTS_CONFIG.voiceProfile).toBe("dadi-elder-female");
    expect(DADI_TTS_CONFIG.pollyVoiceId).toBe("Kajal");
    expect(DADI_TTS_CONFIG.pitch).toBeGreaterThanOrEqual(1.12);
    expect(DADI_TTS_CONFIG.pitch).toBeLessThanOrEqual(1.18);
    expect(DADI_TTS_CONFIG.rate).toBeGreaterThanOrEqual(0.92);
    expect(DADI_TTS_CONFIG.rate).toBeLessThanOrEqual(0.96);
  });

  it("prefers Indian female voices over male voices", () => {
    const selected = pickDadiVoice([
      voice("Rishi", "en-IN"),
      voice("Daniel", "en-GB"),
      voice("Microsoft Prabhat Online", "en-IN"),
      voice("Microsoft Neerja Online (Natural) - English (India)", "en-IN"),
    ]);
    expect(selected?.name).toContain("Neerja");
  });

  it("excludes male voices completely when no female voice exists", () => {
    const selected = pickDadiVoice([
      voice("Rishi", "en-IN"),
      voice("George", "en-GB"),
      voice("Arthur", "en-US"),
      voice("Daniel", "en-GB"),
    ]);
    expect(selected).toBeNull();
  });

  it("picks Hindi female voice for Devanagari text", () => {
    const selected = pickDadiVoice(
      [
        voice("Rishi", "en-IN"),
        voice("Google हिन्दी", "hi-IN"),
        voice("Daniel", "en-GB"),
      ],
      "hi-IN"
    );
    expect(selected?.name).toBe("Google हिन्दी");
  });
});
