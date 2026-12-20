import { motion } from "motion/react";
import DynamicSprite from "./DynamicSprite";
import type { Recipe } from "../types/recipe";

interface DadiWelcomeProps {
  recipes: Recipe[];
  onDismiss: () => void;
  onJumpToRecipe: (recipeId: string) => void;
}

export default function DadiWelcome({
  recipes,
  onDismiss,
  onJumpToRecipe,
}: DadiWelcomeProps) {
  const quickDishes = recipes.slice(0, 4);

  return (
    <motion.div
      className="welcome-backdrop"
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      role="dialog"
      aria-modal="true"
      aria-label="Welcome from Dadi"
    >
      <motion.div
        className="welcome-card"
        initial={{ opacity: 0, scale: 0.94, y: 18 }}
        animate={{ opacity: 1, scale: 1, y: 0 }}
        exit={{ opacity: 0, scale: 0.96, y: 12 }}
        transition={{ type: "spring", stiffness: 280, damping: 24 }}
      >
        <div style={{ display: "grid", placeItems: "center" }}>
          <DynamicSprite category="dadi" name="greeting" size={148} alt="Dadi welcoming you" />
        </div>
        <h1>Namaste, Beta!</h1>
        <p>
          Aaj rasoi mein kya ban raha hai? Pick a dish to cook step by step with Dadi,
          or upload a family recipe video.
        </p>

        <div className="welcome-chips">
          {quickDishes.map((recipe) => (
            <button
              key={recipe.recipeId}
              className="welcome-chip"
              onClick={() => onJumpToRecipe(recipe.recipeId)}
            >
              <DynamicSprite category="dishes" name={recipe.dishKey} size={22} />
              {recipe.title}
            </button>
          ))}
        </div>

        <button className="pill-btn primary" style={{ width: "100%" }} onClick={onDismiss}>
          Enter the Kitchen
        </button>
      </motion.div>
    </motion.div>
  );
}
