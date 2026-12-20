export interface CardTheme {
    surface: string;
    title: string;
    body: string;
    meta: string;
    badgeBg: string;
    badgeText: string;
    ctaBg: string;
    ctaIcon: string;
}

const CARD_PALETTE: CardTheme[] = [
    {
        surface: "bg-[#B84E2C]", // Terracotta
        title: "text-white",
        body: "text-white/85",
        meta: "text-white/90",
        badgeBg: "bg-white/20",
        badgeText: "text-white",
        ctaBg: "bg-white",
        ctaIcon: "text-[#B84E2C]",
    },
    {
        surface: "bg-[#D9952B]", // Marigold
        title: "text-white",
        body: "text-white/90",
        meta: "text-white/95",
        badgeBg: "bg-white/25",
        badgeText: "text-white",
        ctaBg: "bg-white",
        ctaIcon: "text-[#B87718]",
    },
    {
        surface: "bg-[#7A8742]", // Olive / Sage
        title: "text-white",
        body: "text-white/85",
        meta: "text-white/90",
        badgeBg: "bg-white/20",
        badgeText: "text-white",
        ctaBg: "bg-white",
        ctaIcon: "text-[#5E6930]",
    },
    {
        surface: "bg-[#6E3B59]", // Spiced Plum
        title: "text-white",
        body: "text-white/85",
        meta: "text-white/90",
        badgeBg: "bg-white/20",
        badgeText: "text-white",
        ctaBg: "bg-white",
        ctaIcon: "text-[#6E3B59]",
    },
    {
        surface: "bg-[#FFFFFF]", // Warm Cream
        title: "text-neutral-900",
        body: "text-neutral-600",
        meta: "text-neutral-700",
        badgeBg: "bg-[#EFE7D8]",
        badgeText: "text-neutral-800",
        ctaBg: "bg-[#B84E2C]",
        ctaIcon: "text-white",
    },
];

export function getCardTheme(idOrKey: string, fallbackIndex = 0): CardTheme {
    if (!idOrKey) return CARD_PALETTE[fallbackIndex % CARD_PALETTE.length];
    let hash = 0;
    for (let i = 0; i < idOrKey.length; i++) {
        hash = (hash * 31 + idOrKey.charCodeAt(i)) >>> 0;
    }
    return CARD_PALETTE[hash % CARD_PALETTE.length];
}