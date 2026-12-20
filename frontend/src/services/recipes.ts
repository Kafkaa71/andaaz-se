import gajarHalwa from "../data/gajarHalwaResponse.json";
import sampleList from "../data/sampleRecipes.json";
import type { Recipe, RecipeVisibility } from "../types/recipe";
import { API_CREDENTIALS, apiUrl } from "./api";

const LOCAL_RECIPES: Recipe[] = [
  gajarHalwa as Recipe,
  ...(sampleList as Recipe[]),
];

export function getLocalRecipes(visibility?: RecipeVisibility): Recipe[] {
  if (!visibility) return LOCAL_RECIPES;
  return LOCAL_RECIPES.filter((r) => r.visibility === visibility);
}

export async function listRecipes(
  visibility?: RecipeVisibility,
  token?: string,
  includeFamilyLocal = false
): Promise<Recipe[]> {
  const qs = visibility ? `?visibility=${encodeURIComponent(visibility)}` : "";
  const localPool = includeFamilyLocal
    ? getLocalRecipes(visibility)
    : visibility === "family"
      ? []
      : getLocalRecipes("public");
  try {
    const res = await fetch(apiUrl(`/api/recipes${qs}`), {
      credentials: API_CREDENTIALS,
      headers: token ? { Authorization: `Bearer ${token}` } : undefined,
      signal: AbortSignal.timeout(4000),
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const data = await res.json();
    const remote: Recipe[] = Array.isArray(data) ? data : data.recipes ?? [];
    const seen = new Set(remote.map((r) => r.recipeId));
    const merged = [
      ...remote,
      ...localPool.filter((r) => !seen.has(r.recipeId)),
    ];
    return merged;
  } catch {
    return localPool;
  }
}

export async function getRecipeById(
  id: string,
  token?: string
): Promise<Recipe | null> {
  try {
    const res = await fetch(apiUrl(`/api/recipes/${encodeURIComponent(id)}`), {
      credentials: API_CREDENTIALS,
      headers: token ? { Authorization: `Bearer ${token}` } : undefined,
      signal: AbortSignal.timeout(4000),
    });
    if (res.ok) {
      return (await res.json()) as Recipe;
    }
  } catch {
    // Fall back to local mock payload in local/offline mode.
  }
  return LOCAL_RECIPES.find((r) => r.recipeId === id) ?? null;
}

export class DuplicateRecipeError extends Error {
  existingRecipeId?: string;
  recipe?: Recipe;
  constructor(message: string, existingRecipeId?: string, recipe?: Recipe) {
    super(message);
    this.name = "DuplicateRecipeError";
    this.existingRecipeId = existingRecipeId;
    this.recipe = recipe;
  }
}

export async function publishRecipeFromJob(
  jobId: string,
  payload: { title?: string; memory?: string; visibility: RecipeVisibility },
  token?: string
): Promise<Recipe> {
  const res = await fetch(apiUrl(`/api/recipes/from-job/${encodeURIComponent(jobId)}`), {
    method: "POST",
    credentials: API_CREDENTIALS,
    headers: {
      "Content-Type": "application/json",
      ...(token && token !== "session" ? { Authorization: `Bearer ${token}` } : {}),
    },
    body: JSON.stringify(payload),
    signal: AbortSignal.timeout(240000),
  });
  const data = await res.json().catch(() => ({}));
  if (res.status === 409 && data?.duplicate) {
    throw new DuplicateRecipeError(
      data?.message || "Already in your collection.",
      data?.existingRecipeId,
      data?.recipe as Recipe | undefined
    );
  }
  if (!res.ok) {
    const err = new Error(
      data?.message || data?.error || `Upload analysis failed (HTTP ${res.status})`
    ) as Error & { code?: string };
    err.code = data?.error;
    throw err;
  }
  return data as Recipe;
}

export interface RecipeComment {
  id: string;
  authorId: string;
  authorName: string;
  text: string;
  createdAt: string;
}

export async function getRecipeComments(
  recipeId: string
): Promise<{
  comments: RecipeComment[];
  likes: number;
  liked?: boolean;
  likedByMe?: boolean;
  isLiked?: boolean;
}> {
  try {
    const res = await fetch(apiUrl(`/api/recipes/${encodeURIComponent(recipeId)}/comments`), {
      credentials: API_CREDENTIALS,
    });
    if (res.ok) return await res.json();
  } catch {
    // Public read gracefully falls back to empty list if unreachable.
  }
  return { comments: [], likes: 0, liked: false, likedByMe: false, isLiked: false };
}

export async function postRecipeComment(
  recipeId: string,
  text: string
): Promise<RecipeComment> {
  const res = await fetch(apiUrl(`/api/recipes/${encodeURIComponent(recipeId)}/comments`), {
    method: "POST",
    credentials: API_CREDENTIALS,
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ text }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data?.message || data?.error || "Could not post comment.");
  return data.comment as RecipeComment;
}

export async function toggleRecipeReaction(
  recipeId: string,
  on?: boolean
): Promise<{ liked: boolean; likedByMe?: boolean; isLiked?: boolean; likes: number }> {
  const res = await fetch(apiUrl(`/api/recipes/${encodeURIComponent(recipeId)}/reactions`), {
    method: "POST",
    credentials: API_CREDENTIALS,
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ on }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data?.message || data?.error || "Please sign in first.");
  return data;
}

export async function updateRecipe(
  recipeId: string,
  patch: { title?: string; memory?: string; visibility?: RecipeVisibility }
): Promise<Recipe> {
  const res = await fetch(apiUrl(`/api/recipes/${encodeURIComponent(recipeId)}`), {
    method: "PATCH",
    credentials: API_CREDENTIALS,
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(patch),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data?.message || data?.error || "Could not update recipe.");
  return data as Recipe;
}

export async function deleteRecipe(recipeId: string): Promise<void> {
  const res = await fetch(apiUrl(`/api/recipes/${encodeURIComponent(recipeId)}`), {
    method: "DELETE",
    credentials: API_CREDENTIALS,
  });
  if (!res.ok && res.status !== 204) {
    const data = await res.json().catch(() => ({}));
    throw new Error(data?.message || data?.error || "Could not delete recipe.");
  }
}

export async function fetchBookmarks(): Promise<string[]> {
  try {
    const res = await fetch(apiUrl("/api/recipes/bookmarks"), { credentials: API_CREDENTIALS });
    if (res.ok) {
      const data = await res.json();
      return Array.isArray(data?.bookmarks) ? data.bookmarks : [];
    }
  } catch {}
  return [];
}

export async function setRecipeBookmark(recipeId: string, on: boolean): Promise<void> {
  await fetch(apiUrl(`/api/recipes/${encodeURIComponent(recipeId)}/bookmark`), {
    method: "POST",
    credentials: API_CREDENTIALS,
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ on }),
  }).catch(() => {});
}

export async function syncEchoStep(
  recipeId: string,
  stepNumber: number,
  action: "link" | "unlink" | "jump" | "next" | "previous" | "pause" | "resume",
  token?: string
): Promise<{ ok: boolean; currentStep: number; linked: boolean; handle_id?: string; dish_slug?: string }> {
  try {
    const res = await fetch(apiUrl(`/api/recipes/${encodeURIComponent(recipeId)}/echo`), {
      method: "POST",
      credentials: API_CREDENTIALS,
      headers: {
        "Content-Type": "application/json",
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
      body: JSON.stringify({ action, stepNumber }),
      signal: AbortSignal.timeout(4000),
    });
    if (res.ok) return await res.json();
  } catch {
    // Offline/local fallback keeps the UI responsive.
  }
  return { ok: false, currentStep: stepNumber, linked: false };
}
