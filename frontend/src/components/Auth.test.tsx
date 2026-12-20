import { describe, expect, it, vi, beforeEach } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { AuthProvider } from "../context/AuthContext";
import UploadView from "./UploadView";
import FeedView from "./FeedView";
import RecipeCarousel from "./RecipeCarousel";
import type { Recipe } from "../types/recipe";

const SAMPLE_RECIPE: Recipe = {
  recipeId: "gajar-halwa-001",
  title: "Gajar Ka Halwa",
  visibility: "public",
  totalDurationSec: 2700,
  dishKey: "gajar-ka-halwa",
  memory: "Warm winter halwa.",
  steps: [
    {
      stepNumber: 1,
      title: "Warm Ghee",
      startTimeSec: 0,
      endTimeSec: 90,
      action: "ghee",
      heat: "low",
      ingredients: [{ name: "ghee", cue: "thoda sa" }],
      kitchenware: ["kadhai"],
      dadiTip: "Let the ghee glisten gently.",
      source: "family",
    },
  ],
};

describe("Frontend Auth Gating", () => {
  beforeEach(() => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string) => {
        if (String(url).includes("/api/auth/me")) {
          return new Response(JSON.stringify({ user: null }), { status: 200 });
        }
        if (String(url).includes("/api/auth/providers")) {
          return new Response(JSON.stringify({ google: true }), { status: 200 });
        }
        if (String(url).includes("/comments")) {
          return new Response(JSON.stringify({ comments: [], likes: 0 }), { status: 200 });
        }
        return new Response(JSON.stringify({}), { status: 200 });
      })
    );
  });

  it("renders the public feed without logging in", async () => {
    render(
      <MemoryRouter>
        <AuthProvider>
          <FeedView
            recipes={[SAMPLE_RECIPE]}
            savedIds={[]}
            onToggleSave={() => {}}
            onOpenRecipe={() => {}}
          />
        </AuthProvider>
      </MemoryRouter>
    );

    expect(screen.getByText("Gajar Ka Halwa")).toBeTruthy();
  });

  it("gates the Family Upload form behind sign in when logged out", async () => {
    render(
      <MemoryRouter>
        <AuthProvider>
          <UploadView
            health={{ mode: "local" }}
            token=""
            onTokenChange={() => {}}
            onRecipeAdded={() => {}}
            onNotify={() => {}}
          />
        </AuthProvider>
      </MemoryRouter>
    );

    await waitFor(() => {
      expect(screen.getByText("Sign in to upload")).toBeTruthy();
    });
    expect(screen.queryByText("Drop a cooking video or tap to browse")).toBeNull();
  });

  it("gates comment composer behind sign in on recipe detail", async () => {
    render(
      <MemoryRouter>
        <AuthProvider>
          <RecipeCarousel
            recipe={SAMPLE_RECIPE}
            onBack={() => {}}
            onNotify={() => {}}
          />
        </AuthProvider>
      </MemoryRouter>
    );

    await waitFor(() => {
      expect(
        screen.getByText("Sign in to leave a kitchen note or react to this recipe.")
      ).toBeTruthy();
    });
    expect(screen.queryByPlaceholderText("Add a kitchen note or tip…")).toBeNull();
  });
});
