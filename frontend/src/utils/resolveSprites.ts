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
  "thoda": "thoda-sa-spoon",
  "little bit": "thoda-sa-spoon",
  "ek chutki": "chutki-pinch",
  chutki: "chutki-pinch",
  pinch: "chutki-pinch",
  drizzle: "drizzle-pour",
  pour: "drizzle-pour",
  "ek mutthi": "mutthi-handful",
  mutthi: "mutthi-handful",
  handful: "mutthi-handful",
  "ek katori": "katori-measure",
  katori: "katori-measure",
  bowl: "katori-measure",
};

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
    const spiceSprite = findSpriteKey("spices", ing.name);
    const cueKey = ing.cue?.toLowerCase() ?? "";
    const gesture =
      Object.entries(GESTURE_ALIASES).find(([alias]) =>
        cueKey.includes(alias)
      )?.[1] ?? null;
    const gestureSprite = gesture && gesture in dadiCat.sprites ? gesture : null;

    return {
      label: ing.name,
      cue: ing.cue,
      spiceSprite,
      gestureSprite,
    };
  });

  const ware = (step.kitchenware ?? [])
    .map((k) => findSpriteKey("kitchenware", k))
    .filter((k): k is string => Boolean(k));

  return { dadi, flame, ingredients, ware };
}
