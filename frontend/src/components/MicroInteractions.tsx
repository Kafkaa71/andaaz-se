import {
  type ReactNode,
  useEffect,
  useRef,
  useState,
} from "react";
import {
  motion,
  useMotionValue,
  useReducedMotion,
  useSpring,
  useTransform,
} from "motion/react";

function useIsFinePointer(): boolean {
  const [fine, setFine] = useState(false);
  useEffect(() => {
    if (typeof window === "undefined" || !window.matchMedia) return;
    const mq = window.matchMedia("(hover: hover) and (pointer: fine)");
    setFine(mq.matches);
    const handler = (e: MediaQueryListEvent) => setFine(e.matches);
    mq.addEventListener("change", handler);
    return () => mq.removeEventListener("change", handler);
  }, []);
  return fine;
}

/**
 * Subtle magnetic cursor pull (desktop/fine-pointer only).
 */
export function Magnetic({
  children,
  strength = 4,
  className = "",
}: {
  children: ReactNode;
  strength?: number;
  className?: string;
}) {
  const ref = useRef<HTMLDivElement | null>(null);
  const reduced = useReducedMotion();
  const finePointer = useIsFinePointer();
  const rawX = useMotionValue(0);
  const rawY = useMotionValue(0);
  const x = useSpring(rawX, { stiffness: 380, damping: 24, mass: 0.4 });
  const y = useSpring(rawY, { stiffness: 380, damping: 24, mass: 0.4 });

  const active = finePointer && !reduced;

  return (
    <motion.div
      ref={ref}
      style={active ? { x, y } : undefined}
      className={`inline-flex ${className}`}
      onMouseMove={(e) => {
        if (!active || !ref.current) return;
        const rect = ref.current.getBoundingClientRect();
        const cx = rect.left + rect.width / 2;
        const cy = rect.top + rect.height / 2;
        const nx = Math.max(-1, Math.min(1, (e.clientX - cx) / (rect.width / 2)));
        const ny = Math.max(-1, Math.min(1, (e.clientY - cy) / (rect.height / 2)));
        rawX.set(nx * strength);
        rawY.set(ny * strength);
      }}
      onMouseLeave={() => {
        rawX.set(0);
        rawY.set(0);
      }}
    >
      {children}
    </motion.div>
  );
}

/**
 * Press-and-hold confirmation button with radial SVG progress ring (~650ms).
 * Prevents accidental taps on important/destructive actions.
 */
