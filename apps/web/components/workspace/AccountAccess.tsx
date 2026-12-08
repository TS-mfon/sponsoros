"use client";

import { ArrowRight, Eye, EyeOff, LogIn, UserRoundPlus } from "lucide-react";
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
  const [passwordVisible, setPasswordVisible] = useState(false);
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
        <span className="icon-tile access-icon">{signup ? <UserRoundPlus size={21} aria-hidden="true" /> : <LogIn size={21} aria-hidden="true" />}</span>
        <h1>{signup ? "Create your account" : "Sign in to SponsorOS"}</h1>
        {signup ? <p className="muted">Set up a private workspace for your sponsorship projects.</p> : null}
        {sessionError ? <Notice tone="negative">{sessionError} <button className="text-link" type="button" onClick={retry}>Retry</button></Notice> : null}
        <form className="stack" method="post" onSubmit={submit}>
          <label className="field">
            <span>Email address</span>
            <input name="email" type="email" autoComplete="username" maxLength={254} required />
          </label>
          <div className="field">
            <label className="password-label" htmlFor="account-password">Password</label>
            <div className="access-password">
              <input
                id="account-password"
                name="password"
                type={passwordVisible ? "text" : "password"}
                autoComplete={signup ? "new-password" : "current-password"}
                minLength={signup ? 12 : undefined}
                maxLength={128}
                aria-describedby={signup ? "account-password-hint" : undefined}
                required
              />
              <button className="button button-quiet icon-button" type="button" aria-label={passwordVisible ? "Hide password" : "Show password"} aria-controls="account-password" onClick={() => setPasswordVisible((visible) => !visible)}>
                {passwordVisible ? <EyeOff size={17} aria-hidden="true" /> : <Eye size={17} aria-hidden="true" />}
              </button>
            </div>
            {signup ? <p className="field-hint" id="account-password-hint">Use 12 to 128 characters.</p> : null}
          </div>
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
          <Link className="text-link" href="/workspace/kit">Read the SDK guide <ArrowRight size={14} aria-hidden="true" /></Link>
        </div>
      </main>
    </div>
  );
}
