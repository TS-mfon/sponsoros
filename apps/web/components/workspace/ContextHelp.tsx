"use client";

import { CircleHelp } from "lucide-react";
import { useEffect, useId, useRef, useState } from "react";

export function ContextHelp({ subject, detail }: { subject: string; detail: string }) {
  const id = useId();
  const root = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const [mode, setMode] = useState<"closed" | "preview" | "pinned">("closed");
  const open = mode !== "closed";

  useEffect(() => {
    if (!open) return;
    function dismissOnEscape(event: KeyboardEvent) {
      if (event.key === "Escape") setMode("closed");
    }
    function dismissOutside(event: PointerEvent) {
      if (event.target instanceof Node && !root.current?.contains(event.target)) setMode("closed");
    }
    document.addEventListener("keydown", dismissOnEscape);
    document.addEventListener("pointerdown", dismissOutside);
    return () => {
      document.removeEventListener("keydown", dismissOnEscape);
      document.removeEventListener("pointerdown", dismissOutside);
    };
  }, [open]);

  function preview() {
    setMode((current) => current === "pinned" ? current : "preview");
  }

  return (
    <div
      className="context-help"
      ref={root}
      onPointerEnter={(event) => { if (event.pointerType !== "touch") preview(); }}
      onPointerLeave={(event) => {
        if (event.pointerType !== "touch" && document.activeElement !== trigger.current) {
          setMode((current) => current === "preview" ? "closed" : current);
        }
      }}
      onBlur={(event) => { if (!event.currentTarget.contains(event.relatedTarget)) setMode("closed"); }}
    >
      <button
        className="button button-quiet button-small guidance-button"
        ref={trigger}
        type="button"
        aria-label={"About " + subject}
        aria-describedby={id}
        aria-expanded={open}
        onFocus={preview}
        onClick={() => setMode((current) => current === "pinned" ? "closed" : "pinned")}
      >
        <CircleHelp size={16} aria-hidden="true" />
        <span>About<span className="guidance-subject"> {subject}</span></span>
      </button>
      <p className="context-help-copy" id={id} role="tooltip" hidden={!open}>{detail}</p>
    </div>
  );
}
