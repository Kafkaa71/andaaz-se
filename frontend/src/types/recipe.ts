export type RecipeVisibility = "family" | "public";
export type RecipeHeat = "low" | "medium" | "high";
export type RecipeStepSource = "vision" | "transcript" | "caption" | "family";

export interface RecipeIngredientCue {
  name: string;
  cue?: string;
}

export interface RecipeStep {
  stepNumber: number;
  title: string;
  startTimeSec: number;
  endTimeSec: number;
  action: string;
  heat?: RecipeHeat;
  ingredients: RecipeIngredientCue[];
  kitchenware: string[];
  dadiTip: string;
  source: RecipeStepSource;
}

export interface Recipe {
  recipeId: string;
  title: string;
  visibility: RecipeVisibility;
  totalDurationSec: number;
  dishKey?: string | null;
  author?: string;
  authorId?: string;
  authorName?: string;
  authorState?: string | null;
  familyId?: string;
  region?: string;
  category?: string;
  memory?: string;
  jobId?: string;
  likeCount?: number;
  commentCount?: number;
  likedByMe?: boolean;
  isLiked?: boolean;
  steps: RecipeStep[];
}
