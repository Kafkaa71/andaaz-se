import fs from "node:fs";
import path from "node:path";

const candidateDirs = [
  path.resolve("frontend/public/sprites"),
  path.resolve("public/sprites"),
];
const SPRITES_DIR = candidateDirs.find((d) => fs.existsSync(d));
if (!SPRITES_DIR) {
  throw new Error("Could not find public/sprites directory.");
}

const OVERRIDES_PATH = path.join(SPRITES_DIR, "overrides.json");

const CATEGORIES = {
  dadi: { width: 64, height: 64 },
  dishes: { width: 128, height: 128 },
  kitchenware: { width: 64, height: 64 },
  spices: { width: 48, height: 48 },
  ui: { width: 48, height: 48 },
};

const overrides = fs.existsSync(OVERRIDES_PATH)
  ? JSON.parse(fs.readFileSync(OVERRIDES_PATH, "utf-8"))
  : {};

const manifest = {
  version: 1,
  theme: { background: "#FAF3E6", rendering: "pixelated" },
  defaults: { fps: 6, loop: true },
  categories: {},
  states: overrides.states ?? {
    welcome: { dadi: "greeting", size: "hero" },
    "alexa-listening": { dadi: "listening", ui: "alexa-dot" },
    "step-waiting": { dadi: "simmering-idle", ui: "pot-loader" },
    "recipe-complete": { dadi: "clapping", size: "hero" },
  },
};

for (const [cat, frameSize] of Object.entries(CATEGORIES)) {
  const dir = path.join(SPRITES_DIR, cat);
  if (!fs.existsSync(dir)) continue;

  const files = fs
    .readdirSync(dir)
    .filter((f) => f.toLowerCase().endsWith(".png"))
    .sort();

  const catMeta = overrides.categories?.[cat] ?? {};
  const sprites = {};
  const loopGroups = {};

  for (const file of files) {
    const key = path
      .basename(file, path.extname(file))
      .toLowerCase()
      .replace(/[\s_]+/g, "-");

    const spriteOverride = catMeta.sprites?.[key] ?? {};
    sprites[key] = { file, ...spriteOverride };

    const seqMatch = key.match(/^(.+)-(\d{2})$/);
    if (seqMatch) {
      const baseName = seqMatch[1];
      if (!loopGroups[baseName]) loopGroups[baseName] = [];
      loopGroups[baseName].push(key);
    }
  }

  const loops = { ...(catMeta.loops ?? {}) };
  const coveredFrameSets = new Set(
    Object.values(loops).map((l) => (l.frames ?? []).join("|"))
  );

  for (const [baseName, frames] of Object.entries(loopGroups)) {
    if (frames.length > 1 && !loops[baseName] && !coveredFrameSets.has(frames.join("|"))) {
      loops[baseName] = { frames, fps: 6, loop: true };
    }
  }

  manifest.categories[cat] = {
    basePath: `/sprites/${cat}/`,
    frameSize,
    ...(catMeta.variants ? { variants: catMeta.variants } : {}),
    sprites,
    ...(Object.keys(loops).length ? { loops } : {}),
  };
}

const outputJson = JSON.stringify(manifest, null, 2) + "\n";
fs.writeFileSync(path.join(SPRITES_DIR, "manifest.json"), outputJson);

const srcDataDir = path.resolve(SPRITES_DIR, "../../src/data");
if (fs.existsSync(srcDataDir)) {
  fs.writeFileSync(path.join(srcDataDir, "spritesManifest.json"), outputJson);
}
console.log(`Synced ${path.relative(process.cwd(), path.join(SPRITES_DIR, "manifest.json"))}`);
