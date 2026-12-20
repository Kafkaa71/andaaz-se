import { useEffect, useLayoutEffect, useState } from "react";
import { AnimatePresence, MotionConfig, motion } from "motion/react";
import { Home, Upload, Check, AlertCircle, Users } from "lucide-react";
import { Route, Routes, useLocation, useNavigate, useParams } from "react-router-dom";
import DynamicSprite from "./components/DynamicSprite";
import dadiPortrait from "./utils/dadi-potrait.png";
import DadiWelcome from "./components/DadiWelcome";
import FeedView from "./components/FeedView";
import UploadView from "./components/UploadView";
import RecipeCarousel from "./components/RecipeCarousel";
import AuthModal from "./components/AuthModal";
import FamilyKitchenModal from "./components/FamilyKitchenModal";
import { AuthProvider, useAuth } from "./context/AuthContext";
import { API_CREDENTIALS, apiUrl } from "./services/api";
import {
  fetchBookmarks,
  getLocalRecipes,
  getRecipeById,
  listRecipes,
  setRecipeBookmark,
} from "./services/recipes";
import type { Recipe } from "./types/recipe";

const SAVED_KEY = "andaaz.saved";
const greetingFlagKey = (userId: string) => `hasSeenDadiGreeting:${userId}`;

function hasSeenGreeting(userId: string): boolean {
  try {
    return localStorage.getItem(greetingFlagKey(userId)) === "1";
  } catch {
    return true;
  }
}

function markGreetingSeen(userId: string): void {
  try {
    localStorage.setItem(greetingFlagKey(userId), "1");
  } catch {}
}

