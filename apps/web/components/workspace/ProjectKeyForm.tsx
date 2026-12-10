"use client";

import { KeyRound } from "lucide-react";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { CopyButton } from "@/components/CopyButton";
import { Notice } from "@/components/ui";
import { apiRequest, projectPath } from "@/lib/api";
import { errorMessage } from "@/lib/format";

export function ProjectKeyForm({ projectId, defaultName, onCreated }: { projectId: string; defaultName?: string; onCreated?: () => void }) {
  const [secret, setSecret] = useState("");
  const [error, setError] = useState("");
  const [creating, setCreating] = useState(false);
  const reveal = useRef<HTMLElement>(null);

  useEffect(() => {
    if (secret) reveal.current?.focus();
  }, [secret]);

  async function create(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (creating) return;
    const name = String(new FormData(event.currentTarget).get("name") ?? "").trim();
    setCreating(true);
    setError("");
    try {
      const { secret: created } = await apiRequest<{ secret: string }>(projectPath(projectId) + "/keys", { method: "POST", body: { name } });
      setSecret(created);
      onCreated?.();
    } catch (issue) {
      setError(errorMessage(issue));
    } finally {
      setCreating(false);
    }
  }

  if (secret) return (
    <div className="secret-panel stack">
      <strong ref={reveal} tabIndex={-1}>Copy your new key</strong>
      <p className="muted small">This is the only time the full key appears. Store it as <code>SPONSOROS_API_KEY</code> on your server.</p>
      <code>{secret}</code>
      <div className="button-row">
        <CopyButton value={secret} label="Copy API key" />
        <button className="button button-small" type="button" onClick={() => setSecret("")}>Done</button>
      </div>
    </div>
  );

  return <>
    <form className="inline-form" onSubmit={create}>
      <label className="field"><span>Key name</span><input name="name" maxLength={80} placeholder="Server integration" defaultValue={defaultName} required /></label>
      <button type="submit" className="button button-primary" disabled={creating}><KeyRound size={16} aria-hidden="true" />{creating ? "Creating key…" : "Create API key"}</button>
    </form>
    {error ? <Notice tone="negative">{error}</Notice> : null}
  </>;
}
