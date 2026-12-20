import { useEffect, useRef, useState } from "react";
import { motion } from "motion/react";
import { UploadCloud, Lock, Globe2 } from "lucide-react";
import DynamicSprite from "./DynamicSprite";
import { HoldToConfirmButton } from "./MicroInteractions";
import { useAuth } from "../context/AuthContext";
import { jobMessage, requestJob, submitVideo } from "../services/jobs";
import { DuplicateRecipeError, publishRecipeFromJob } from "../services/recipes";
import type { Recipe, RecipeVisibility } from "../types/recipe";

const ALLOWED_TYPES = [
  "video/mp4",
  "video/webm",
  "video/quicktime",
  "audio/mp4",
  "audio/x-m4a",
];

interface UploadViewProps {
  health: {
    mode?: string;
    accounts?: boolean;
    maxBytes?: number;
    language?: string;
  } | null;
  token: string;
  onTokenChange: (t: string) => void;
  onRecipeAdded: (recipe: Recipe) => void;
  onNotify: (msg: string) => void;
}

export default function UploadView({
  health,
  token,
  onRecipeAdded,
  onNotify,
}: UploadViewProps) {
  const { signed, openAuthModal } = useAuth();
  const playerRef = useRef<HTMLVideoElement | null>(null);
  const abortRef = useRef<AbortController | null>(null);

  const [visibility, setVisibility] = useState<RecipeVisibility>("family");
  const [clip, setClip] = useState<{ name: string; file: File; url: string } | null>(null);
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [processing, setProcessing] = useState(false);
  const [uploadProgress, setUploadProgress] = useState(0);

  const language: "hi-IN" | "en-IN" =
    health?.language === "en-IN" ? "en-IN" : "hi-IN";
  const authToken = health?.accounts || signed ? "session" : token.trim();

  useEffect(() => {
    return () => {
      abortRef.current?.abort();
      if (clip) URL.revokeObjectURL(clip.url);
    };
  }, [clip]);

  function handleFile(file: File | undefined) {
    if (!file || processing) return;
    if (!ALLOWED_TYPES.includes(file.type) || !file.size) {
      onNotify("Please choose an MP4, WebM, MOV, or M4A clip.");
      return;
    }
    const maxBytes = health?.maxBytes ?? 100 * 1024 * 1024;
    if (file.size > maxBytes) {
      onNotify("That clip is a little too large. Try a shorter video.");
      return;
    }
    const normalized = file.type.startsWith("audio/")
      ? new File([file], file.name, { type: "video/mp4" })
      : file;
    setClip({
      name: normalized.name,
      file: normalized,
      url: URL.createObjectURL(normalized),
    });
  }

  async function submitRecipe() {
    if (!clip) {
      onNotify("Choose a cooking clip first.");
      return;
    }

    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;

    setProcessing(true);
    setUploadProgress(15);

    try {
      const submitted = await submitVideo(
        authToken,
        clip.file,
        language,
        (msg: string) => {
          const match = msg.match(/(\d+)%/);
          if (match) {
            const pct = Number(match[1]);
            setUploadProgress(Math.min(48, Math.max(15, Math.round(pct * 0.48))));
          }
        },
        controller.signal
      );

      let job = submitted;
      setUploadProgress(56);

      const started = Date.now();
      while (["UPLOADING", "UPLOADED", "TRANSCRIBING", "EXTRACTING"].includes(job.status)) {
        if (Date.now() - started > 10 * 60 * 1000) {
          throw new Error("TIMEOUT");
        }
        await new Promise((r) => window.setTimeout(r, 4000));
        job = await requestJob(authToken, `/${job.id}`, "GET", undefined, controller.signal);
        if (job.status === "FAILED") {
          const failed = new Error(job.errorMessage || job.error || "FAILED") as Error & {
            code?: string;
          };
          failed.code = job.error;
          throw failed;
        }
        setUploadProgress((p) => Math.min(78, p + 4));
      }

      setUploadProgress(86);
      const recipe = await publishRecipeFromJob(
        job.id,
        {
          // Preserve user-entered values; send undefined so AI fills any blank fields.
          title: title.trim() || undefined,
          memory: description.trim() || undefined,
          visibility,
        },
        authToken
      );

      setUploadProgress(100);
      onRecipeAdded(recipe);
      onNotify(
        visibility === "family"
          ? `Saved "${recipe.title}" to Family Only.`
          : `Shared "${recipe.title}" to Community.`
      );
      setTitle("");
      setDescription("");
      setClip(null);
    } catch (err: unknown) {
      if ((err as { name?: string })?.name === "AbortError") return;
      if (err instanceof DuplicateRecipeError) {
        onNotify("Already in your collection.");
        if (err.recipe) {
          onRecipeAdded(err.recipe);
        }
        return;
      }
      const fallback = "Couldn't upload your clip right now. Please try again shortly.";
      const e = err as {
        message?: string;
        code?: string;
        response?: { data?: { error?: string; message?: string } };
      };
      const apiData = e?.response?.data;
      const serverCode = apiData?.error || e?.code;
      const serverMessage =
        typeof apiData?.message === "string" && apiData.message.trim()
          ? apiData.message.trim()
          : typeof e?.message === "string" &&
              e.message.trim() &&
              e.message !== "FAILED" &&
              e.message !== "TIMEOUT" &&
              !/^Request failed with status code \d+$/.test(e.message)
            ? e.message.trim()
            : "";

      if (serverMessage) {
        onNotify(
          serverCode && !serverMessage.includes(serverCode)
            ? `${serverMessage} (${serverCode})`
            : serverMessage
        );
      } else if (serverCode) {
        const mapped = jobMessage(err);
        onNotify(
          mapped.startsWith("Could not complete this operation.")
            ? `${fallback} (${serverCode})`
            : `${mapped} (${serverCode})`
        );
      } else if (e?.message === "TIMEOUT") {
        onNotify("Processing took too long. Please try again shortly. (TIMEOUT)");
      } else {
        onNotify(fallback);
      }
    } finally {
      setProcessing(false);
      setUploadProgress(0);
    }
  }

  function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (visibility === "public") {
      onNotify("Hold briefly to share to Community.");
      return;
    }
    void submitRecipe();
  }

  if (!signed) {
    return (
      <section className="upload-card items-center text-center py-10" aria-label="Family Upload">
        <DynamicSprite category="dadi" name="greeting" size={112} alt="Dadi welcoming you" />
        <div className="upload-header">
          <h1>Sign in to upload</h1>
          <p>
            Anyone can browse recipes freely. Sign in to share a cooking clip with your
            family or the community.
          </p>
        </div>
        <div className="flex flex-wrap justify-center gap-2.5">
          <button
            type="button"
            className="pill-btn primary"
            onClick={() => openAuthModal("login")}
          >
            Sign in
          </button>
          <button
            type="button"
            className="pill-btn secondary"
            onClick={() => openAuthModal("signup")}
          >
            Create account
          </button>
        </div>
      </section>
    );
  }

  return (
    <section className="upload-card" aria-label="Family Upload">
      <div className="upload-header">
        <h1>Family Upload</h1>
        <p>
          Share a cooking clip with Dadi. Keep it private to your family or share with the
          community.
        </p>
      </div>

      {/* Private vs Public sliding toggle */}
      <div
        className="relative flex w-full items-center rounded-full p-1 bg-[#EFE5D4] border border-[#2C1E14]/10 shadow-inner"
        role="tablist"
        aria-label="Recipe visibility"
      >
        {(
          [
            { id: "family", label: "Private", sub: "Family Only", Icon: Lock },
            { id: "public", label: "Public", sub: "Community", Icon: Globe2 },
          ] as const
        ).map(({ id, label, sub, Icon }) => {
          const active = visibility === id;
          return (
            <motion.button
              key={id}
              type="button"
              role="tab"
              aria-selected={active}
              whileTap={{ scaleX: 1.06, scaleY: 0.94 }}
              transition={{ type: "spring", stiffness: 480, damping: 30 }}
              className={`relative z-10 flex-1 inline-flex items-center justify-center gap-1.5 rounded-full px-3 py-2.5 text-[13px] font-semibold whitespace-nowrap transition-colors ${
                active ? "text-[#2C1E14]" : "text-[#6E5A49] hover:text-[#2C1E14]"
              }`}
              onClick={() => setVisibility(id)}
            >
              {active && (
                <motion.span
                  layoutId="upload-visibility-pill"
                  animate={{ scaleX: [1.06, 1], scaleY: [0.94, 1] }}
                  className="absolute inset-0 -z-10 rounded-full bg-[#FFFAF2] shadow-[0_3px_10px_rgba(44,30,20,0.12)]"
                  transition={{ type: "spring", stiffness: 480, damping: 30 }}
                />
              )}
              <Icon size={14} className="shrink-0" />
              <span className="whitespace-nowrap">{label}</span>
              <span className="hidden sm:inline text-[12px] opacity-65 whitespace-nowrap">
                · {sub}
              </span>
            </motion.button>
          );
        })}
      </div>

      {/* Video dropzone */}
      <label
        className="dropzone"
        onDragOver={(e) => e.preventDefault()}
        onDrop={(e) => {
          e.preventDefault();
          handleFile(e.dataTransfer.files[0]);
        }}
      >
        <UploadCloud size={28} color="var(--terracotta)" />
        <strong style={{ fontSize: 15 }}>
          {clip ? clip.name : "Drop a cooking video or tap to browse"}
        </strong>
        <span style={{ fontSize: 12, color: "var(--muted)" }}>
          MP4, WebM, MOV, or M4A
        </span>
        <input
          type="file"
          className="sr-only"
          accept={ALLOWED_TYPES.join(",")}
          disabled={processing}
          onChange={(e) => {
            handleFile(e.target.files?.[0]);
            e.target.value = "";
          }}
        />
      </label>

      {clip && (
        <video
          ref={playerRef}
          src={clip.url}
          controls
          playsInline
          preload="metadata"
          style={{ width: "100%", maxHeight: 280, borderRadius: 18, background: "#1b140f" }}
        />
      )}

      <form onSubmit={handleSubmit} className="flex flex-col gap-3.5">
        <label className="field">
          Dish name (optional)
          <input
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            placeholder="AI will detect this if left blank"
            maxLength={100}
            disabled={processing}
          />
        </label>

        <label className="field">
          Description (optional)
          <textarea
            rows={2}
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            placeholder="AI will write a Dadi-style description if left blank"
            maxLength={400}
            disabled={processing}
          />
        </label>

        {processing ? (
          <motion.div
            layout
            role="status"
            className="relative overflow-hidden rounded-full bg-[#EFE5D4] h-12 flex items-center justify-center gap-2.5 px-5"
          >
            <motion.div
              className="absolute inset-y-0 left-0 bg-[#B84E2C]"
              initial={{ width: "12%" }}
              animate={{ width: `${Math.max(12, uploadProgress)}%` }}
              transition={{ duration: 0.3, ease: "easeOut" }}
            />
            <span className="relative z-10 inline-flex items-center gap-2 text-[14px] font-semibold text-white drop-shadow-sm">
              <DynamicSprite category="ui" name="pot-loader" size={24} />
              Dadi is reading your clip...
            </span>
          </motion.div>
        ) : visibility === "public" ? (
          <HoldToConfirmButton
            onConfirm={() => void submitRecipe()}
            onShortTap={() => onNotify("Hold briefly to share to Community.")}
            holdMs={650}
            ringColor="#FFFFFF"
            ringSize={20}
            ariaLabel="Hold to share to Community"
            title="Hold to share to Community"
            className="pill-btn primary w-full h-12"
          >
            <span>Share to Community</span>
          </HoldToConfirmButton>
        ) : (
          <motion.button
            whileTap={{ scale: 0.97 }}
            className="pill-btn primary w-full h-12"
            type="submit"
          >
            Save to Family
          </motion.button>
        )}
      </form>
    </section>
  );
}