export function HoldToConfirmButton({
  children,
  onConfirm,
  onShortTap,
  holdMs = 650,
  disabled = false,
  className = "",
  ringColor = "currentColor",
  ringSize = 18,
  ariaLabel,
  title,
}: {
  children: ReactNode;
  onConfirm: () => void;
  onShortTap?: () => void;
  holdMs?: number;
  disabled?: boolean;
  className?: string;
  ringColor?: string;
  ringSize?: number;
  ariaLabel?: string;
  title?: string;
}) {
  const [holding, setHolding] = useState(false);
  const [progress, setProgress] = useState(0);
  const rafRef = useRef<number | null>(null);
  const startRef = useRef<number | null>(null);
  const completedRef = useRef(false);

  const radius = (ringSize - 3) / 2;
  const circumference = 2 * Math.PI * radius;

  const stop = (isPointerUp = false) => {
    if (rafRef.current !== null) {
      window.cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
    const wasHolding = holding;
    setHolding(false);
    setProgress(0);
    if (isPointerUp && wasHolding && !completedRef.current) {
      onShortTap?.();
    }
    startRef.current = null;
  };

  useEffect(() => {
    return () => {
      if (rafRef.current !== null) window.cancelAnimationFrame(rafRef.current);
    };
  }, []);

  const begin = () => {
    if (disabled) return;
    completedRef.current = false;
    setHolding(true);
    startRef.current = performance.now();

    const tick = (now: number) => {
      if (startRef.current === null) return;
      const pct = Math.min(1, (now - startRef.current) / holdMs);
      setProgress(pct);
      if (pct >= 1) {
        completedRef.current = true;
        setHolding(false);
        setProgress(0);
        startRef.current = null;
        onConfirm();
        return;
      }
      rafRef.current = window.requestAnimationFrame(tick);
    };
    rafRef.current = window.requestAnimationFrame(tick);
  };

  return (
    <motion.button
      type="button"
      disabled={disabled}
      aria-label={ariaLabel}
      title={title ?? "Hold to confirm"}
      whileTap={disabled ? undefined : { scale: 0.95 }}
      onPointerDown={(e) => {
        e.stopPropagation();
        if (e.button === 0 || e.pointerType !== "mouse") begin();
      }}
      onPointerUp={(e) => {
        e.stopPropagation();
        stop(true);
      }}
      onPointerLeave={() => stop(false)}
      onPointerCancel={() => stop(false)}
      onClick={(e) => {
        // Prevent accidental instant click submission; confirmation fires via hold.
        e.stopPropagation();
        e.preventDefault();
      }}
      onKeyDown={(e) => {
        if ((e.key === " " || e.key === "Enter") && !e.repeat) {
          e.preventDefault();
          begin();
        }
      }}
      onKeyUp={(e) => {
        if (e.key === " " || e.key === "Enter") {
          e.preventDefault();
          stop(true);
        }
      }}
      className={`relative select-none ${className}`}
      style={{ touchAction: "none" }}
    >
      {holding && (
        <svg
          width={ringSize}
          height={ringSize}
          viewBox={`0 0 ${ringSize} ${ringSize}`}
          aria-hidden="true"
          className="shrink-0 -rotate-90"
        >
          <circle
            cx={ringSize / 2}
            cy={ringSize / 2}
            r={radius}
            fill="none"
            stroke={ringColor}
            strokeOpacity={0.25}
            strokeWidth={2.5}
          />
          <circle
            cx={ringSize / 2}
            cy={ringSize / 2}
            r={radius}
            fill="none"
            stroke={ringColor}
            strokeWidth={2.5}
            strokeLinecap="round"
            strokeDasharray={circumference}
            strokeDashoffset={circumference * (1 - progress)}
          />
        </svg>
      )}
      {children}
    </motion.button>
  );
}

/**
 * Warm parchment shimmer skeleton matching the exact rounded-3xl recipe card footprint.
 */
export function RecipeCardSkeleton() {
  return (
    <div
      aria-hidden="true"
      className="relative flex flex-col justify-between overflow-hidden rounded-3xl p-5 min-h-[228px] border border-[#2C1E14]/8 skeleton-shimmer"
    >
      <div className="flex items-center justify-between gap-2 mb-3">
        <div className="h-6 w-28 rounded-full bg-[#2C1E14]/8" />
        <div className="h-9 w-9 rounded-full bg-[#2C1E14]/8" />
      </div>

      <div className="flex items-center justify-between gap-3 flex-1">
        <div className="flex-1 space-y-2.5">
          <div className="h-6 w-3/4 rounded-full bg-[#2C1E14]/10" />
          <div className="h-3.5 w-full rounded-full bg-[#2C1E14]/8" />
          <div className="h-3.5 w-2/3 rounded-full bg-[#2C1E14]/6" />
        </div>
        <div className="w-[104px] h-[104px] rounded-full bg-[#2C1E14]/8 shrink-0" />
      </div>

      <div className="flex items-center justify-between gap-3 mt-4 pt-1">
        <div className="h-4 w-24 rounded-full bg-[#2C1E14]/8" />
        <div className="h-10 w-10 rounded-full bg-[#2C1E14]/10" />
      </div>
    </div>
  );
}

/**
 * Subtle 3D tilt on desktop hover (max ±2.5deg), GPU-composited, keeps pixel sprites sharp.
 */
export function useHoverTilt(maxDeg = 2.5) {
  const reduced = useReducedMotion();
  const finePointer = useIsFinePointer();
  const rawRx = useMotionValue(0);
  const rawRy = useMotionValue(0);
  const rotateX = useSpring(rawRx, { stiffness: 300, damping: 24 });
  const rotateY = useSpring(rawRy, { stiffness: 300, damping: 24 });

  const active = finePointer && !reduced;

  const handlers = active
    ? {
        onMouseMove: (e: React.MouseEvent<HTMLElement>) => {
          const rect = e.currentTarget.getBoundingClientRect();
          const px = (e.clientX - rect.left) / rect.width - 0.5;
          const py = (e.clientY - rect.top) / rect.height - 0.5;
          rawRy.set(px * maxDeg * 2);
          rawRx.set(-py * maxDeg * 2);
        },
        onMouseLeave: () => {
          rawRx.set(0);
          rawRy.set(0);
        },
      }
    : {};

  return {
    style: active ? { rotateX, rotateY, transformPerspective: 900 } : undefined,
    handlers,
  };
}

/**
 * Scroll-velocity subtle skew helper (max ±2deg).
 */
export function useVelocitySkew(
  scrollVelocity: ReturnType<typeof useMotionValue<number>>,
  maxDeg = 1.8
) {
  const reduced = useReducedMotion();
  const smoothVel = useSpring(scrollVelocity, {
    damping: 38,
    stiffness: 320,
    mass: 0.4,
  });
  const skewY = useTransform(smoothVel, [-1800, 0, 1800], [-maxDeg, 0, maxDeg]);
  return reduced ? 0 : skewY;
}
