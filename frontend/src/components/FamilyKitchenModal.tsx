import { useEffect, useState } from "react";
import { AnimatePresence, motion } from "motion/react";
import {
  Check,
  Copy,
  MapPin,
  RefreshCw,
  Share2,
  Trash2,
  Users,
  X,
} from "lucide-react";
import { useAuth } from "../context/AuthContext";
import { INDIAN_STATES } from "../data/indianStates";
import {
  createFamily,
  getMyFamily,
  joinFamily,
  regenerateInviteCode,
  removeFamilyMember,
  updateFamily,
  type FamilyGroup,
} from "../services/family";

export default function FamilyKitchenModal({
  open,
  onClose,
  onNotify,
}: {
  open: boolean;
  onClose: () => void;
  onNotify: (msg: string) => void;
}) {
  const { user, updateProfile, refreshAuth } = useAuth();
  const [family, setFamily] = useState<FamilyGroup | null>(null);
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [copied, setCopied] = useState(false);

  const [stateValue, setStateValue] = useState(user?.state || "");
  const [familyName, setFamilyName] = useState("");
  const [inviteCodeInput, setInviteCodeInput] = useState("");
  const [alexaHandleInput, setAlexaHandleInput] = useState("");
  const [mode, setMode] = useState<"create" | "join">("create");

  useEffect(() => {
    if (!open || !user) return;
    setStateValue(user.state || "");
    setLoading(true);
    getMyFamily()
      .then((fam) => {
        setFamily(fam);
        if (fam) {
          setAlexaHandleInput(fam.alexaHandleId || "");
        }
      })
      .finally(() => setLoading(false));
  }, [open, user]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onClose]);

  async function handleSaveState() {
    setBusy(true);
    try {
      await updateProfile({ state: stateValue.trim() || null });
      onNotify(stateValue ? `Saved your state as ${stateValue}.` : "Cleared your state.");
    } catch (err) {
      onNotify(err instanceof Error ? err.message : "Could not save state.");
    } finally {
      setBusy(false);
    }
  }

  async function handleCreate(e: React.FormEvent) {
    e.preventDefault();
    if (!familyName.trim()) return;
    setBusy(true);
    try {
      const fam = await createFamily(familyName.trim());
      setFamily(fam);
      setAlexaHandleInput(fam.alexaHandleId);
      setFamilyName("");
      await refreshAuth();
      onNotify(`Created ${fam.name}!`);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : "Could not create family kitchen.");
    } finally {
      setBusy(false);
    }
  }

  async function handleJoin(e: React.FormEvent) {
    e.preventDefault();
    if (!inviteCodeInput.trim()) return;
    setBusy(true);
    try {
      const fam = await joinFamily(inviteCodeInput.trim().toUpperCase());
      setFamily(fam);
      setAlexaHandleInput(fam.alexaHandleId);
      setInviteCodeInput("");
      await refreshAuth();
      onNotify(`Joined ${fam.name}!`);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : "Could not join family kitchen.");
    } finally {
      setBusy(false);
    }
  }

  async function handleRegenerate() {
    setBusy(true);
    try {
      const fam = await regenerateInviteCode();
      setFamily(fam);
      onNotify("Generated a new invite code.");
    } catch (err) {
      onNotify(err instanceof Error ? err.message : "Could not regenerate invite code.");
    } finally {
      setBusy(false);
    }
  }

  async function handleSaveHandle() {
    if (!family) return;
    setBusy(true);
    try {
      const fam = await updateFamily({ alexaHandleId: alexaHandleInput.trim() });
      setFamily(fam);
      setAlexaHandleInput(fam.alexaHandleId);
      await refreshAuth();
      onNotify("Updated Alexa handle.");
    } catch (err) {
      onNotify(err instanceof Error ? err.message : "Could not update Alexa handle.");
    } finally {
      setBusy(false);
    }
  }

  async function handleRemove(memberId: string, isSelf: boolean) {
    setBusy(true);
    try {
      const res = await removeFamilyMember(memberId);
      await refreshAuth();
      if (res.dissolved || isSelf) {
        setFamily(null);
        onNotify(res.dissolved ? "Family kitchen closed." : "Left family kitchen.");
      } else {
        setFamily((prev) => (prev ? { ...prev, members: res.members || prev.members } : null));
        onNotify("Removed member.");
      }
    } catch (err) {
      onNotify(err instanceof Error ? err.message : "Could not remove member.");
    } finally {
      setBusy(false);
    }
  }

  function handleCopyCode() {
    if (!family?.inviteCode) return;
    navigator.clipboard?.writeText(family.inviteCode).catch(() => {});
    setCopied(true);
    onNotify(`Copied invite code ${family.inviteCode}.`);
    window.setTimeout(() => setCopied(false), 1800);
  }

  const whatsappUrl = family
    ? `https://wa.me/?text=${encodeURIComponent(
        `Join our "${family.name}" kitchen on Andaaz Se! Use invite code: ${family.inviteCode}`
      )}`
    : "#";

  return (
    <AnimatePresence>
      {open && (
        <motion.div
          className="sheet-backdrop"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          onClick={onClose}
          role="dialog"
          aria-modal="true"
          aria-label="Family Kitchen"
        >
          <motion.div
            className="sheet-card max-h-[88vh] overflow-y-auto"
            initial={{ opacity: 0, y: 24, scale: 0.96 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 16, scale: 0.96 }}
            transition={{ type: "spring", stiffness: 360, damping: 28 }}
            onClick={(e) => e.stopPropagation()}
          >
            <div className="sheet-header">
              <h3 className="m-0 flex items-center gap-2 text-[20px] font-bold tracking-tight">
                <Users size={19} className="text-[#B84E2C]" />
                Family Kitchen
              </h3>
              <button
                type="button"
                className="ghost-pill"
                aria-label="Close Family Kitchen"
                onClick={onClose}
              >
                <X size={15} />
              </button>
            </div>

            {/* Optional State Profile setting */}
            <div className="rounded-2xl bg-[#FAF3E6] border border-[#2C1E14]/10 p-3.5 mb-4">
              <label className="flex items-center gap-1.5 text-[12px] font-bold text-[#5C4636] mb-2">
                <MapPin size={13} className="text-[#B84E2C]" />
                Your State (optional)
              </label>
              <div className="flex items-center gap-2">
                <select
                  value={stateValue}
                  onChange={(e) => setStateValue(e.target.value)}
                  className="flex-1 rounded-full border border-[#2C1E14]/14 bg-[#FFFAF2] px-3.5 py-2 text-[13px] font-medium outline-none focus:border-[#B84E2C]"
                >
                  <option value="">Skip for now</option>
                  {INDIAN_STATES.map((s) => (
                    <option key={s} value={s}>
                      {s}
                    </option>
                  ))}
                </select>
                <button
                  type="button"
                  disabled={busy}
                  onClick={handleSaveState}
                  className="pill-btn secondary py-2 px-4 text-[13px]"
                >
                  Save
                </button>
              </div>
            </div>

            {loading ? (
              <p className="text-center text-[13px] text-[#6E5A49] py-6 m-0">
                Loading your family kitchen…
              </p>
            ) : family ? (
              <div className="flex flex-col gap-4">
                <div className="rounded-2xl bg-[#FAF3E6] border border-[#2C1E14]/10 p-4">
                  <div className="flex items-center justify-between gap-2 mb-2">
                    <div>
                      <p className="m-0 text-[16px] font-bold text-[#2C1E14]">{family.name}</p>
                      <small className="text-[12px] text-[#6E5A49]">
                        {family.myRole === "owner" ? "Owner" : "Member"} · {family.members.length}{" "}
                        {family.members.length === 1 ? "member" : "members"}
                      </small>
                    </div>
                  </div>

                  {/* Invite code + copy + WhatsApp share */}
                  <div className="mt-3 rounded-xl bg-[#FFFAF2] border border-[#2C1E14]/12 p-3 flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <span className="block text-[10px] font-bold uppercase tracking-wider text-[#6E5A49]">
                        Invite code
                      </span>
                      <code className="text-[18px] font-bold tracking-[0.18em] text-[#B84E2C]">
                        {family.inviteCode}
                      </code>
                    </div>
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={handleCopyCode}
                        className="ghost-pill h-8 px-3 text-[12px]"
                        aria-label="Copy invite code"
                      >
                        {copied ? <Check size={13} /> : <Copy size={13} />}
                        {copied ? "Copied" : "Copy"}
                      </button>
                      <a
                        href={whatsappUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="ghost-pill h-8 px-3 text-[12px]"
                        aria-label="Share on WhatsApp"
                      >
                        <Share2 size={13} /> WhatsApp
                      </a>
                      {family.myRole === "owner" && (
                        <button
                          type="button"
                          disabled={busy}
                          onClick={handleRegenerate}
                          className="ghost-pill h-8 px-2.5"
                          title="Generate a new code"
                          aria-label="Regenerate invite code"
                        >
                          <RefreshCw size={13} />
                        </button>
                      )}
                    </div>
                  </div>

                  {/* Shared Alexa Handle readout */}
                  <div className="mt-3">
                    <span className="block text-[11px] font-bold text-[#5C4636] mb-1">
                      Shared Alexa handle
                    </span>
                    {family.myRole === "owner" ? (
                      <div className="flex items-center gap-2">
                        <input
                          value={alexaHandleInput}
                          onChange={(e) => setAlexaHandleInput(e.target.value)}
                          className="flex-1 rounded-full border border-[#2C1E14]/14 bg-[#FFFAF2] px-3 py-1.5 text-[12px] font-mono outline-none focus:border-[#B84E2C]"
                        />
                        <button
                          type="button"
                          disabled={busy || !alexaHandleInput.trim()}
                          onClick={handleSaveHandle}
                          className="pill-btn secondary py-1.5 px-3 text-[12px]"
                        >
                          Save
                        </button>
                      </div>
                    ) : (
                      <code className="inline-block rounded-full bg-[#FFFAF2] border border-[#2C1E14]/12 px-3 py-1 text-[12px] text-[#2C1E14]">
                        {family.alexaHandleId}
                      </code>
                    )}
                  </div>
                </div>

                {/* Member List */}
                <div>
                  <p className="m-0 mb-2 text-[12px] font-bold uppercase tracking-wider text-[#6E5A49]">
                    Members
                  </p>
                  <div className="flex flex-col gap-2">
                    {family.members.map((m) => {
                      const isSelf = m.userId === user?.id;
                      const canRemove =
                        (family.myRole === "owner" && !isSelf) ||
                        (isSelf && (family.myRole !== "owner" || family.members.length === 1));
                      return (
                        <div
                          key={m.userId}
                          className="flex items-center justify-between gap-2 rounded-2xl bg-[#FAF3E6] px-3.5 py-2.5"
                        >
                          <div className="min-w-0">
                            <p className="m-0 text-[13px] font-semibold text-[#2C1E14] truncate">
                              {m.name} {isSelf ? "(You)" : ""}
                            </p>
                            <small className="text-[11px] text-[#6E5A49]">
                              {m.role === "owner" ? "Owner" : "Member"}
                              {m.state ? ` · ${m.state}` : ""}
                            </small>
                          </div>
                          {canRemove && (
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() => handleRemove(m.userId, isSelf)}
                              className="ghost-pill h-8 px-2.5 text-[12px] text-[#B84E2C]"
                              aria-label={isSelf ? "Leave family" : `Remove ${m.name}`}
                            >
                              <Trash2 size={13} />
                              {isSelf ? "Leave" : ""}
                            </button>
                          )}
                        </div>
                      );
                    })}
                  </div>
                </div>
              </div>
            ) : (
              <div>
                <div className="relative flex w-full items-center rounded-full p-1 bg-[#EFE5D4] border border-[#2C1E14]/10 mb-3.5">
                  {(
                    [
                      { id: "create", label: "Create family" },
                      { id: "join", label: "Join with code" },
                    ] as const
                  ).map((t) => {
                    const active = mode === t.id;
                    return (
                      <button
                        key={t.id}
                        type="button"
                        onClick={() => setMode(t.id)}
                        className={`relative z-10 flex-1 rounded-full py-2 text-[13px] font-semibold transition-colors ${
                          active ? "text-[#2C1E14]" : "text-[#6E5A49]"
                        }`}
                      >
                        {active && (
                          <motion.span
                            layoutId="family-mode-pill"
                            className="absolute inset-0 -z-10 rounded-full bg-[#FFFAF2] shadow-[0_3px_10px_rgba(44,30,20,0.1)]"
                            transition={{ type: "spring", stiffness: 440, damping: 32 }}
                          />
                        )}
                        {t.label}
                      </button>
                    );
                  })}
                </div>

                {mode === "create" ? (
                  <form onSubmit={handleCreate} className="flex flex-col gap-3">
                    <label className="field">
                      Family kitchen name
                      <input
                        required
                        value={familyName}
                        onChange={(e) => setFamilyName(e.target.value)}
                        placeholder="e.g. Sharma Family Rasoi"
                        maxLength={60}
                      />
                    </label>
                    <button
                      type="submit"
                      disabled={busy || !familyName.trim()}
                      className="pill-btn primary w-full h-11"
                    >
                      Create Family Kitchen
                    </button>
                  </form>
                ) : (
                  <form onSubmit={handleJoin} className="flex flex-col gap-3">
                    <label className="field">
                      6-character invite code
                      <input
                        required
                        value={inviteCodeInput}
                        onChange={(e) => setInviteCodeInput(e.target.value.toUpperCase().slice(0, 6))}
                        placeholder="e.g. A7K9M2"
                        maxLength={6}
                        className="tracking-[0.2em] uppercase font-mono"
                      />
                    </label>
                    <button
                      type="submit"
                      disabled={busy || inviteCodeInput.trim().length !== 6}
                      className="pill-btn primary w-full h-11"
                    >
                      Join Family Kitchen
                    </button>
                  </form>
                )}
              </div>
            )}
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
