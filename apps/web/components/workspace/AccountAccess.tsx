"use client";

import Link from "next/link";
import { useState, type FormEvent } from "react";
import { Brand, Notice } from "@/components/ui";
import { apiRequest } from "@/lib/api";
import { errorMessage } from "@/lib/format";

export type AccessMode = "login" | "signup";

interface AccountAccessProps {
  mode: AccessMode;
  sessionError?: string;
  retry?: () => void;
}

export function AccountAccess({ mode, sessionError, retry }: AccountAccessProps) {
  const signup = mode === "signup";
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    setError("");
    setBusy(true);
    const form = new FormData(event.currentTarget);
    try {
      await apiRequest(signup ? "/accounts" : "/sessions", {
        method: "POST",
        body: { email: form.get("email"), password: form.get("password") },
      });
      window.location.replace("/workspace");
    } catch (issue) {
      setError(errorMessage(issue));
      setBusy(false);
    }
  }

  return (
    <div className="access-page">
      <Brand />
      <main className="access-card panel" id="main-content">
        <h1>{signup ? "Create your account" : "Sign in to SponsorOS"}</h1>
        {signup ? <p className="muted">Set up a private workspace for your sponsorship projects.</p> : null}
        {sessionError ? <Notice tone="negative">{sessionError} <button className="text-link" type="button" onClick={retry}>Retry</button></Notice> : null}
        <form className="stack" method="post" onSubmit={submit}>
          <label className="field">
            <span>Email address</span>
            <input name="email" type="email" autoComplete="username" maxLength={254} required />
          </label>
          <label className="field">
            <span>Password</span>
            <input
              name="password"
              type="password"
              autoComplete={signup ? "new-password" : "current-password"}
              minLength={signup ? 12 : undefined}
              maxLength={128}
              aria-describedby={signup ? "account-password-hint" : undefined}
              required
            />
          </label>
          {signup ? <small className="muted" id="account-password-hint">Use 12 to 128 characters.</small> : null}
          {error ? <Notice tone="negative">{error}</Notice> : null}
          <button className="button button-primary" type="submit" disabled={busy}>
            {signup ? (busy ? "Creating account…" : "Create account") : (busy ? "Signing in…" : "Sign in")}
          </button>
        </form>
        <div className="access-options">
          {signup ? (
            <p className="muted">Already have an account? <Link className="text-link" href="/workspace/login">Sign in</Link></p>
          ) : (
            <p className="muted">New to SponsorOS? <Link className="text-link" href="/workspace/signup">Create an account</Link></p>
          )}
          <Link className="text-link" href="/workspace/kit">Read the SDK guide</Link>
        </div>
      </main>
    </div>
  );
}