function RecipeRoute({
  recipes,
  token,
  onBack,
  onNotify,
  onRecipeUpdated,
  onRecipeDeleted,
}: {
  recipes: Recipe[];
  token: string;
  onBack: () => void;
  onNotify: (msg: string) => void;
  onRecipeUpdated: (r: Recipe) => void;
  onRecipeDeleted: (id: string) => void;
}) {
  const { id } = useParams();
  const [recipe, setRecipe] = useState<Recipe | null>(
    () => recipes.find((r) => r.recipeId === id) ?? null
  );
  const [loading, setLoading] = useState(!recipe);

  useEffect(() => {
    if (!id) return;
    const localMatch = recipes.find((r) => r.recipeId === id);
    if (localMatch) {
      setRecipe(localMatch);
      setLoading(false);
    }
    let active = true;
    getRecipeById(id, token)
      .then((found) => {
        if (active && found) setRecipe(found);
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [id, recipes, token]);

  if (loading) {
    return (
      <div className="empty-state">
        <div style={{ display: "grid", placeItems: "center", marginBottom: 10 }}>
          <DynamicSprite category="ui" name="pot-loader" size={52} alt="Loading recipe" />
        </div>
        <p style={{ margin: 0, fontWeight: 600 }}>Opening recipe…</p>
      </div>
    );
  }

  if (!recipe) {
    return (
      <div className="empty-state">
        <p style={{ margin: "0 0 12px", fontWeight: 600 }}>Recipe not found.</p>
        <button className="pill-btn primary" onClick={onBack}>
          Back to Home
        </button>
      </div>
    );
  }

  return (
    <RecipeCarousel
      key={recipe.recipeId}
      recipe={recipe}
      token={token}
      onBack={onBack}
      onNotify={onNotify}
      onRecipeUpdated={(updated) => {
        setRecipe(updated);
        onRecipeUpdated(updated);
      }}
      onRecipeDeleted={onRecipeDeleted}
    />
  );
}

function AppShell() {
  const location = useLocation();
  const navigate = useNavigate();
  const { user, signed, openAuthModal, logout } = useAuth();

  const [recipes, setRecipes] = useState<Recipe[]>(() => getLocalRecipes("public"));
  const [recipesLoading, setRecipesLoading] = useState(true);
  const greetingUserId = user?.id || "local";
  const [savedIds, setSavedIds] = useState<string[]>(() => {
    try {
      const raw = JSON.parse(localStorage.getItem(SAVED_KEY) || "[]");
      return Array.isArray(raw) ? raw : [];
    } catch {
      return [];
    }
  });
  const [showWelcome, setShowWelcome] = useState(() => {
    return location.pathname === "/" && !hasSeenGreeting("local");
  });
  const [health, setHealth] = useState<{ mode?: string; aws?: string; status?: string } | null>(
    null
  );
  const [token, setToken] = useState("");
  const [toast, setToast] = useState("");
  const [familyOpen, setFamilyOpen] = useState(false);

  useEffect(() => {
    if ("scrollRestoration" in window.history) {
      window.history.scrollRestoration = "manual";
    }
  }, []);

  useLayoutEffect(() => {
    const resetScroll = () => {
      window.scrollTo({ top: 0, left: 0, behavior: "instant" });
      document.documentElement.scrollTop = 0;
      document.body.scrollTop = 0;
    };
    resetScroll();
    const raf = window.requestAnimationFrame(resetScroll);
    return () => window.cancelAnimationFrame(raf);
  }, [location.pathname]);

  useEffect(() => {
    fetch(apiUrl("/api/health"), { credentials: API_CREDENTIALS })
      .then((r) => r.json())
      .then(setHealth)
      .catch(() => setHealth({ mode: "local", aws: "disabled", status: "offline" }));
  }, []);

  useEffect(() => {
    if (user?.id) {
      setShowWelcome(location.pathname === "/" && !hasSeenGreeting(user.id));
    }
  }, [user?.id]);

  useEffect(() => {
    let active = true;
    setRecipesLoading(true);
    listRecipes(undefined, token, signed)
      .then((items) => {
        if (active) setRecipes(items);
      })
      .finally(() => {
        if (active) setRecipesLoading(false);
      });
    return () => {
      active = false;
    };
  }, [token, signed, user?.id, user?.familyId]);

  useEffect(() => {
    if (!signed) return;
    let active = true;
    fetchBookmarks().then((ids) => {
      if (active && ids.length) {
        setSavedIds((prev) => [...new Set([...ids, ...prev])]);
      }
    });
    return () => {
      active = false;
    };
  }, [signed, user?.id]);

  useEffect(() => {
    if (!toast) return;
    const t = window.setTimeout(() => setToast(""), 3200);
    return () => window.clearTimeout(t);
  }, [toast]);

  function dismissWelcome() {
    setShowWelcome(false);
    markGreetingSeen(greetingUserId);
  }

  function toggleSave(id: string) {
    setSavedIds((prev) => {
      const adding = !prev.includes(id);
      const next = adding ? [...prev, id] : prev.filter((x) => x !== id);
      try {
        localStorage.setItem(SAVED_KEY, JSON.stringify(next));
      } catch {}
      if (signed) {
        void setRecipeBookmark(id, adding);
      }
      return next;
    });
  }

  function handleRecipeUpdated(updated: Recipe) {
    setRecipes((prev) => prev.map((r) => (r.recipeId === updated.recipeId ? updated : r)));
  }

  function handleRecipeDeleted(id: string) {
    setRecipes((prev) => prev.filter((r) => r.recipeId !== id));
    setSavedIds((prev) => prev.filter((x) => x !== id));
    navigate("/");
  }

  function handleRecipeAdded(recipe: Recipe) {
    setRecipes((prev) => [recipe, ...prev.filter((r) => r.recipeId !== recipe.recipeId)]);
    navigate(`/recipe/${recipe.recipeId}`);
  }

  const isUpload = location.pathname.startsWith("/upload");
  const isRecipe = location.pathname.startsWith("/recipe/");

  return (
    <MotionConfig reducedMotion="user">
      {/* Non-interactive subtle iOS ambient vignette & scroll-edge depth */}
      <div className="ios-vignette-frame" aria-hidden="true" />
      <div className="ios-edge-fade-top" aria-hidden="true" />
      {!isRecipe && <div className="ios-edge-fade-bottom" aria-hidden="true" />}

      {/* Frosted sticky header: Dadi avatar + wordmark on left, Sign in / Sign out on right */}
      <header className="app-header">
        <div className="app-header-inner">
          <button className="brand-mark" onClick={() => navigate("/")}>
            <img
              src={dadiPortrait}
              alt="Dadi"
              width={36}
              height={36}
              draggable={false}
              className="sprite-art rounded-full shrink-0"
              style={{ width: 36, height: 36 }}
            />
            <span>
              Andaaz <em>Se</em>
            </span>
          </button>

          <div className="header-actions">
            {signed && user ? (
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  className="ghost-pill"
                  aria-label="Open Family Kitchen"
                  onClick={() => setFamilyOpen(true)}
                >
                  <Users size={15} />
                  <span className="hidden sm:inline">Family</span>
                </button>
                {user.avatar ? (
                  <img
                    src={user.avatar}
                    alt={user.name}
                    className="w-7 h-7 rounded-full object-cover border border-[#2C1E14]/15"
                  />
                ) : (
                  <span className="w-7 h-7 rounded-full bg-[#B84E2C] text-white text-[12px] font-bold inline-flex items-center justify-center">
                    {user.name.slice(0, 1).toUpperCase()}
                  </span>
                )}
                <button
                  type="button"
                  className="ghost-pill"
                  onClick={async () => {
                    await logout();
                    setToast("Signed out.");
                  }}
                >
                  Sign out
                </button>
              </div>
            ) : (
              <button
                type="button"
                className="ghost-pill"
                onClick={() => openAuthModal("login")}
              >
                Sign in
              </button>
            )}
          </div>
        </div>
      </header>

      <main className="app-main pb-28">
        <Routes>
          <Route
            path="/"
            element={
              <FeedView
                recipes={recipes}
                loading={recipesLoading}
                currentUserId={user?.id ?? null}
                currentFamilyId={user?.familyId ?? null}
                savedIds={savedIds}
                onToggleSave={toggleSave}
                onOpenRecipe={(id) => navigate(`/recipe/${id}`)}
                onNotify={setToast}
              />
            }
          />
          <Route
            path="/upload"
            element={
              <UploadView
                health={health}
                token={token}
                onTokenChange={setToken}
                onRecipeAdded={handleRecipeAdded}
                onNotify={setToast}
              />
            }
          />
          <Route
            path="/recipe/:id"
            element={
              <RecipeRoute
                recipes={recipes}
                token={token}
                onBack={() => navigate("/")}
                onNotify={setToast}
                onRecipeUpdated={handleRecipeUpdated}
                onRecipeDeleted={handleRecipeDeleted}
              />
            }
          />
          <Route
            path="*"
            element={
              <FeedView
                recipes={recipes}
                loading={recipesLoading}
                currentUserId={user?.id ?? null}
                currentFamilyId={user?.familyId ?? null}
                savedIds={savedIds}
                onToggleSave={toggleSave}
                onOpenRecipe={(id) => navigate(`/recipe/${id}`)}
                onNotify={setToast}
              />
            }
          />
        </Routes>
      </main>

      {/* Strictly 2-tab bottom pill dock (Home & Family Upload) with tap pill glide */}
      {!isRecipe && (
        <nav className="bottom-dock" aria-label="Primary navigation">
          <motion.button
            whileTap={{ scale: 0.96, scaleX: 1.03, scaleY: 0.94 }}
            transition={{ type: "spring", stiffness: 480, damping: 30 }}
            className={`dock-tab active:scale-[0.96] ${!isUpload ? "active" : ""}`}
            aria-current={!isUpload ? "page" : undefined}
            onClick={() => navigate("/")}
          >
            {!isUpload && (
              <motion.span
                layoutId="dock-active-pill"
                className="dock-tab-bg"
                transition={{ type: "spring", stiffness: 440, damping: 32 }}
              />
            )}
            <Home size={19} />
            <span>Home</span>
          </motion.button>

          <motion.button
            whileTap={{ scale: 0.96, scaleX: 1.03, scaleY: 0.94 }}
            transition={{ type: "spring", stiffness: 480, damping: 30 }}
            className={`dock-tab active:scale-[0.96] ${isUpload ? "active" : ""}`}
            aria-current={isUpload ? "page" : undefined}
            onClick={() => navigate("/upload")}
          >
            {isUpload && (
              <motion.span
                layoutId="dock-active-pill"
                className="dock-tab-bg"
                transition={{ type: "spring", stiffness: 440, damping: 32 }}
              />
            )}
            <Upload size={19} />
            <span>Family Upload</span>
          </motion.button>
        </nav>
      )}

      {/* Dismissible Dadi Welcome splash */}
      <AnimatePresence>
        {showWelcome && (
          <DadiWelcome
            recipes={recipes}
            onDismiss={dismissWelcome}
            onJumpToRecipe={(id) => {
              dismissWelcome();
              navigate(`/recipe/${id}`);
            }}
          />
        )}
      </AnimatePresence>

      {/* Centered iOS pill toast notification */}
      <div className="fixed inset-x-0 top-5 flex justify-center pointer-events-none z-[100] px-4">
        <AnimatePresence>
          {toast && (() => {
            const isError = /couldn't|failed|error|unable|please choose|too large|wrong/i.test(toast);
            return (
              <motion.div
                role={isError ? "alert" : "status"}
                initial={{ opacity: 0, y: -12, scale: 0.95 }}
                animate={{ opacity: 1, y: 0, scale: 1 }}
                exit={{ opacity: 0, y: -10, scale: 0.95 }}
                transition={{ type: "spring", stiffness: 460, damping: 32 }}
                className="pointer-events-auto inline-flex items-center gap-2 rounded-full bg-[#2C1E14]/94 backdrop-blur-md px-5 py-2.5 text-[13px] font-semibold text-[#FFFAF2] shadow-lg whitespace-nowrap max-w-full"
              >
                <span
                  className={`inline-flex h-4 w-4 shrink-0 items-center justify-center rounded-full text-white ${
                    isError ? "bg-[#C64D28]" : "bg-[#7A8742]"
                  }`}
                >
                  {isError ? (
                    <AlertCircle size={11} strokeWidth={3} />
                  ) : (
                    <Check size={11} strokeWidth={3} />
                  )}
                </span>
                <span className="truncate">{toast}</span>
              </motion.div>
            );
          })()}
        </AnimatePresence>
      </div>
      <AuthModal onSuccess={(msg) => setToast(msg)} />
      <FamilyKitchenModal
        open={familyOpen}
        onClose={() => setFamilyOpen(false)}
        onNotify={setToast}
      />
    </MotionConfig>
  );
}

export default function App() {
  return (
    <AuthProvider>
      <AppShell />
    </AuthProvider>
  );
}
