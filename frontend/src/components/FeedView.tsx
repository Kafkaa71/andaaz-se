import { useEffect, useMemo, useRef, useState } from "react";
import {
  AnimatePresence,
  motion,
  useScroll,
  useVelocity,
} from "motion/react";
import {
  Bookmark,
  Globe2,
  Lock,
  ArrowRight,
  Search,
  X,
} from "lucide-react";
import DynamicSprite from "./DynamicSprite";
import dadiCookingBanner from "../utils/dadi-cooking.png";
import { getDishCategories, resolveDishKey } from "../utils/resolveSprites";
import { getCardTheme } from "../utils/cardTheme";
import {
  HoldToConfirmButton,
  Magnetic,
  RecipeCardSkeleton,
  useHoverTilt,
  useVelocitySkew,
} from "./MicroInteractions";
import { useAuth } from "../context/AuthContext";
import type { Recipe, RecipeVisibility } from "../types/recipe";

interface FeedViewProps {
  recipes: Recipe[];
  loading?: boolean;
  currentUserId?: string | null;
  currentFamilyId?: string | null;
  savedIds: string[];
  onToggleSave: (id: string) => void;
  onOpenRecipe: (id: string) => void;
  onNotify?: (msg: string) => void;
}

function getTimeOfDayGreeting(): { headline: string; subline: string } {
  const hour = new Date().getHours();
  if (hour >= 5 && hour < 12) {
    return {
      headline: "Morning in Dadi's Rasoi.",
      subline: "Warm chai, crisp paranthas & simple comfort.",
    };
  }
  if (hour >= 12 && hour < 17) {
    return {
      headline: "What's simmering today?",
      subline: "Home-style recipes guided step by step.",
    };
  }
  if (hour >= 17 && hour < 22) {
    return {
      headline: "Evening in Dadi's Rasoi.",
      subline: "Aaj rasoi mein kya ban raha hai?",
    };
  }
  return {
    headline: "Dadi's Rasoi, anytime.",
    subline: "Browse family favorites or prep tomorrow's cook.",
  };
}

const EXCLUDED_CHIP_KEYS = new Set(["chole-bhature", "gajar-ka-halwa"]);

