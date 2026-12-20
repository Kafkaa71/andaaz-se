export type DadiVoiceProfile = "dadi-elder-female";

export interface DadiTtsConfig {
  voiceProfile: DadiVoiceProfile;
  pollyVoiceId: string;
  pollyEngine: "neural" | "standard";
  lang: string;
  pitch: number;
  rate: number;
}

export const DADI_TTS_CONFIG: DadiTtsConfig = {
  voiceProfile: "dadi-elder-female",
  pollyVoiceId: "Kajal",
  pollyEngine: "neural",
  lang: "en-IN",
  pitch: 1.15,
  rate: 0.94,
};

const PREFERRED_FEMALE_NAMES = [
  "neerja",
  "kajal",
  "veena",
  "lekha",
  "aditi",
  "riya",
  "heera",
  "kavya",
  "swara",
  "google हिन्दी",
  "microsoft neerja",
  "microsoft heera",
  "samantha",
  "karen",
  "moira",
  "tessa",
  "aria",
  "jenny",
  "sonia",
  "libby",
  "zira",
  "hazel",
  "google uk english female",
  "google us english",
];

const EXCLUDED_MALE_NAMES = [
  "rishi",
  "prabhat",
  "daniel",
  "arthur",
  "george",
  "david",
  "mark",
  "james",
  "thomas",
  "oliver",
  "guy",
  "ryan",
  "aaron",
  "fred",
  "alex",
  "bruce",
  "ralph",
  "albert",
  "madhur",
  "male",
];

function scoreVoice(voice: SpeechSynthesisVoice, preferredLang: string): number {
  const name = voice.name.toLowerCase();
  const lang = voice.lang.toLowerCase();
  const isHindi = preferredLang.toLowerCase().startsWith("hi");

  // Strongly penalize male voice names / labels so we never pick an older man's voice.
  const hasMaleMarker = EXCLUDED_MALE_NAMES.some((m) =>
    m === "male" ? /\bmale\b/.test(name) : name.includes(m)
  );
  if (hasMaleMarker && !name.includes("female")) {
    return -1000;
  }

  let score = 0;

  if (name.includes("female") || name.includes("woman")) score += 60;
  if (PREFERRED_FEMALE_NAMES.some((f) => name.includes(f))) score += 80;

  // Strongly prefer Indian English / Hindi voices matching Dadi's persona.
  if (isHindi && lang.startsWith("hi")) score += 70;
  else if (!isHindi && lang === "en-in") score += 70;
  else if (lang.endsWith("-in")) score += 50;
  else if (lang.startsWith("en-gb") || lang.startsWith("en-us")) score += 15;

  // Specific Indian female priority bump.
  if (
    /neerja|veena|lekha|aditi|riya|heera|kajal|swara|kavya|google हिन्दी/.test(
      name
    )
  ) {
    score += 40;
  }

  return score;
}

export function pickDadiVoice(
  voices?: SpeechSynthesisVoice[],
  preferredLang = DADI_TTS_CONFIG.lang
): SpeechSynthesisVoice | null {
  const available =
    voices ??
    (typeof window !== "undefined" && "speechSynthesis" in window
      ? window.speechSynthesis.getVoices()
      : []);
  if (!available.length) return null;

  let best: SpeechSynthesisVoice | null = null;
  let bestScore = -Infinity;

  for (const voice of available) {
    const score = scoreVoice(voice, preferredLang);
    if (score > bestScore) {
      bestScore = score;
      best = voice;
    }
  }

  // Only return a voice if it wasn't explicitly penalized as male.
  return bestScore > -500 ? best : null;
}

export function stopDadiVoice(): void {
  if (typeof window !== "undefined" && "speechSynthesis" in window) {
    window.speechSynthesis.cancel();
  }
}

export interface SpeakAsDadiOptions {
  lang?: string;
  voiceProfile?: DadiVoiceProfile;
  onEnd?: () => void;
  onError?: () => void;
}

export function speakAsDadi(text: string, options: SpeakAsDadiOptions = {}): () => void {
  if (typeof window === "undefined" || !("speechSynthesis" in window) || !text.trim()) {
    return () => {};
  }

  const synth = window.speechSynthesis;
  const lang = /[\u0900-\u097f]/.test(text) ? "hi-IN" : options.lang ?? DADI_TTS_CONFIG.lang;
  let cancelled = false;
  let started = false;

  stopDadiVoice();

  const startUtterance = () => {
    if (cancelled || started) return;
    started = true;

    const utterance = new SpeechSynthesisUtterance(text);
    const chosenVoice = pickDadiVoice(synth.getVoices(), lang);
    if (chosenVoice) {
      utterance.voice = chosenVoice;
      utterance.lang = chosenVoice.lang || lang;
    } else {
      utterance.lang = lang;
    }

    // Warm, grandmotherly cadence without sounding cartoonish.
    utterance.pitch = DADI_TTS_CONFIG.pitch;
    utterance.rate = DADI_TTS_CONFIG.rate;
    utterance.onend = () => {
      if (!cancelled) options.onEnd?.();
    };
    utterance.onerror = () => {
      if (!cancelled) options.onError?.();
    };

    synth.speak(utterance);
  };

  const handleVoicesChanged = () => {
    synth.removeEventListener("voiceschanged", handleVoicesChanged);
    startUtterance();
  };

  if (synth.getVoices().length > 0) {
    startUtterance();
  } else {
    synth.addEventListener("voiceschanged", handleVoicesChanged);
    // Fallback if browser never fires voiceschanged.
    const fallbackTimer = window.setTimeout(() => {
      synth.removeEventListener("voiceschanged", handleVoicesChanged);
      startUtterance();
    }, 250);
    return () => {
      cancelled = true;
      window.clearTimeout(fallbackTimer);
      synth.removeEventListener("voiceschanged", handleVoicesChanged);
      stopDadiVoice();
    };
  }

  return () => {
    cancelled = true;
    synth.removeEventListener("voiceschanged", handleVoicesChanged);
    stopDadiVoice();
  };
}
