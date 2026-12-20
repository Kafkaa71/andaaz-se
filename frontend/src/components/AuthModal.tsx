import { useEffect, useState } from "react";
import { AnimatePresence, motion } from "motion/react";
import { X } from "lucide-react";
import { useAuth } from "../context/AuthContext";
import { INDIAN_STATES } from "../data/indianStates";
import { apiUrl } from "../services/api";

function GoogleIcon() {
  return (
    <svg width="18" height="18" viewBox="0 0 24 24" aria-hidden="true">
      <path
        fill="#4285F4"
        d="M23.49 12.27c0-.79-.07-1.54-.19-2.27H12v4.51h6.47c-.29 1.48-1.14 2.73-2.4 3.58v3h3.86c2.26-2.09 3.56-5.17 3.56-8.82z"
      />
      <path
        fill="#34A853"
        d="M12 24c3.24 0 5.95-1.08 7.93-2.91l-3.86-3c-1.08.72-2.45 1.16-4.07 1.16-3.13 0-5.78-2.11-6.73-4.96H1.29v3.09C3.26 21.3 7.31 24 12 24z"
      />
      <path
        fill="#FBBC05"
        d="M5.27 14.29c-.25-.72-.38-1.49-.38-2.29s.14-1.57.38-2.29V6.62H1.29C.47 8.24 0 10.06 0 12s.47 3.76 1.29 5.38l3.98-3.09z"
      />
      <path
        fill="#EA4335"
        d="M12 4.75c1.77 0 3.35.61 4.6 1.8l3.42-3.42C17.95 1.19 15.24 0 12 0 7.31 0 3.26 2.7 1.29 6.62l3.98 3.09c.95-2.85 3.6-4.96 6.73-4.96z"
      />
    </svg>
  );
}

