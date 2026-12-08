"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { ArrowRight } from "lucide-react";
import { apiRequest, type Project } from "@/lib/api";
import { errorMessage } from "@/lib/format";
import { viewHref } from "@/lib/views";
import { Notice } from "@/components/ui";

export function StartDemo({ onStart }: { onStart?: (project: Project) => void }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function start() {
    setError("");
    setBusy(true);

    try {
      const { project } = await apiRequest<{ project: Project }>("/demo", { method: "POST" });
      onStart?.(project);
      router.push(viewHref("overview", project.id));
    } catch (issue) {
      setError(errorMessage(issue));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="demo-start">
      <button type="button" className="button button-primary" onClick={start} disabled={busy}>
        {busy ? "Opening demo…" : "Open guided demo"} <ArrowRight size={17} aria-hidden="true" />
      </button>
      {error ? <Notice tone="negative">{error}</Notice> : null}
    </div>
  );
}
