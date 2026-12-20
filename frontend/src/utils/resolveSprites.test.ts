import { describe, expect, it } from "vitest";
import { resolveStepVisuals } from "./resolveSprites";

describe("resolveStepVisuals ingredient cue & spice resolution", () => {
  it("separates cues and resolves spice/gesture sprites for extracted ingredients", () => {
    const visuals = resolveStepVisuals({
      action: "tadka",
      heat: "high",
      ingredients: [
        { name: "1/2 tsp cumin seeds (jeera)" },
        { name: "chopped green chillies" },
        { name: "a few curry leaves" },
        { name: "chopped tomatoes" },
      ],
    });

    expect(visuals.ingredients).toEqual([
      {
        label: "cumin seeds (jeera)",
        cue: "1/2 tsp",
        spiceSprite: "jeera",
        gestureSprite: "thoda-sa-spoon",
      },
      {
        label: "chopped green chillies",
        cue: undefined,
        spiceSprite: "red-chilli",
        gestureSprite: null,
      },
      {
        label: "curry leaves",
        cue: "a few",
        spiceSprite: "kari-patta",
        gestureSprite: "thoda-sa-spoon",
      },
      {
        label: "chopped tomatoes",
        cue: undefined,
        spiceSprite: null,
        gestureSprite: null,
      },
    ]);
  });

  it("preserves explicit andaaz cues and maps pinch/handful/katori gestures", () => {
    const visuals = resolveStepVisuals({
      ingredients: [
        { name: "turmeric powder", cue: "ek chutki" },
        { name: "kasuri methi", cue: "ek mutthi" },
        { name: "ghee", cue: "2 katori" },
      ],
    });

    expect(visuals.ingredients[0]).toMatchObject({
      spiceSprite: "haldi",
      cue: "ek chutki",
      gestureSprite: "chutki-pinch",
    });
    expect(visuals.ingredients[1]).toMatchObject({
      spiceSprite: "methi",
      cue: "ek mutthi",
      gestureSprite: "mutthi-handful",
    });
    expect(visuals.ingredients[2]).toMatchObject({
      spiceSprite: "ghee",
      cue: "2 katori",
      gestureSprite: "katori-measure",
    });
  });
});
