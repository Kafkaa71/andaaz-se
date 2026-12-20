import manifest from "../data/spritesManifest.json";

export type SpriteCategory = keyof typeof manifest.categories;

export interface ResolvedStepVisuals {
  dadi: { pose?: string; loop?: string };
  flame: string | null;
  ingredients: {
    label: string;
    cue?: string;
    spiceSprite: string | null;
    gestureSprite: string | null;
  }[];
  ware: string[];
}

const ACTION_TO_DADI: Record<string, { pose?: string; loop?: string }> = {
  chop: { pose: "chopping" },
  grate: { pose: "chopping" },
  crush: { pose: "crushing" },
  pound: { pose: "crushing" },
  saute: { loop: "stirring" },
  stir: { loop: "stirring" },
  simmer: { loop: "simmer-cycle" },
  reduce: { loop: "simmer-cycle" },
  boil: { pose: "simmering-idle" },
  roll: { pose: "rolling-roti" },
  flip: { pose: "flipping-roti" },
  ghee: { pose: "thoda-sa-ghee" },
  temper: { pose: "thoda-sa-ghee" },
  tadka: { pose: "thoda-sa-ghee" },
  taste: { pose: "tasting" },
  garnish: { pose: "presenting" },
  serve: { pose: "serving" },
  done: { pose: "clapping" },
};

const GESTURE_ALIASES: Record<string, string> = {
  "thoda sa": "thoda-sa-spoon",
  "thodi si": "thoda-sa-spoon",
  "thoda": "thoda-sa-spoon",
  "little bit": "thoda-sa-spoon",
  "a few": "thoda-sa-spoon",
  "some": "thoda-sa-spoon",
  "to taste": "thoda-sa-spoon",
  "as needed": "thoda-sa-spoon",
  "swaad anusaar": "thoda-sa-spoon",
  "spoonful": "thoda-sa-spoon",
  "tablespoon": "thoda-sa-spoon",
  "teaspoon": "thoda-sa-spoon",
  "tbsp": "thoda-sa-spoon",
  "tsp": "thoda-sa-spoon",
  "ek chutki": "chutki-pinch",
  "a pinch": "chutki-pinch",
  chutki: "chutki-pinch",
  pinch: "chutki-pinch",
  drizzle: "drizzle-pour",
  pour: "drizzle-pour",
  splash: "drizzle-pour",
  dash: "drizzle-pour",
  "ek mutthi": "mutthi-handful",
  mutthi: "mutthi-handful",
  handful: "mutthi-handful",
  "ek katori": "katori-measure",
  katori: "katori-measure",
  bowl: "katori-measure",
  cup: "katori-measure",
};

const PREP_PREFIX_RE = /^(chopped|grated|crushed|minced|sliced|diced|soaked|boiled|roasted)\s*,\s+(.+)$/i;
const MEASURED_CUE_RE = /^((?:\d+\s+)?\d+(?:[./]\d+)?|[½¼¾])\s*(tsps?|teaspoons?|tbsps?|tablespoons?|cups?|katoris?|bowls?|pinch(?:es)?|handfuls?|spoonfuls?|sprigs?|cloves?|pods?|sticks?|slices?|pieces?|inch(?:es)?|grams?|g|kg|ml|l|litres?|liters?)(?:\s+of)?\s+(.+)$/i;
const ANDAAZ_CUE_RE = /^(ek chutki|ek mutthi|ek katori|thoda sa|thodi si|thoda|swaad anusaar|to taste|as needed|a pinch(?:\s+of)?|a handful(?:\s+of)?|a spoonful(?:\s+of)?|a dollop(?:\s+of)?|a drizzle(?:\s+of)?|a splash(?:\s+of)?|a dash(?:\s+of)?|a few|some)\s+(.+)$/i;
const TRAILING_CUE_RE = /^(.+?)[,\s]+(to taste|as needed|swaad anusaar)$/i;

export function splitIngredientCue(
  rawName: string,
  explicitCue?: string
): { name: string; cue?: string } {
  let text = (rawName ?? "").trim();
  const existingCue = explicitCue?.trim();
  if (existingCue) {
    return { name: text, cue: existingCue };
  }
  if (!text) return { name: "" };

  let prep = "";
  const prepMatch = text.match(PREP_PREFIX_RE);
  if (prepMatch) {
    prep = prepMatch[1];
    text = prepMatch[2].trim();
  }
  const attachPrep = (name: string) => (prep ? `${prep} ${name}` : name).trim();

  const measured = text.match(MEASURED_CUE_RE);
  if (measured) {
    return {
      name: attachPrep(measured[3]),
      cue: `${measured[1]} ${measured[2]}`.trim(),
    };
  }
  const andaaz = text.match(ANDAAZ_CUE_RE);
  if (andaaz) {
    return {
      name: attachPrep(andaaz[2]),
      cue: andaaz[1].replace(/\s+of$/i, "").trim(),
    };
  }
  const trailing = text.match(TRAILING_CUE_RE);
  if (trailing) {
    return {
      name: attachPrep(trailing[1]),
      cue: trailing[2].trim(),
    };
  }
  return { name: attachPrep(text) };
}

