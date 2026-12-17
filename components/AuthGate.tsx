"use client";
import { useState } from "react";
import { ArrowRight, X } from "lucide-react";
import { JarvisCore3D } from "./JarvisCore3D";

export function AuthGate({ onSuccess }: { onSuccess: () => Promise<void> }) {
  const [authPanel, setAuthPanel] = useState<"closed" | "login" | "register">("closed");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");

  async function submitAuth(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setError("");
    setLoading(true);
    try {
      const mode = authPanel === "register" ? "register" : "login";
      const form = Object.fromEntries(new FormData(e.currentTarget));
      const res = await fetch("/api/auth", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ ...form, mode }),
      });
      if (res.ok) {
        await onSuccess();
        return;
      }
      const data = (await res.json().catch(() => ({}))) as { error?: string };
      setError(data.error ?? "Authentication failed.");
    } finally {
      setLoading(false);
    }
  }

  async function launchLocalCommander() {
    setError("");
    setLoading(true);
    try {
      const res = await fetch("/api/auth", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ mode: "demo" }),
      });
      if (res.ok) {
        await onSuccess();
        return;
      }
      const data = (await res.json().catch(() => ({}))) as { error?: string };
      setError(data.error ?? "Could not launch workspace.");
    } finally {
      setLoading(false);
    }
  }

  return (
    <main className="hero-gate">
      <div className="ambient-aura aura-a" aria-hidden="true" />
      <div className="ambient-aura aura-b" aria-hidden="true" />

      <header className="hero-nav">
        <span className="hero-brand">J A R V I S</span>
        <div className="hero-nav-actions">
          <button
            type="button"
            className="pill-ghost"
            onClick={() => {
              setError("");
              setAuthPanel("login");
            }}
          >
            Sign in
          </button>
          <button
            type="button"
            className="pill-solid"
            onClick={() => {
              setError("");
              setAuthPanel("register");
            }}
          >
            Sign up
          </button>
        </div>
      </header>

      <section className="hero-stage">
        <div className="hero-wordmark" aria-hidden="true">
          JARVIS
        </div>
        <div className="hero-core-slot">
          <JarvisCore3D state={loading ? "thinking" : "standby"} size="lg" />
        </div>

        <div className="hero-copy">
          <p className="hero-kicker">NEURAL VOICE WORKSPACE</p>
          <h1>Intelligence, refined.</h1>
          <p className="hero-desc">
            A minimal full-stack AI interface with a live 3D neural core, hands-free voice commands,
            and multi-model reasoning.
          </p>
          <div className="hero-cta-row">
            <button
              type="button"
              className="launch-cta"
              onClick={launchLocalCommander}
              disabled={loading}
            >
              <span>{loading ? "Entering..." : "Enter Workspace"}</span>
              <ArrowRight size={15} />
            </button>
          </div>
          {error && authPanel === "closed" && <p role="alert">{error}</p>}
        </div>
      </section>

      {authPanel !== "closed" && (
        <div className="modal-backdrop" role="dialog" aria-modal="true" aria-label="Account Access">
          <div className="auth-modal">
            <div className="auth-modal-head">
              <div>
                <h2>{authPanel === "login" ? "Welcome back" : "Create account"}</h2>
                <p className="hint-text">Personal workspace & encrypted provider vault</p>
              </div>
              <button
                type="button"
                className="icon-btn"
                onClick={() => setAuthPanel("closed")}
                aria-label="Close dialog"
              >
                <X size={16} />
              </button>
            </div>

            <form onSubmit={submitAuth} className="gate-form">
              {authPanel === "register" && (
                <input name="name" type="text" placeholder="Your name" aria-label="Name" />
              )}
              <input name="email" type="email" placeholder="Email" aria-label="Email" required />
              <input
                name="password"
                type="password"
                placeholder="Password (8+ characters)"
                aria-label="Password"
                minLength={8}
                required
              />
              <button type="submit" className="primary" disabled={loading}>
                {loading
                  ? "Authenticating..."
                  : authPanel === "login"
                  ? "Sign in"
                  : "Create account"}
              </button>
            </form>

            {error && <p role="alert">{error}</p>}

            <button
              type="button"
              className="ghost-link"
              onClick={() => {
                setError("");
                setAuthPanel(authPanel === "login" ? "register" : "login");
              }}
            >
              {authPanel === "login"
                ? "Need an account? Sign up"
                : "Already have an account? Sign in"}
            </button>
          </div>
        </div>
      )}
    </main>
  );
}
