import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { motion } from "motion/react";
import {
  ChevronLeft,
  ChevronRight,
  List,
  X,
  Volume2,
  VolumeX,
  Heart,
  MessageCircle,
  Send,
  Pencil,
  Trash2,
} from "lucide-react";
import DynamicSprite from "./DynamicSprite";
import { HoldToConfirmButton, Magnetic } from "./MicroInteractions";
import { useAuth } from "../context/AuthContext";
import { resolveStepVisuals } from "../utils/resolveSprites";
import { speakAsDadi, stopDadiVoice } from "../utils/dadiVoice";
import {
  deleteRecipe,
  getRecipeComments,
  postRecipeComment,
  syncEchoStep,
  toggleRecipeReaction,
  updateRecipe,
  type RecipeComment,
} from "../services/recipes";
import type { Recipe, RecipeVisibility } from "../types/recipe";

interface RecipeCarouselProps {
  recipe: Recipe;
  onBack: () => void;
  onNotify: (msg: string) => void;
  onRecipeUpdated?: (recipe: Recipe) => void;
  onRecipeDeleted?: (id: string) => void;
  token?: string;
}

export default function RecipeCarousel({
  recipe,
  onBack,
  onNotify,
  onRecipeUpdated,
  onRecipeDeleted,
  token,
}: RecipeCarouselProps) {
  const { user, signed, openAuthModal } = useAuth();
  const [stepIdx, setStepIdx] = useState(0);
  const [sheet, setSheet] = useState<"all" | "echo" | "edit" | null>(null);
  const [echoLinked, setEchoLinked] = useState(false);
  const [echoSyncing, setEchoSyncing] = useState(false);
  const [speaking, setSpeaking] = useState(false);
  const [readingAll, setReadingAll] = useState(false);
  const [comments, setComments] = useState<RecipeComment[]>([]);
  const [commentText, setCommentText] = useState("");
  const [postingComment, setPostingComment] = useState(false);
  const [likes, setLikes] = useState(recipe.likeCount ?? 0);
  const [liked, setLiked] = useState(Boolean(recipe.likedByMe ?? recipe.isLiked));
  const [editTitle, setEditTitle] = useState(recipe.title);
  const [editMemory, setEditMemory] = useState(recipe.memory || "");
  const [editVisibility, setEditVisibility] = useState<RecipeVisibility>(recipe.visibility);
  const [savingEdit, setSavingEdit] = useState(false);

  const isOwner = Boolean(signed && user && recipe.authorId && recipe.authorId === user.id);
  const creatorLabel = recipe.authorName || recipe.author || null;
  const displayState =
    recipe.authorState !== undefined ? recipe.authorState : recipe.region || null;

  useEffect(() => {
    setLikes(recipe.likeCount ?? 0);
    setLiked(Boolean(recipe.likedByMe ?? recipe.isLiked));
  }, [recipe.recipeId, recipe.likeCount, recipe.likedByMe, recipe.isLiked]);

  useEffect(() => {
    let active = true;
    getRecipeComments(recipe.recipeId).then((data) => {
      if (active) {
        setComments(data.comments);
        setLikes(data.likes);
        setLiked(Boolean(data.likedByMe ?? data.isLiked ?? data.liked));
      }
    });
    return () => {
      active = false;
    };
  }, [recipe.recipeId, user?.id]);

  async function handleLike() {
    if (!signed) {
      openAuthModal("login");
      return;
    }
    const prevLiked = liked;
    const prevLikes = likes;
    const nextLiked = !prevLiked;
    // Optimistic update with safe rollback on error.
    setLiked(nextLiked);
    setLikes(Math.max(0, prevLikes + (nextLiked ? 1 : -1)));
    try {
      const res = await toggleRecipeReaction(recipe.recipeId, nextLiked);
      setLiked(Boolean(res.likedByMe ?? res.isLiked ?? res.liked));
      setLikes(res.likes);
    } catch (err) {
      setLiked(prevLiked);
      setLikes(prevLikes);
      onNotify(err instanceof Error ? err.message : "Please sign in first.");
    }
  }

  async function handleSaveEdit(e: React.FormEvent) {
    e.preventDefault();
    if (!editTitle.trim()) return;
    setSavingEdit(true);
    try {
      const updated = await updateRecipe(recipe.recipeId, {
        title: editTitle.trim(),
        memory: editMemory.trim(),
        visibility: editVisibility,
      });
      onRecipeUpdated?.(updated);
      setSheet(null);
      onNotify("Recipe updated.");
    } catch (err) {
      onNotify(err instanceof Error ? err.message : "Could not update recipe.");
    } finally {
      setSavingEdit(false);
    }
  }

  async function handleDeleteRecipe() {
    try {
      await deleteRecipe(recipe.recipeId);
      onRecipeDeleted?.(recipe.recipeId);
      onNotify(`Deleted "${recipe.title}".`);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : "Could not delete recipe.");
    }
  }

  async function handleCommentSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!signed) {
      openAuthModal("login");
      return;
    }
    const text = commentText.trim();
    if (!text) return;
    setPostingComment(true);
    try {
      const created = await postRecipeComment(recipe.recipeId, text);
      setComments((prev) => [...prev, created]);
      setCommentText("");
      onNotify("Kitchen note posted.");
    } catch (err) {
      onNotify(err instanceof Error ? err.message : "Could not post comment.");
    } finally {
      setPostingComment(false);
    }
  }

  const containerRef = useRef<HTMLElement | null>(null);
  const stepCardRef = useRef<HTMLDivElement | null>(null);
  const sheetRef = useRef<HTMLDivElement | null>(null);
  const pointerStart = useRef<number | null>(null);

  const steps = recipe.steps;
  const step = steps[stepIdx] ?? steps[0];
  const visuals = resolveStepVisuals(step);

  // Immediately reset scroll position & step index when opening a recipe.
  useLayoutEffect(() => {
    if ("scrollRestoration" in window.history) {
      window.history.scrollRestoration = "manual";
    }
    setStepIdx(0);
    setSheet(null);
    setSpeaking(false);
    setReadingAll(false);
    stopDadiVoice();

    const resetAll = () => {
      window.scrollTo?.({ top: 0, left: 0, behavior: "instant" });
      document.documentElement.scrollTop = 0;
      document.body.scrollTop = 0;
      containerRef.current?.scrollTo?.({ top: 0, left: 0, behavior: "instant" });
      stepCardRef.current?.scrollTo?.({ top: 0, left: 0, behavior: "instant" });
    };

    resetAll();
    const raf = window.requestAnimationFrame(resetAll);
    return () => {
      window.cancelAnimationFrame(raf);
      stopDadiVoice();
    };
  }, [recipe.recipeId]);

  // Reset vertical scroll of step card & outer viewport when switching steps.
  useLayoutEffect(() => {
    stepCardRef.current?.scrollTo?.({ top: 0, left: 0, behavior: "instant" });
    containerRef.current?.scrollTo?.({ top: 0, left: 0, behavior: "instant" });
    window.scrollTo?.({ top: 0, left: 0, behavior: "instant" });
  }, [stepIdx]);

  // Reset Read All sheet scroll when opened.
  useLayoutEffect(() => {
    if (sheet) {
      sheetRef.current?.scrollTo?.({ top: 0, left: 0, behavior: "instant" });
    }
  }, [sheet]);

  // Keyboard navigation.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (sheet) {
        if (e.key === "Escape") setSheet(null);
        return;
      }
      if (e.key === "ArrowRight") goToStep(stepIdx + 1);
      if (e.key === "ArrowLeft") goToStep(stepIdx - 1);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [sheet, stepIdx, steps.length]);

  // Dadi female elder voice narration for single step.
  useEffect(() => {
    if (!speaking || readingAll) return;
    return speakAsDadi(
      `Step ${step.stepNumber}. ${step.title}. ${step.dadiTip}`,
      {
        voiceProfile: "dadi-elder-female",
        onEnd: () => setSpeaking(false),
        onError: () => setSpeaking(false),
      }
    );
  }, [speaking, readingAll, step]);

  // Dadi female elder voice narration for "Read All".
  useEffect(() => {
    if (!readingAll) return;
    const fullText = [
      `${recipe.title}.`,
      ...steps.map(
        (s) => `Step ${s.stepNumber}. ${s.title}. ${s.dadiTip}`
      ),
    ].join(" ");
    return speakAsDadi(fullText, {
      voiceProfile: "dadi-elder-female",
      onEnd: () => setReadingAll(false),
      onError: () => setReadingAll(false),
    });
  }, [readingAll, recipe.title, steps]);

  // Guarantee speech stops on unmount.
  useEffect(() => {
    return () => {
      stopDadiVoice();
    };
  }, []);

  async function goToStep(next: number) {
    const clamped = Math.max(0, Math.min(steps.length - 1, next));
    setStepIdx(clamped);
    if (readingAll) {
      setReadingAll(false);
      stopDadiVoice();
    }
    if (echoLinked) {
      await syncEchoStep(recipe.recipeId, steps[clamped].stepNumber, "jump", token);
    }
  }

  function toggleStepVoice() {
    if (readingAll) {
      setReadingAll(false);
    }
    if (speaking) {
      setSpeaking(false);
      stopDadiVoice();
    } else {
      setSpeaking(true);
    }
  }

  function toggleReadAllVoice() {
    if (speaking) {
      setSpeaking(false);
    }
    if (readingAll) {
      setReadingAll(false);
      stopDadiVoice();
    } else {
      setReadingAll(true);
    }
  }

  function handleBack() {
    setSpeaking(false);
    setReadingAll(false);
    stopDadiVoice();
    onBack();
  }

  async function handleEchoToggle() {
    if (!signed) {
      setSheet(null);
      openAuthModal("login");
      return;
    }
    const nextLinked = !echoLinked;
    setEchoSyncing(true);
    const res = await syncEchoStep(
      recipe.recipeId,
      step.stepNumber,
      nextLinked ? "link" : "unlink",
      token
    );
    window.setTimeout(() => {
      setEchoSyncing(false);
      setEchoLinked(nextLinked);
      onNotify(
        nextLinked
          ? res.ok
            ? `Synced Step ${step.stepNumber} to your Echo Dot.`
            : `Ready for Echo Dot · Step ${step.stepNumber} queued locally.`
          : "Disconnected from Echo Dot."
      );
    }, 450);
  }

  return (
    <section
      ref={containerRef}
      className="carousel-shell"
      aria-label={recipe.title}
    >
      <div className="carousel-top">
        <motion.button whileTap={{ scale: 0.94 }} className="ghost-pill" onClick={handleBack}>
          <ChevronLeft size={16} /> Home
        </motion.button>

        <div className="carousel-title-block">
          <small>
            Step {stepIdx + 1} of {steps.length}
          </small>
          <motion.h1 layoutId={`recipe-title-${recipe.recipeId}`}>{recipe.title}</motion.h1>
          {(creatorLabel || displayState) && (
            <p className="m-0 mt-0.5 text-[12px] font-medium text-[#6E5A49] leading-tight">
              {creatorLabel ? `by ${creatorLabel}` : ""}
              {creatorLabel && displayState ? ` · ${displayState}` : displayState || ""}
            </p>
          )}
        </div>

        <motion.button
          whileTap={{ scale: 0.94 }}
          className="ghost-pill"
          aria-label={speaking ? "Stop reading aloud" : "Read step aloud"}
          onClick={toggleStepVoice}
        >
          {speaking || readingAll ? <Volume2 size={16} /> : <VolumeX size={16} />}
        </motion.button>
      </div>

      {/* Shared-element hero dish preview bridging from the feed card */}
      {recipe.dishKey && recipe.dishKey !== "generic" && (
        <motion.div
          layoutId={`dish-sprite-${recipe.recipeId}`}
          className="flex justify-center -mb-2"
        >
          <DynamicSprite
            category="dishes"
            name={recipe.dishKey}
            size={64}
            alt={recipe.title}
            className="drop-shadow-[0_6px_10px_rgba(24,14,8,0.18)]"
          />
        </motion.div>
      )}

      {/* Progress dots */}
      <div className="progress-dots" role="tablist" aria-label="Recipe steps">
        {steps.map((s, idx) => (
          <button
            key={s.stepNumber}
            className={`progress-dot ${idx === stepIdx ? "active" : idx < stepIdx ? "done" : ""}`}
            aria-label={`Step ${s.stepNumber}: ${s.title}`}
            onClick={() => goToStep(idx)}
          />
        ))}
      </div>

      {/* Swipeable Step Card */}
      <motion.div
        ref={stepCardRef}
        key={step.stepNumber}
        className="step-card"
        initial={{ opacity: 0.4, x: 24 }}
        animate={{ opacity: 1, x: 0 }}
        transition={{ type: "spring", stiffness: 320, damping: 28 }}
        onPointerDown={(e) => {
          pointerStart.current = e.clientX;
        }}
        onPointerUp={(e) => {
          if (pointerStart.current === null) return;
          const delta = e.clientX - pointerStart.current;
          pointerStart.current = null;
          if (delta < -50) goToStep(stepIdx + 1);
          if (delta > 50) goToStep(stepIdx - 1);
        }}
      >
        <div className="step-stage">
          <div className="step-stage-badges">
            {visuals.flame ? (
              <span className="cue-pill">
                <DynamicSprite category="ui" name={visuals.flame} size={18} />
                {step.heat === "high" ? "High flame" : "Low flame"}
              </span>
            ) : (
              <span />
            )}
            <span className="cue-pill" style={{ textTransform: "capitalize" }}>
              {step.source}
            </span>
          </div>

          <DynamicSprite
            category="dadi"
            name={visuals.dadi.loop ?? visuals.dadi.pose ?? "simmering-idle"}
            size={132}
            alt={`Dadi doing ${step.action}`}
          />
        </div>

        <div className="step-heading">
          <h2>{step.title}</h2>
        </div>

        <p className="dadi-tip">{step.dadiTip}</p>

        {visuals.ingredients.length > 0 && (
          <>
            <p className="visual-row-label">Ingredients &amp; Andaaz</p>
            <div className="visual-row">
              {visuals.ingredients.map((ing) => (
                <span key={`${ing.label}-${ing.cue ?? ""}`} className="visual-chip">
                  {ing.spiceSprite && (
                    <DynamicSprite category="spices" name={ing.spiceSprite} size={22} />
                  )}
                  <span>{ing.label}</span>
                  {ing.cue && <small>{ing.cue}</small>}
                  {ing.gestureSprite && (
                    <DynamicSprite category="dadi" name={ing.gestureSprite} size={22} />
                  )}
                </span>
              ))}
            </div>
          </>
        )}

        {visuals.ware.length > 0 && (
          <>
            <p className="visual-row-label">Kitchenware</p>
            <div className="visual-row">
              {visuals.ware.map((wareKey) => (
                <span key={wareKey} className="visual-chip">
                  <DynamicSprite category="kitchenware" name={wareKey} size={24} />
                  <span>{wareKey.replace(/-/g, " ")}</span>
                </span>
              ))}
            </div>
          </>
        )}
      </motion.div>

      {/* Step navigation */}
      <div className="carousel-controls">
        <button
          className="pill-btn secondary"
          disabled={stepIdx === 0}
          onClick={() => goToStep(stepIdx - 1)}
        >
          <ChevronLeft size={16} /> Back
        </button>

        {stepIdx < steps.length - 1 ? (
          <button className="pill-btn primary" onClick={() => goToStep(stepIdx + 1)}>
            Next Step <ChevronRight size={16} />
          </button>
        ) : (
          <button className="pill-btn sage" onClick={handleBack}>
            Finished Cooking
          </button>
        )}
      </div>

      {/* Required pill actions: Read All, Like & Magnetic Send to Echo */}
      <div className="carousel-actions">
        <motion.button whileTap={{ scale: 0.95 }} className="pill-btn secondary" onClick={() => setSheet("all")}>
          <List size={16} /> Read All
        </motion.button>
        <motion.button
          whileTap={{ scale: 0.95 }}
          className={`pill-btn ${liked ? "primary" : "secondary"}`}
          onClick={handleLike}
          aria-pressed={liked}
          aria-label="Like recipe"
        >
          <Heart size={16} fill={liked ? "currentColor" : "none"} />
          {likes > 0 ? likes : "Like"}
        </motion.button>
        <Magnetic strength={4}>
          <motion.button whileTap={{ scale: 0.95 }} className="pill-btn secondary" onClick={() => setSheet("echo")}>
            <DynamicSprite category="ui" name="alexa-dot" size={20} />
            {echoLinked ? "Echo Connected" : "Send to Echo"}
          </motion.button>
        </Magnetic>
        {isOwner && (
          <>
            <motion.button
              whileTap={{ scale: 0.95 }}
              className="pill-btn secondary"
              onClick={() => {
                setEditTitle(recipe.title);
                setEditMemory(recipe.memory || "");
                setEditVisibility(recipe.visibility);
                setSheet("edit");
              }}
              aria-label="Edit recipe"
            >
              <Pencil size={15} /> Edit
            </motion.button>
            <HoldToConfirmButton
              onConfirm={handleDeleteRecipe}
              onShortTap={() => onNotify("Hold briefly to delete this recipe.")}
              holdMs={650}
              ringSize={18}
              ariaLabel="Hold to delete recipe"
              className="pill-btn secondary text-[#B84E2C]"
            >
              <Trash2 size={15} />
              <span>Delete</span>
            </HoldToConfirmButton>
          </>
        )}
      </div>

      {/* Public Comments / Auth-gated Comment Composer */}
      <section className="mt-2 rounded-3xl bg-[#FFFAF2] border border-[#2C1E14]/12 p-5 shadow-[0_8px_24px_rgba(44,30,20,0.06)]">
        <h3 className="m-0 mb-3 flex items-center gap-2 text-[16px] font-bold tracking-tight">
          <MessageCircle size={17} className="text-[#B84E2C]" />
          Kitchen notes {comments.length > 0 && `(${comments.length})`}
        </h3>

        {comments.length > 0 ? (
          <div className="flex flex-col gap-2.5 mb-4">
            {comments.map((c) => (
              <div
                key={c.id}
                className="rounded-2xl bg-[#FAF3E6] px-3.5 py-2.5 text-[13px] leading-relaxed"
              >
                <strong className="text-[#2C1E14]">{c.authorName}</strong>{" "}
                <span className="text-[#5C4636]">{c.text}</span>
              </div>
            ))}
          </div>
        ) : (
          <p className="m-0 mb-4 text-[13px] text-[#6E5A49]">
            No notes yet. Be the first to share a tip!
          </p>
        )}

        {signed ? (
          <form onSubmit={handleCommentSubmit} className="flex items-center gap-2">
            <input
              value={commentText}
              onChange={(e) => setCommentText(e.target.value)}
              placeholder="Add a kitchen note or tip…"
              maxLength={500}
              className="flex-1 rounded-full border border-[#2C1E14]/14 bg-[#FAF3E6] px-4 py-2.5 text-[13px] font-medium outline-none focus:border-[#B84E2C]"
            />
            <button
              type="submit"
              disabled={postingComment || !commentText.trim()}
              aria-label="Post comment"
              className="pill-btn primary h-10 px-4 shrink-0"
            >
              <Send size={14} />
            </button>
          </form>
        ) : (
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl bg-[#EFE5D4]/75 px-4 py-3 text-[13px] text-[#5C4636]">
            <span>Sign in to leave a kitchen note or react to this recipe.</span>
            <button
              type="button"
              className="pill-btn primary py-2 px-4 text-[13px]"
              onClick={() => openAuthModal("login")}
            >
              Sign in
            </button>
          </div>
        )}
      </section>

      {/* Read All Sheet */}
      {sheet === "all" && (
        <div className="sheet-backdrop" onClick={() => setSheet(null)}>
          <motion.div
            ref={sheetRef}
            className="sheet-card"
            initial={{ y: 24, opacity: 0 }}
            animate={{ y: 0, opacity: 1 }}
            onClick={(e) => e.stopPropagation()}
          >
            <div className="sheet-header">
              <h3>All Steps</h3>
              <div className="flex items-center gap-2">
                <button
                  className="ghost-pill"
                  onClick={toggleReadAllVoice}
                  aria-label={readingAll ? "Stop reading all steps" : "Read all steps as Dadi"}
                >
                  {readingAll ? <Volume2 size={15} /> : <VolumeX size={15} />}
                  {readingAll ? "Stop" : "Listen"}
                </button>
                <button className="ghost-pill" onClick={() => setSheet(null)}>
                  <X size={15} />
                </button>
              </div>
            </div>
            <div className="sheet-step-list">
              {steps.map((s, idx) => (
                <button
                  key={s.stepNumber}
                  className={`sheet-step-btn ${idx === stepIdx ? "active" : ""}`}
                  onClick={() => {
                    goToStep(idx);
                    setSheet(null);
                  }}
                >
                  <strong style={{ fontSize: 14 }}>
                    {s.stepNumber}. {s.title}
                  </strong>
                  <span style={{ fontSize: 13, color: "var(--muted)" }}>{s.dadiTip}</span>
                </button>
              ))}
            </div>
          </motion.div>
        </div>
      )}

      {/* Edit Recipe Sheet (owner only) */}
      {sheet === "edit" && (
        <div className="sheet-backdrop" onClick={() => setSheet(null)}>
          <motion.div
            className="sheet-card"
            initial={{ y: 24, opacity: 0 }}
            animate={{ y: 0, opacity: 1 }}
            onClick={(e) => e.stopPropagation()}
          >
            <div className="sheet-header">
              <h3>Edit Recipe</h3>
              <button className="ghost-pill" onClick={() => setSheet(null)}>
                <X size={15} />
              </button>
            </div>
            <form onSubmit={handleSaveEdit} className="flex flex-col gap-3">
              <label className="field">
                Title
                <input
                  required
                  value={editTitle}
                  onChange={(e) => setEditTitle(e.target.value)}
                  maxLength={100}
                />
              </label>
              <label className="field">
                Description
                <textarea
                  rows={3}
                  value={editMemory}
                  onChange={(e) => setEditMemory(e.target.value)}
                  maxLength={600}
                />
              </label>
              <label className="field">
                Visibility
                <select
                  value={editVisibility}
                  onChange={(e) => setEditVisibility(e.target.value as RecipeVisibility)}
                  className="w-full rounded-2xl border border-[#2C1E14]/14 bg-[#FFFAF2] px-3.5 py-2.5 text-[14px] font-medium outline-none focus:border-[#B84E2C]"
                >
                  <option value="family">Private · Family Only</option>
                  <option value="public">Public · Community</option>
                </select>
              </label>
              <button type="submit" disabled={savingEdit} className="pill-btn primary w-full h-11">
                {savingEdit ? "Saving…" : "Save Changes"}
              </button>
            </form>
          </motion.div>
        </div>
      )}

      {/* Send to Echo Sheet */}
      {sheet === "echo" && (
        <div className="sheet-backdrop" onClick={() => setSheet(null)}>
          <motion.div
            className="sheet-card"
            style={{ textAlign: "center" }}
            initial={{ y: 24, opacity: 0 }}
            animate={{ y: 0, opacity: 1 }}
            onClick={(e) => e.stopPropagation()}
          >
            <div className="sheet-header">
              <h3>Alexa / Echo Dot</h3>
              <button className="ghost-pill" onClick={() => setSheet(null)}>
                <X size={15} />
              </button>
            </div>
            <div style={{ display: "flex", justifyContent: "center", alignItems: "center", gap: 14, margin: "8px 0 14px" }}>
              <DynamicSprite category="dadi" name="listening" size={88} />
              <DynamicSprite category="ui" name="alexa-dot" size={52} />
            </div>
            <p style={{ fontSize: 14, color: "var(--muted)", margin: "0 0 16px", lineHeight: 1.5 }}>
              Say <strong>“Alexa, open Recipe Deck”</strong> or{" "}
              <strong>“Jump to step {step.stepNumber}”</strong> to keep voice and screen aligned.
            </p>
            {echoSyncing ? (
              <motion.div
                layout
                role="status"
                className="relative overflow-hidden rounded-full bg-[#B84E2C] text-white h-12 flex items-center justify-center gap-2.5 px-5 font-semibold text-[14px]"
              >
                <DynamicSprite category="ui" name="pot-loader" size={22} />
                <span>{echoLinked ? "Disconnecting…" : `Syncing Step ${step.stepNumber} to Echo…`}</span>
              </motion.div>
            ) : echoLinked ? (
              <HoldToConfirmButton
                onConfirm={handleEchoToggle}
                onShortTap={() => onNotify("Hold briefly to disconnect Echo Dot.")}
                holdMs={650}
                ringSize={20}
                ariaLabel="Hold to disconnect Echo Dot"
                className="pill-btn secondary w-full h-12"
              >
                <span>Hold to Disconnect Echo Dot</span>
              </HoldToConfirmButton>
            ) : (
              <HoldToConfirmButton
                onConfirm={handleEchoToggle}
                onShortTap={() => onNotify("Hold briefly to sync this recipe to Echo Dot.")}
                holdMs={650}
                ringColor="#FFFFFF"
                ringSize={20}
                ariaLabel="Hold to sync recipe to Echo Dot"
                className="pill-btn primary w-full h-12"
              >
                <span>Hold to Sync to Echo</span>
              </HoldToConfirmButton>
            )}
          </motion.div>
        </div>
      )}
    </section>
  );
}
