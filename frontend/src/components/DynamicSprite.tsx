import { useEffect, useState } from "react";
import { useReducedMotion } from "motion/react";
import {
  resolveSpriteFrames,
  type SpriteCategory,
} from "../utils/resolveSprites";

interface DynamicSpriteProps {
  category: SpriteCategory;
  name?: string | null;
  alt?: string;
  size?: number;
  paused?: boolean;
  className?: string;
  fallbackLabel?: string;
}

export default function DynamicSprite({
  category,
  name,
  alt = "",
  size = 48,
  paused = false,
  className = "",
  fallbackLabel,
}: DynamicSpriteProps) {
  const reduced = useReducedMotion();
  const [frameIndex, setFrameIndex] = useState(0);
  const [failed, setFailed] = useState(false);

  const isGeneric = !name || name.toLowerCase().trim() === "generic";
  const resolved = isGeneric ? null : resolveSpriteFrames(category, name);
  const frameCount = resolved?.frames.length ?? 0;
  const fps = resolved?.fps ?? 6;

  useEffect(() => {
    setFrameIndex(0);
    setFailed(false);
  }, [category, name]);

  useEffect(() => {
    if (frameCount < 2 || paused || reduced) return;
    const timer = window.setInterval(() => {
      setFrameIndex((i) => (i + 1) % frameCount);
    }, Math.round(1000 / fps));
    return () => window.clearInterval(timer);
  }, [frameCount, fps, paused, reduced]);

  if (!resolved || failed) {
    if (fallbackLabel) {
      return <span className={`sprite-fallback ${className}`}>{fallbackLabel}</span>;
    }
    return null;
  }

  const src = resolved.frames[frameIndex % frameCount];
  return (
    <img
      src={src}
      alt={alt}
      draggable={false}
      width={size}
      height={size}
      style={{ width: size, height: size }}
      className={`sprite-art ${className}`}
      onError={() => setFailed(true)}
    />
  );
}
