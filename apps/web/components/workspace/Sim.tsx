"use client";

import { ArrowUpRight, FlaskConical, ScanLine, WandSparkles } from "lucide-react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useState, type FormEvent } from "react";
import { Badge, JsonBlock, Loading, Notice, PageHeader } from "@/components/ui";
import { apiRequest, projectPath, type Eligibility, type PolicyPreview, type PolicyVersion, type Project } from "@/lib/api";
import { errorMessage } from "@/lib/format";
import { viewHref } from "@/lib/views";
import { useResource } from "@/lib/use-resource";

export function Sim({ project }: { project: Project }) {
  const root = projectPath(project.id);
  const query = useSearchParams();
  const versions = useResource<{ policies: PolicyVersion[] }>(root + "/policies");
  const policies = versions.data?.policies ?? [];
  const [pending, setPending] = useState(false);
  const [selection, choose] = useState<string>();
  const [result, setResult] = useState<{ decision: Eligibility; draft?: number }>();
  const [error, setError] = useState("");
  const [fields, setFields] = useState({ sender: "", to: "", data: "" });
  const linked = policies.find((item) => String(item.version) === query.get("version"));
  const selectionId = selection ?? String(linked?.version ?? (project.activeVersion ? "live" : policies[0]?.version ?? "live"));
  const draft = selectionId === "live" ? undefined : policies.find((item) => String(item.version) === selectionId);
  const reusable = draft ?? policies.find((item) => item.version === project.activeVersion);

  function loadSavedValues() {
    if (!reusable) return;
    const call = reusable.policy.calls[0];
    setFields((current) => ({
      sender: reusable.policy.wallets[0] ?? current.sender,
      to: call?.target ?? current.to,
      data: call?.selector ?? current.data,
    }));
    setResult(undefined);
  }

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
      const options = { method: "POST" as const, body: { transaction: { value: "0", ...input } } };
      if (draft) {
        const preview = await apiRequest<PolicyPreview>(root + "/policies/" + draft.version + "/preview", options);
        setResult({ decision: preview.eligibility, draft: preview.version });
      } else {
        setResult({ decision: await apiRequest<Eligibility>(root + "/eligibility", options) });
      }
    } catch (issue) {
      setError(errorMessage(issue));
    } finally {
      setPending(false);
    }
  }

  return <div className="page-stack">
    <PageHeader title="SponsorSim" description="Preview the rules of a saved version or check live eligibility against Atlantic.">
      <Badge>{project.activeVersion ? "Policy v" + project.activeVersion : "No active policy"}</Badge>
    </PageHeader>
    {versions.error ? <Notice tone="negative">{versions.error} <button className="text-link" type="button" onClick={versions.refresh}>Retry</button></Notice> : null}
    {versions.loading ? <Loading>Loading policy versions</Loading> : null}
    <form className="panel stack form-panel" onSubmit={check}>
      <div className="section-heading">
        <div><h2>Transaction preflight</h2><p className="muted">Draft checks evaluate the saved rules. Live checks also read the sponsor and wallet state.</p></div>
        <button className="button button-soft" type="button" disabled={!reusable || pending} onClick={loadSavedValues}><WandSparkles size={16} aria-hidden="true" /> Load saved call</button>
      </div>
      <label className="field"><span>Policy to check</span>
        <select value={selectionId} disabled={pending || versions.loading} onChange={(event) => { choose(event.target.value); setResult(undefined); setError(""); }}>
          <option value="live">Live preflight</option>
          {policies.map((item) => <option key={item.version} value={item.version}>Saved version {item.version}</option>)}
        </select>
      </label>
      <div className="field-grid">
        <label className="field"><span>Sender address</span><input className="mono" name="sender" autoComplete="off" spellCheck={false} pattern="0x[0-9A-Fa-f]{40}" placeholder="0x…" value={fields.sender} onChange={(event) => setFields({ ...fields, sender: event.target.value })} required /></label>
        <label className="field"><span>Target contract</span><input className="mono" name="to" autoComplete="off" spellCheck={false} pattern="0x[0-9A-Fa-f]{40}" placeholder="0x…" value={fields.to} onChange={(event) => setFields({ ...fields, to: event.target.value })} required /></label>
      </div>
      <label className="field"><span>Call data</span><textarea className="mono" name="data" autoComplete="off" spellCheck={false} placeholder="0x…" rows={3} value={fields.data} onChange={(event) => setFields({ ...fields, data: event.target.value })} required /><small className="field-hint">Include encoded arguments for calls that take parameters.</small></label>
      <details className="workflow-details">
        <summary>Gas and fee options</summary>
        <div className="field-grid">
          <label className="field"><span>Value (wei)</span><input className="mono" name="value" inputMode="numeric" pattern="[0-9]+" defaultValue="0" /></label>
          <label className="field"><span>Gas limit</span><input className="mono" name="gasLimit" inputMode="numeric" pattern="[0-9]+" /></label>
          <label className="field"><span>Maximum fee per gas (wei)</span><input className="mono" name="maxFeePerGas" inputMode="numeric" pattern="[0-9]+" /></label>
          <label className="field"><span>Priority fee per gas (wei)</span><input className="mono" name="maxPriorityFeePerGas" inputMode="numeric" pattern="[0-9]+" /></label>
        </div>
      </details>
      <div className="button-row">
        <button className="button button-primary" type="submit" disabled={pending || versions.loading}>{draft ? <FlaskConical size={17} aria-hidden="true" /> : <ScanLine size={17} aria-hidden="true" />}{pending ? "Checking eligibility…" : draft ? "Preview policy" : "Check eligibility"}</button>
        <Link className="text-link" href={viewHref("flow", project.id)}>Manage policy <ArrowUpRight size={15} aria-hidden="true" /></Link>
      </div>
    </form>
    {error ? <Notice tone="negative">{error}</Notice> : null}
    {result ? <section className="panel stack panel-accent" aria-labelledby="preflight-result">
      <div className="section-heading"><h2 id="preflight-result">{result.draft ? "Policy v" + result.draft + " preview" : "Live preflight result"}</h2><Badge tone={result.decision.eligible ? "positive" : "notice"}>{result.draft ? result.decision.eligible ? "Matches rules" : "Rejected by rules" : result.decision.eligible ? "Eligible" : "Ineligible"}</Badge></div>
      <Notice tone={result.decision.eligible ? "positive" : "notice"}><strong className="mono">{result.decision.code}</strong><p>{result.decision.message}</p></Notice>
      {result.decision.evidence && Object.keys(result.decision.evidence).length ? <><h3>Evidence</h3><JsonBlock value={result.decision.evidence} /></> : null}
    </section> : null}
  </div>;
}
