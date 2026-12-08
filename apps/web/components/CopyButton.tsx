"use client";

import { useState } from "react";
import { Check, Copy } from "lucide-react";

export function CopyButton({ value, label = "Copy" }: { value: string; label?: string }) {
  const [copied, setCopied] = useState<"ready" | "yes" | "error">("ready");

  async function copy() {
    try {
      await navigator.clipboard.writeText(value);
      setCopied("yes");
    } catch {
      setCopied("error");
    }
  }

  return (
    <button className="button button-small" type="button" onClick={copy} aria-live="polite">
      {copied === "yes" ? <Check size={14} aria-hidden="true" /> : <Copy size={14} aria-hidden="true" />}
      {copied === "yes" ? "Copied" : copied === "error" ? "Copy failed. Select text to copy." : label}
    </button>
  );
}