function findSpiceSprite(raw: string): string | null {
  const exact = findSpriteKey("spices", raw);
  if (exact) return exact;

  // Prefer parenthetical Hinglish names, e.g., "cumin seeds (jeera)".
  const lower = raw.toLowerCase().trim();
  for (const match of lower.matchAll(/\(([^)]+)\)/g)) {
    const inner = findSpriteKey("spices", match[1]);
    if (inner) return inner;
  }

  const cat = manifest.categories.spices as {
    sprites: Record<string, { file: string; aliases?: string[] }>;
  };
  if (!cat?.sprites) return null;

  let bestKey: string | null = null;
  let bestLen = 0;
  for (const [spriteKey, entry] of Object.entries(cat.sprites)) {
    const terms = [spriteKey.replace(/-/g, " "), ...(entry.aliases ?? [])];
    for (const term of terms) {
      const t = term.toLowerCase().trim();
      if (t.length < 3 || t.length <= bestLen) continue;
      const pattern = new RegExp(`\\b${t.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\b`, "i");
      if (pattern.test(lower)) {
        bestKey = spriteKey;
        bestLen = t.length;
      }
    }
  }
  return bestKey;
}

function normalizeKey(value: string): string {
  return value.toLowerCase().trim().replace(/[\s_]+/g, "-");
}

function findSpriteKey(category: SpriteCategory, raw: string): string | null {
  const cat = manifest.categories[category] as {
    sprites: Record<string, { file: string; aliases?: string[] }>;
  };
  if (!cat) return null;
  const key = normalizeKey(raw);
  if (key in cat.sprites) return key;

  const lower = raw.toLowerCase().trim();
  for (const [spriteKey, entry] of Object.entries(cat.sprites)) {
    if (entry.aliases?.some((a) => a.toLowerCase() === lower || normalizeKey(a) === key)) {
      return spriteKey;
    }
  }
  return null;
}

export function resolveSpriteFrames(
  category: SpriteCategory,
  id: string
): { frames: string[]; fps: number } | null {
  const cat = manifest.categories[category] as {
    basePath: string;
    sprites: Record<string, { file: string; aliases?: string[] }>;
    loops?: Record<string, { frames: string[]; fps?: number; loop?: boolean }>;
  };
  if (!cat) return null;

  const key = normalizeKey(id);
  const loop = cat.loops?.[key];
  if (loop?.frames?.length) {
    const frames = loop.frames
      .map((frameKey) => cat.sprites[frameKey]?.file)
      .filter(Boolean)
      .map((file) => `${cat.basePath}${file}`);
    if (frames.length) {
      return { frames, fps: loop.fps ?? manifest.defaults.fps ?? 6 };
    }
  }

  const matchedKey = findSpriteKey(category, id);
  const file = matchedKey ? cat.sprites[matchedKey]?.file : undefined;
  if (!file) return null;
  return { frames: [`${cat.basePath}${file}`], fps: manifest.defaults.fps ?? 6 };
}

export function resolveDishKey(raw?: string | null): string | null {
  if (!raw || raw.toLowerCase().trim() === "generic") return null;
  return findSpriteKey("dishes", raw);
}

export function getDishCategories() {
  const cat = manifest.categories.dishes as {
    sprites?: Record<string, { file: string; label?: string; aliases?: string[] }>;
  };
  return Object.entries(cat?.sprites ?? {}).map(([key, entry]) => ({
    key,
    label:
      entry?.label ||
      key
        .split("-")
        .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
        .join(" "),
  }));
}

export function resolveStepVisuals(step: {
  action?: string;
  heat?: "low" | "medium" | "high" | string;
  ingredients?: { name: string; cue?: string }[];
  kitchenware?: string[];
}): ResolvedStepVisuals {
  const actionKey = step.action?.toLowerCase().trim() ?? "";
  const candidate = ACTION_TO_DADI[actionKey];
  const dadiCat = manifest.categories.dadi as {
    sprites: Record<string, unknown>;
    loops?: Record<string, unknown>;
  };

  let dadi: { pose?: string; loop?: string } = { pose: "simmering-idle" };
  if (candidate?.loop && dadiCat.loops && candidate.loop in dadiCat.loops) {
    dadi = { loop: candidate.loop };
  } else if (candidate?.pose && candidate.pose in dadiCat.sprites) {
    dadi = { pose: candidate.pose };
  }

  const heat = step.heat?.toLowerCase();
  const flame =
    heat === "high"
      ? "flame-high"
      : heat === "low" || heat === "medium"
        ? "flame-low"
        : null;

  const ingredients = (step.ingredients ?? []).map((ing) => {
    const parsed = splitIngredientCue(ing.name, ing.cue);
    const spiceSprite = findSpiceSprite(parsed.name) ?? findSpiceSprite(ing.name);
    const cueKey = parsed.cue?.toLowerCase() ?? "";
    const gesture =
      Object.entries(GESTURE_ALIASES).find(([alias]) =>
        cueKey.includes(alias)
      )?.[1] ?? null;
    const gestureSprite = gesture && gesture in dadiCat.sprites ? gesture : null;

    return {
      label: parsed.name,
      cue: parsed.cue,
      spiceSprite,
      gestureSprite,
    };
  });

  const ware = (step.kitchenware ?? [])
    .map((k) => findSpriteKey("kitchenware", k))
    .filter((k): k is string => Boolean(k));

  return { dadi, flame, ingredients, ware };
}
