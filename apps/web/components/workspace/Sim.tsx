"use client";

import { ArrowUpRight, ScanLine } from "lucide-react";
import Link from "next/link";
import { useState, type FormEvent } from "react";
import { Badge, JsonBlock, Notice, PageHeader } from "@/components/ui";
import { apiRequest, projectPath, type Eligibility, type Project } from "@/lib/api";
import { errorMessage } from "@/lib/format";
import { viewHref } from "@/lib/views";

export function Sim({ project }: { project: Project }) {
  const [pending, setPending] = useState(false);
  const [result, setResult] = useState<Eligibility>();
  const [error, setError] = useState("");

  async function check(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const input = Object.fromEntries(
      Array.from(data.entries(), ([key, value]) => [key, String(value).trim()] as const)
        .filter(([, value]) => value !== ""),
    );
    setPending(true);
    setError("");
    setResult(undefined);
    try {
      setResult(await apiRequest<Eligibility>(projectPath(project.id) + "/eligibility", {
        method: "POST",
        body: { transaction: { value: "0", ...input } },
      }));
    } catch (issue) {
      setError(errorMessage(issue));
    } finally {
      setPending(false);
    }
  }

  return <div className="page-stack">
    <PageHeader title="SponsorSim" description="Check your transaction against the active project policy and current Atlantic state.">
      <Badge>{project.activeVersion ? "Policy v" + project.activeVersion : "No active policy"}</Badge>
    </PageHeader>
    <form className="panel stack form-panel" onSubmit={check}>
      <div className="section-heading">
        <div><h2>Transaction preflight</h2><p className="muted">Preview eligibility without broadcasting a transaction or reserving quota.</p></div>
      </div>
      <div className="field-grid">
        <label className="field"><span>Sender address</span><input className="mono" name="sender" autoComplete="off" spellCheck={false} pattern="0x[0-9A-Fa-f]{40}" placeholder="0x…" required /></label>
        <label className="field"><span>Target contract</span><input className="mono" name="to" autoComplete="off" spellCheck={false} pattern="0x[0-9A-Fa-f]{40}" placeholder="0x…" required /></label>
      </div>
      <label className="field"><span>Call data</span><textarea className="mono" name="data" autoComplete="off" spellCheck={false} placeholder="0x…" rows={3} required /></label>
      <div className="field-grid">
        <label className="field"><span>Value (wei)</span><input className="mono" name="value" inputMode="numeric" pattern="[0-9]+" defaultValue="0" required /></label>
        <label className="field"><span>Gas limit <small>Optional</small></span><input className="mono" name="gasLimit" inputMode="numeric" pattern="[0-9]+" /></label>
        <label className="field"><span>Maximum fee per gas (wei) <small>Optional</small></span><input className="mono" name="maxFeePerGas" inputMode="numeric" pattern="[0-9]+" /></label>
        <label className="field"><span>Priority fee per gas (wei) <small>Optional</small></span><input className="mono" name="maxPriorityFeePerGas" inputMode="numeric" pattern="[0-9]+" /></label>
      </div>
      <div className="button-row">
        <button className="button button-primary" type="submit" disabled={pending}><ScanLine size={17} aria-hidden="true" />{pending ? "Checking eligibility…" : "Check eligibility"}</button>
        <Link className="text-link" href={viewHref("flow", project.id)}>Manage policy <ArrowUpRight size={15} aria-hidden="true" /></Link>
      </div>
    </form>
    {error ? <Notice tone="negative">{error}</Notice> : null}
    {result ? <section className="panel stack" aria-labelledby="preflight-result">
      <div className="section-heading"><h2 id="preflight-result">Preflight result</h2><Badge tone={result.eligible ? "positive" : "notice"}>{result.eligible ? "Eligible" : "Ineligible"}</Badge></div>
      <Notice tone={result.eligible ? "positive" : "notice"}><strong className="mono">{result.code}</strong><p>{result.message}</p></Notice>
      {result.evidence && Object.keys(result.evidence).length ? <><h3>Evidence</h3><JsonBlock value={result.evidence} /></> : null}
    </section> : null}
  </div>;
}