export default function AuthModal({
  onSuccess,
}: {
  onSuccess?: (msg: string) => void;
}) {
  const {
    authModalOpen,
    authModalTab,
    closeAuthModal,
    providers,
    authError,
    login,
    signup,
  } = useAuth();

  const [tab, setTab] = useState<"login" | "signup">(authModalTab);
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [stateValue, setStateValue] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    setTab(authModalTab);
    setError("");
  }, [authModalTab, authModalOpen]);

  useEffect(() => {
    if (!authModalOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") closeAuthModal();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [authModalOpen, closeAuthModal]);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError("");
    if (tab === "signup" && !name.trim()) {
      setError("Please enter your display name.");
      return;
    }
    if (password.length < 6) {
      setError("Password must be at least 6 characters.");
      return;
    }
    setSubmitting(true);
    try {
      if (tab === "signup") {
        const created = await signup(name.trim(), email.trim(), password, stateValue || null);
        onSuccess?.(`Welcome to Andaaz Se, ${created.name}!`);
      } else {
        const signedIn = await login(email.trim(), password);
        onSuccess?.(`Welcome back, ${signedIn.name}!`);
      }
      setName("");
      setEmail("");
      setPassword("");
      setStateValue("");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not sign in.");
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <AnimatePresence>
      {authModalOpen && (
        <motion.div
          className="sheet-backdrop"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          onClick={closeAuthModal}
          role="dialog"
          aria-modal="true"
          aria-label={tab === "login" ? "Sign in" : "Create account"}
        >
          <motion.div
            className="sheet-card"
            initial={{ opacity: 0, y: 24, scale: 0.96 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 16, scale: 0.96 }}
            transition={{ type: "spring", stiffness: 360, damping: 28 }}
            onClick={(e) => e.stopPropagation()}
          >
            <div className="sheet-header">
              <h3 style={{ margin: 0, fontSize: 22, letterSpacing: "-0.025em" }}>
                {tab === "login" ? "Welcome back" : "Join Andaaz Se"}
              </h3>
              <button
                type="button"
                className="ghost-pill"
                aria-label="Close sign in dialog"
                onClick={closeAuthModal}
              >
                <X size={15} />
              </button>
            </div>

            {/* Sliding Sign in / Create account tabs */}
            <div
              className="relative flex w-full items-center rounded-full p-1 bg-[#EFE5D4] border border-[#2C1E14]/10 mb-4"
              role="tablist"
              aria-label="Authentication mode"
            >
              {(
                [
                  { id: "login", label: "Sign in" },
                  { id: "signup", label: "Create account" },
                ] as const
              ).map((t) => {
                const active = tab === t.id;
                return (
                  <button
                    key={t.id}
                    type="button"
                    role="tab"
                    aria-selected={active}
                    onClick={() => {
                      setTab(t.id);
                      setError("");
                    }}
                    className={`relative z-10 flex-1 rounded-full py-2 text-[13px] font-semibold transition-colors ${
                      active ? "text-[#2C1E14]" : "text-[#6E5A49]"
                    }`}
                  >
                    {active && (
                      <motion.span
                        layoutId="auth-tab-pill"
                        className="absolute inset-0 -z-10 rounded-full bg-[#FFFAF2] shadow-[0_3px_10px_rgba(44,30,20,0.1)]"
                        transition={{ type: "spring", stiffness: 440, damping: 32 }}
                      />
                    )}
                    {t.label}
                  </button>
                );
              })}
            </div>

            {/* Google OAuth 2.0 button */}
            {providers.google ? (
              <a
                href={apiUrl("/api/auth/google")}
                className="w-full h-11 mb-4 inline-flex items-center justify-center gap-2.5 rounded-full bg-white border border-[#2C1E14]/14 text-[14px] font-semibold text-[#2C1E14] shadow-[0_2px_8px_rgba(44,30,20,0.06)] hover:bg-[#FAF6EE] transition-colors"
              >
                <GoogleIcon />
                Continue with Google
              </a>
            ) : (
              <p className="m-0 mb-4 rounded-xl bg-[#EFE5D4]/70 px-3.5 py-2.5 text-[12px] text-[#6E5A49]">
                Google sign-in is disabled. Set <code>GOOGLE_CLIENT_ID</code> and{" "}
                <code>GOOGLE_CLIENT_SECRET</code> in <code>.env</code> to enable it.
              </p>
            )}

            <div className="flex items-center gap-3 mb-4 text-[11px] font-semibold uppercase tracking-wider text-[#6E5A49]">
              <span className="h-px flex-1 bg-[#2C1E14]/12" />
              <span>or with email</span>
              <span className="h-px flex-1 bg-[#2C1E14]/12" />
            </div>

            <form onSubmit={handleSubmit} className="flex flex-col gap-3">
              {tab === "signup" && (
                <>
                  <label className="field">
                    Display name
                    <input
                      required
                      value={name}
                      onChange={(e) => setName(e.target.value)}
                      placeholder="e.g. Priya Sharma"
                      maxLength={80}
                      autoComplete="name"
                    />
                  </label>
                  <label className="field">
                    State (optional)
                    <select
                      value={stateValue}
                      onChange={(e) => setStateValue(e.target.value)}
                      className="w-full rounded-2xl border border-[#2C1E14]/14 bg-[#FFFAF2] px-3.5 py-2.5 text-[14px] font-medium outline-none focus:border-[#B84E2C]"
                    >
                      <option value="">Skip for now</option>
                      {INDIAN_STATES.map((st) => (
                        <option key={st} value={st}>
                          {st}
                        </option>
                      ))}
                    </select>
                  </label>
                </>
              )}

              <label className="field">
                Email
                <input
                  required
                  type="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="you@example.com"
                  autoComplete="email"
                />
              </label>

              <label className="field">
                Password
                <input
                  required
                  type="password"
                  minLength={6}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder={tab === "signup" ? "At least 6 characters" : "Your password"}
                  autoComplete={tab === "signup" ? "new-password" : "current-password"}
                />
              </label>

              {(error || authError) && (
                <p
                  role="alert"
                  className="m-0 rounded-xl bg-[#B84E2C]/10 px-3 py-2 text-[13px] font-medium text-[#A3391B]"
                >
                  {error || authError}
                </p>
              )}

              <button
                type="submit"
                disabled={submitting}
                className="pill-btn primary w-full h-11 mt-1"
              >
                {submitting
                  ? tab === "signup"
                    ? "Creating account…"
                    : "Signing in…"
                  : tab === "signup"
                    ? "Create account"
                    : "Sign in"}
              </button>
            </form>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