function RecipeEditorialCard({
  recipe,
  index,
  isSaved,
  velocitySkew,
  onToggleSave,
  onOpenRecipe,
  onNotify,
}: {
  recipe: Recipe;
  index: number;
  isSaved: boolean;
  velocitySkew: ReturnType<typeof useVelocitySkew>;
  onToggleSave: (id: string) => void;
  onOpenRecipe: (id: string) => void;
  onNotify?: (msg: string) => void;
}) {
  const theme = getCardTheme(recipe.recipeId, index);
  const isLightSurface = theme.surface.includes("#FFFFFF");
  const tilt = useHoverTilt(2.2);
  const displayState =
    recipe.authorState !== undefined ? recipe.authorState : recipe.region || null;
  const creatorLabel = recipe.authorName || recipe.author || null;

  return (
    <motion.article
      layout
      layoutId={`recipe-card-${recipe.recipeId}`}
      initial={{ opacity: 0, y: 14 }}
      animate={{ opacity: 1, y: 0 }}
      exit={{ opacity: 0, scale: 0.97 }}
      whileHover={{ y: -3 }}
      whileTap={{ scale: 0.975 }}
      transition={{ type: "spring", stiffness: 360, damping: 28 }}
      style={{
        ...tilt.style,
        skewY: velocitySkew,
      }}
      {...tilt.handlers}
      onClick={() => onOpenRecipe(recipe.recipeId)}
      className={`group relative flex flex-col justify-between overflow-hidden rounded-3xl p-5 min-h-[228px] cursor-pointer shadow-[0_14px_34px_rgba(44,30,20,0.12),inset_0_1px_0_rgba(255,255,255,0.18)] ${theme.surface} ${
        isLightSurface ? "border border-[#2C1E14]/10" : ""
      }`}
    >
      {/* Top row: translucent badge + bookmark (hold-to-confirm to remove saved) */}
      <div className="relative z-10 flex items-center justify-between gap-2 mb-3">
        <span
          className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-[11px] font-semibold backdrop-blur-md ${theme.badgeBg} ${theme.badgeText}`}
        >
          {recipe.visibility === "family" ? (
            <>
              <Lock size={11} /> Family
            </>
          ) : (
            <>
              <Globe2 size={11} /> Community
            </>
          )}
          {displayState && (
            <>
              <span className="opacity-60">•</span>
              <span>{displayState}</span>
            </>
          )}
        </span>

        {isSaved ? (
          <HoldToConfirmButton
            onConfirm={() => {
              onToggleSave(recipe.recipeId);
              onNotify?.(`Removed ${recipe.title} from Saved.`);
            }}
            onShortTap={() =>
              onNotify?.("Hold bookmark briefly to remove from Saved.")
            }
            holdMs={650}
            ringSize={20}
            ariaLabel="Hold to remove from saved"
            title="Hold to remove from saved"
            className={`w-9 h-9 rounded-full inline-flex items-center justify-center backdrop-blur-md transition-colors ${theme.badgeBg} ${theme.badgeText}`}
          >
            <Bookmark size={14} fill="currentColor" />
          </HoldToConfirmButton>
        ) : (
          <motion.button
            type="button"
            whileTap={{ scale: 0.85, scaleX: 1.08, scaleY: 0.92 }}
            transition={{ type: "spring", stiffness: 480, damping: 30 }}
            aria-label="Save recipe"
            aria-pressed={false}
            onClick={(e) => {
              e.stopPropagation();
              onToggleSave(recipe.recipeId);
              onNotify?.(`Saved ${recipe.title}.`);
            }}
            className={`w-9 h-9 rounded-full inline-flex items-center justify-center backdrop-blur-md transition-colors ${theme.badgeBg} ${theme.badgeText}`}
          >
            <Bookmark size={15} fill="none" />
          </motion.button>
        )}
      </div>

      {/* Middle content: left editorial copy + floating 16-bit dish sprite on the right (no box/border) */}
      <div className="relative z-10 flex items-center justify-between gap-3 flex-1">
        <div className="min-w-0 flex-1 pr-1">
          <motion.h3
            layoutId={`recipe-title-${recipe.recipeId}`}
            className={`m-0 text-[22px] font-bold leading-tight tracking-[-0.025em] ${theme.title}`}
          >
            {recipe.title}
          </motion.h3>
          {creatorLabel && (
            <p className={`mt-0.5 mb-0 text-[12px] font-medium opacity-75 ${theme.body}`}>
              by {creatorLabel}
            </p>
          )}
          {recipe.memory && (
            <p
              className={`mt-2 mb-0 text-[13px] leading-[1.45] line-clamp-2 ${theme.body}`}
            >
              {recipe.memory}
            </p>
          )}
        </div>

        <motion.div
          layoutId={`dish-sprite-${recipe.recipeId}`}
          className="shrink-0 w-[112px] h-[112px] sm:w-[120px] sm:h-[120px] flex items-center justify-center -mr-1 transition-transform duration-300 group-hover:scale-105 group-hover:-translate-y-1"
        >
          <DynamicSprite
            category="dishes"
            name={recipe.dishKey}
            size={116}
            alt={recipe.title}
            fallbackLabel={recipe.title}
            className="drop-shadow-[0_10px_14px_rgba(24,14,8,0.28)]"
          />
        </motion.div>
      </div>

      {/* Bottom row: metadata + magnetic circular CTA button */}
      <div className="relative z-10 flex items-center justify-between gap-3 mt-4 pt-1">
        <span className={`text-[13px] font-semibold tracking-[-0.01em] ${theme.meta}`}>
          {recipe.steps.length} {recipe.steps.length === 1 ? "step" : "steps"}
        </span>

        <Magnetic strength={4}>
          <span
            className={`w-10 h-10 rounded-full inline-flex items-center justify-center shadow-[0_6px_16px_rgba(28,17,10,0.18)] transition-transform duration-200 group-hover:translate-x-0.5 ${theme.ctaBg} ${theme.ctaIcon}`}
            aria-hidden="true"
          >
            <ArrowRight size={17} strokeWidth={2.4} />
          </span>
        </Magnetic>
      </div>
    </motion.article>
  );
}

export default function FeedView({
  recipes,
  loading = false,
  currentUserId = null,
  currentFamilyId = null,
  savedIds,
  onToggleSave,
  onOpenRecipe,
  onNotify,
}: FeedViewProps) {
  const { signed, openAuthModal } = useAuth();
  const isSigned = signed || Boolean(currentUserId);
  const [visibility, setVisibility] = useState<RecipeVisibility>("public");
  const [savedOnly, setSavedOnly] = useState(false);
  const [activeDish, setActiveDish] = useState<string>("");
  const [searchOpen, setSearchOpen] = useState(false);
  const [query, setQuery] = useState("");
  const searchInputRef = useRef<HTMLInputElement | null>(null);

  const { scrollY } = useScroll();
  const scrollVelocity = useVelocity(scrollY);
  const cardVelocitySkew = useVelocitySkew(scrollVelocity, 1.8);
  const heroVelocitySkew = useVelocitySkew(scrollVelocity, 1.2);
  const heroTilt = useHoverTilt(1.8);

  const greeting = useMemo(() => getTimeOfDayGreeting(), []);
  const categories = useMemo(
    () =>
      getDishCategories().filter(
        (cat) =>
          !EXCLUDED_CHIP_KEYS.has(cat.key) &&
          !/^(chole|gajar)/i.test(cat.label)
      ),
    []
  );

  useEffect(() => {
    if (searchOpen) {
      const t = window.setTimeout(() => searchInputRef.current?.focus(), 60);
      return () => window.clearTimeout(t);
    }
  }, [searchOpen]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return recipes.filter((r) => {
      // Never expose family-scoped recipes (including bundled seeds) when signed out.
      if (r.visibility === "family") {
        if (!isSigned) return false;
        // Strict client-side Family Only defense-in-depth (matches server canViewPost).
        if (r.authorId) {
          const isOwner = Boolean(currentUserId && r.authorId === currentUserId);
          const sameFamily = Boolean(currentFamilyId && r.familyId && r.familyId === currentFamilyId);
          if (!isOwner && !sameFamily) return false;
        }
      }
      if (savedOnly) {
        if (!savedIds.includes(r.recipeId)) return false;
      } else if (r.visibility !== visibility) {
        return false;
      }
      if (activeDish) {
        const key = resolveDishKey(r.dishKey) ?? r.dishKey;
        if (key !== activeDish) return false;
      }
      if (q) {
        const haystack = [r.title, r.region, r.category, r.memory]
          .filter(Boolean)
          .join(" ")
          .toLowerCase();
        if (!haystack.includes(q)) return false;
      }
      return true;
    });
  }, [recipes, visibility, savedOnly, savedIds, activeDish, query, isSigned, currentUserId, currentFamilyId]);

  const closeSearch = () => {
    setQuery("");
    setSearchOpen(false);
  };

  return (
    <section aria-label="Recipe feed">
      {/* Editorial kitchen hero banner overlaid with dynamic time-of-day copy + subtle vignette & velocity tilt */}
      <motion.div
        style={{
          ...heroTilt.style,
          skewY: heroVelocitySkew,
        }}
        {...heroTilt.handlers}
        className="relative w-full h-[clamp(220px,34vh,380px)] min-h-[26vh] max-h-[44vh] rounded-3xl overflow-hidden shadow-[0_14px_34px_rgba(44,30,20,0.12)] mb-5 bg-[#24160F]"
      >
        <img
          src={dadiCookingBanner}
          alt="Dadi stirring a brass handi in a warm Indian kitchen"
          className="w-full h-full object-cover object-[center_32%] block"
        />
        {/* Soft corner/inner warm vignette for iOS depth */}
        <div
          aria-hidden="true"
          className="absolute inset-0 pointer-events-none shadow-[inset_0_0_52px_rgba(36,22,15,0.28)]"
          style={{
            background:
              "radial-gradient(ellipse at center, transparent 58%, rgba(36,22,15,0.22) 100%)",
          }}
        />
        <div className="absolute inset-0 bg-gradient-to-t from-[#24160F]/72 via-[#24160F]/26 to-transparent flex flex-col justify-end p-5 sm:p-7 md:p-8">
          <h1 className="m-0 text-[clamp(22px,3.6vw,38px)] leading-[1.08] font-semibold tracking-tight text-white drop-shadow-[0_2px_10px_rgba(20,10,5,0.45)]">
            {greeting.headline}
          </h1>
          <p className="mt-1.5 mb-0 text-[14px] sm:text-[16px] font-medium tracking-tight text-white/90 drop-shadow-[0_1px_8px_rgba(20,10,5,0.45)]">
            {greeting.subline}
          </p>
        </div>
      </motion.div>

      {/* Toolbar: Community Dadis / Family Only segmented control + Saved & Search icon buttons */}
      <div className="flex items-center justify-between gap-2.5 mb-4">
        <div
          className="relative inline-flex items-center rounded-full p-1 bg-[#EFE5D4] border border-[#2C1E14]/10 shadow-inner min-w-0 max-w-full"
          role="tablist"
          aria-label="Feed audience"
        >
          {(
            [
              { id: "public", label: "Community Dadis" },
              { id: "family", label: "Family Only" },
            ] as const
          ).map((tab) => {
            const active = !savedOnly && visibility === tab.id;
            return (
              <motion.button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={active}
                whileTap={{ scaleX: 1.06, scaleY: 0.94 }}
                transition={{ type: "spring", stiffness: 480, damping: 30 }}
                className={`relative z-10 inline-flex items-center justify-center rounded-full px-4 py-2 text-[13px] font-semibold whitespace-nowrap transition-colors ${
                  active ? "text-[#2C1E14]" : "text-[#6E5A49] hover:text-[#2C1E14]"
                }`}
                onClick={() => {
                  setSavedOnly(false);
                  if (visibility !== tab.id) {
                    setVisibility(tab.id);
                  }
                }}
              >
                {active && (
                  <motion.span
                    layoutId="feed-visibility-pill"
                    animate={{ scaleX: [1.06, 1], scaleY: [0.94, 1] }}
                    className="absolute inset-0 -z-10 rounded-full bg-[#FFFAF2] shadow-[0_3px_10px_rgba(44,30,20,0.12)]"
                    transition={{ type: "spring", stiffness: 480, damping: 30 }}
                  />
                )}
                {tab.label}
              </motion.button>
            );
          })}
        </div>

        <div className="flex items-center gap-2 shrink-0">
          {/* Compact Saved bookmark icon button beside Search */}
          <motion.button
            type="button"
            whileTap={{ scale: 0.92, scaleX: 1.06, scaleY: 0.94 }}
            transition={{ type: "spring", stiffness: 480, damping: 30 }}
            aria-label="Saved recipes"
            aria-pressed={savedOnly}
            title="Saved recipes"
            onClick={() => setSavedOnly((v) => !v)}
            className={`relative w-10 h-10 shrink-0 rounded-full inline-flex items-center justify-center border transition-colors shadow-[0_2px_8px_rgba(44,30,20,0.05)] ${
              savedOnly
                ? "bg-[#B84E2C] border-[#B84E2C] text-white shadow-[0_6px_16px_rgba(184,78,44,0.28)]"
                : "bg-[#FFFAF2] border-[#2C1E14]/12 text-[#6E5A49] hover:text-[#2C1E14] hover:border-[#2C1E14]/25"
            }`}
          >
            <Bookmark size={16} fill={savedOnly ? "currentColor" : "none"} />
          </motion.button>

          {/* Compact Search toggle (smooth Search <-> X in place) */}
          <motion.button
            type="button"
            whileTap={{ scale: 0.92 }}
            aria-label={searchOpen ? "Close search" : "Search recipes"}
            aria-expanded={searchOpen}
            onClick={() => (searchOpen ? closeSearch() : setSearchOpen(true))}
            className={`w-10 h-10 shrink-0 rounded-full inline-flex items-center justify-center border transition-colors shadow-[0_2px_8px_rgba(44,30,20,0.05)] ${
              searchOpen
                ? "bg-[#2C1E14] border-[#2C1E14] text-[#FFFAF2]"
                : "bg-[#FFFAF2] border-[#2C1E14]/12 text-[#6E5A49] hover:text-[#2C1E14] hover:border-[#2C1E14]/25"
            }`}
          >
            <AnimatePresence mode="wait" initial={false}>
              {searchOpen ? (
                <motion.span
                  key="close"
                  initial={{ rotate: -90, opacity: 0, scale: 0.7 }}
                  animate={{ rotate: 0, opacity: 1, scale: 1 }}
                  exit={{ rotate: 90, opacity: 0, scale: 0.7 }}
                  transition={{ duration: 0.16, ease: [0.22, 1, 0.36, 1] }}
                  className="inline-flex"
                >
                  <X size={16} />
                </motion.span>
              ) : (
                <motion.span
                  key="search"
                  initial={{ rotate: 90, opacity: 0, scale: 0.7 }}
                  animate={{ rotate: 0, opacity: 1, scale: 1 }}
                  exit={{ rotate: -90, opacity: 0, scale: 0.7 }}
                  transition={{ duration: 0.16, ease: [0.22, 1, 0.36, 1] }}
                  className="inline-flex"
                >
                  <Search size={16} />
                </motion.span>
              )}
            </AnimatePresence>
          </motion.button>
        </div>
      </div>

      {/* Smooth vertical collapse/expand Search Input (no diagonal layoutId stretch) */}
      <AnimatePresence initial={false}>
        {searchOpen && (
          <motion.div
            key="search-bar"
            initial={{ height: 0, opacity: 0, marginBottom: 0 }}
            animate={{
              height: "auto",
              opacity: 1,
              marginBottom: 12,
              transition: {
                height: { duration: 0.24, ease: [0.22, 1, 0.36, 1] },
                opacity: { duration: 0.18, delay: 0.04 },
                marginBottom: { duration: 0.24, ease: [0.22, 1, 0.36, 1] },
              },
            }}
            exit={{
              height: 0,
              opacity: 0,
              marginBottom: 0,
              transition: {
                height: { duration: 0.2, ease: [0.4, 0, 1, 1] },
                opacity: { duration: 0.12 },
                marginBottom: { duration: 0.2, ease: [0.4, 0, 1, 1] },
              },
            }}
            className="overflow-hidden"
          >
            <motion.div
              initial={{ y: -6, scale: 0.98 }}
              animate={{ y: 0, scale: 1 }}
              exit={{ y: -6, scale: 0.98 }}
              transition={{ duration: 0.2, ease: [0.22, 1, 0.36, 1] }}
              style={{ transformOrigin: "top right" }}
              className="flex items-center gap-2 rounded-full px-4 py-2.5 bg-[#FFFAF2]/95 backdrop-blur-md border border-[#B84E2C]/30 shadow-[0_6px_18px_rgba(44,30,20,0.07)]"
            >
              <Search size={16} className="text-[#B84E2C] shrink-0" />
              <input
                ref={searchInputRef}
                type="search"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Escape") closeSearch();
                }}
                placeholder="Search dishes, regions, or memories…"
                className="flex-1 bg-transparent border-0 outline-none text-[14px] font-medium text-[#2C1E14] placeholder:text-[#6E5A49]/70"
              />
              {query && (
                <button
                  type="button"
                  aria-label="Clear search"
                  onClick={() => {
                    setQuery("");
                    searchInputRef.current?.focus();
                  }}
                  className="w-7 h-7 rounded-full inline-flex items-center justify-center bg-[#EFE5D4] text-[#6E5A49] hover:text-[#2C1E14]"
                >
                  <X size={14} />
                </button>
              )}
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Circular category chips synced from manifest */}
      <div className="category-rail" aria-label="Filter by dish">
        <button
          type="button"
          className={`category-chip active:scale-[0.95] ${activeDish === "" ? "active" : ""}`}
          onClick={() => setActiveDish("")}
        >
          <span className="category-circle">
            <DynamicSprite category="dadi" name="masala-dabba" size={44} />
          </span>
          All
        </button>
        {categories.map((cat) => {
          const isActive = activeDish === cat.key;
          return (
            <button
              key={cat.key}
              type="button"
              className={`category-chip active:scale-[0.95] ${isActive ? "active" : ""}`}
              onClick={() => setActiveDish(isActive ? "" : cat.key)}
            >
              <span className="category-circle">
                <DynamicSprite category="dishes" name={cat.key} size={46} />
              </span>
              {cat.label}
            </button>
          );
        })}
      </div>

      {/* Skeleton handoff -> Saturated Editorial Recipe Cards */}
      <AnimatePresence mode="wait">
        {!savedOnly && visibility === "family" && !isSigned ? (
          <motion.div
            key="family-auth-gate"
            initial={{ opacity: 0, y: 8 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0 }}
            className="empty-state mt-2"
          >
            <div style={{ display: "grid", placeItems: "center", marginBottom: 10 }}>
              <div className="w-12 h-12 rounded-full bg-[#EFE5D4] text-[#B84E2C] inline-flex items-center justify-center">
                <Lock size={22} />
              </div>
            </div>
            <p className="m-0 mb-1.5 font-semibold text-[#2C1E14]">
              Sign in to view Family Only recipes
            </p>
            <p className="m-0 mb-4 text-[13px] text-[#6E5A49]">
              Private family dishes are hidden while signed out. Sign in to access your kitchen.
            </p>
            <button
              type="button"
              className="pill-btn primary"
              onClick={() => openAuthModal("login")}
            >
              Sign in
            </button>
          </motion.div>
        ) : loading && recipes.length === 0 ? (
          <motion.div
            key="skeletons"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="grid grid-cols-1 md:grid-cols-2 gap-4 mt-2 pb-4"
          >
            <RecipeCardSkeleton />
            <RecipeCardSkeleton />
            <RecipeCardSkeleton />
            <RecipeCardSkeleton />
          </motion.div>
        ) : filtered.length === 0 ? (
          <motion.div
            key="empty"
            initial={{ opacity: 0, y: 8 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0 }}
            className="empty-state mt-2"
          >
            <div style={{ display: "grid", placeItems: "center", marginBottom: 10 }}>
              <DynamicSprite category="dadi" name="simmering-idle" size={76} />
            </div>
            <p className="m-0 mb-3 font-semibold">
              {savedOnly
                ? "No saved recipes yet. Tap the bookmark icon on any card to keep it here."
                : `No matching ${visibility === "family" ? "family" : "community"} recipes yet.`}
            </p>
            {(activeDish || savedOnly || query) && (
              <button
                type="button"
                className="pill-btn secondary"
                onClick={() => {
                  setActiveDish("");
                  setSavedOnly(false);
                  closeSearch();
                }}
              >
                Clear filters
              </button>
            )}
          </motion.div>
        ) : (
          <motion.div
            key="grid"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.22 }}
            className="grid grid-cols-1 md:grid-cols-2 gap-4 mt-2 pb-4"
          >
            {filtered.map((recipe, index) => (
              <RecipeEditorialCard
                key={recipe.recipeId}
                recipe={recipe}
                index={index}
                isSaved={savedIds.includes(recipe.recipeId)}
                velocitySkew={cardVelocitySkew}
                onToggleSave={onToggleSave}
                onOpenRecipe={onOpenRecipe}
                onNotify={onNotify}
              />
            ))}
          </motion.div>
        )}
      </AnimatePresence>
    </section>
  );
}
