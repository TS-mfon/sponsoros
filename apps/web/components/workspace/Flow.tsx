"use client";

import { ArrowRight, CircleCheck, Clock3, FileJson, FlaskConical, Plus, Rocket, SlidersHorizontal, X } from "lucide-react";
import Link from "next/link";
import { useState, type FormEvent } from "react";
import { Badge, EmptyState, Loading, Notice, PageHeader, TxLink } from "@/components/ui";
import { apiRequest, projectPath, type Policy, type PolicyPublication, type PolicyVersion, type Project } from "@/lib/api";
import { atlanticExample } from "@/lib/atlantic-example";
import { datetime, errorMessage, phrs } from "@/lib/format";
import { useResource } from "@/lib/use-resource";
import { viewHref } from "@/lib/views";

const initialPolicy: Policy = {
  enabled: false,
  allowAnyWallet: false,
  wallets: [],
  calls: [{ target: "", selector: "" }],
  walletDailyLimit: 5,
  walletWeeklyLimit: 15,
  projectDailyLimit: 20,
  projectWeeklyLimit: 100,
  dailyBudgetWei: "100000000000000000",
  weeklyBudgetWei: "500000000000000000",
  maxGas: "250000",
  maxFeePerGasWei: "20000000000",
};

const counts = [
  ["walletDailyLimit", "Wallet daily requests"],
  ["walletWeeklyLimit", "Wallet weekly requests"],
  ["projectDailyLimit", "Project daily requests"],
  ["projectWeeklyLimit", "Project weekly requests"],
] as const;

const amounts = [
  ["dailyBudgetWei", "Daily budget (wei)", "1"],
  ["weeklyBudgetWei", "Weekly budget (wei)", "1"],
  ["maxGas", "Gas limit per request", "21000"],
  ["maxFeePerGasWei", "Maximum fee per gas (wei)", "1"],
] as const;

function readPolicy(value: string): Policy {
  const parsed = JSON.parse(value) as Partial<Policy> | null;
  const matches = parsed && typeof parsed.enabled === "boolean" && typeof parsed.allowAnyWallet === "boolean"
    && Array.isArray(parsed.wallets) && parsed.wallets.every((wallet) => typeof wallet === "string")
    && Array.isArray(parsed.calls) && parsed.calls.every((call) => call && typeof call.target === "string" && typeof call.selector === "string")
    && counts.every(([key]) => typeof parsed[key] === "number") && amounts.every(([key]) => typeof parsed[key] === "string");
  if (!matches) throw new Error("Include all policy fields using the types in the example.");
  return parsed as Policy;
}

interface PolicyEditorProps {
  startPolicy: Policy;
  project: Project;
  onSaved: () => void;
}

function PolicyEditor({ startPolicy, project, onSaved }: PolicyEditorProps) {
  const [policy, setPolicy] = useState(startPolicy);
  const [wallets, setWallets] = useState(startPolicy.wallets.join("\n"));
  const [json, setJson] = useState("");
  const [mode, setMode] = useState<"visual" | "json">("visual");
  const [busy, setBusy] = useState<"save" | "validate">();
  const [error, setError] = useState("");
  const [version, setVersion] = useState<number>();
  const [valid, setValid] = useState(false);
  const cleanWallets = wallets.split(/[\s,]+/).filter(Boolean);

  function field<Key extends keyof Policy>(key: Key, value: Policy[Key]) {
    setPolicy((current) => ({ ...current, [key]: value }));
  }

  function switchMode(next: typeof mode) {
    if (next === mode) return;
    try {
      if (next === "json") {
        setJson(JSON.stringify({ ...policy, wallets: cleanWallets }, null, 2));
      } else {
        const parsed = readPolicy(json);
        setPolicy(parsed);
        setWallets(parsed.wallets.join("\n"));
      }
      setMode(next);
      setError("");
    } catch (issue) {
      setError(errorMessage(issue));
    }
  }

  function updateCall(index: number, key: "target" | "selector", value: string) {
    field("calls", policy.calls.map((call, position) => index === position ? { ...call, [key]: value } : call));
  }

  function addExampleCall() {
    const example = { target: atlanticExample.address, selector: atlanticExample.selector };
    setPolicy((current) => {
      const existing = current.calls.some(({ target, selector }) => target.toLowerCase() === example.target.toLowerCase() && selector.toLowerCase() === example.selector);
      if (existing) return { ...current, enabled: true };
      const calls = current.calls.filter(({ target, selector }) => target || selector);
      return calls.length < 100 ? { ...current, enabled: true, calls: [...calls, example] } : current;
    });
    setValid(false);
  }

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const submitter = event.nativeEvent instanceof SubmitEvent ? event.nativeEvent.submitter : null;
    const validate = submitter?.getAttribute("value") === "validate";
    setBusy(validate ? "validate" : "save");
    setError("");
    setVersion(undefined);
    setValid(false);
    try {
      const input = mode === "json" ? readPolicy(json) : { ...policy, wallets: cleanWallets };
      const path = projectPath(project.id) + "/policies";
      const request = { method: "POST" as const, body: { policy: input } };
      if (validate) {
        await apiRequest(path + "/validate", request);
        setValid(true);
      } else {
        const result = await apiRequest<{ version: PolicyVersion }>(path, request);
        setVersion(result.version.version);
        onSaved();
      }
    } catch (issue) {
      setError(errorMessage(issue));
    } finally {
      setBusy(undefined);
    }
  }

  return (
    <form className="panel stack form-panel" onSubmit={save}>
      <div className="section-heading">
        <div><h2>Policy builder</h2><p className="muted">Validate your rules and save a version.</p></div>
        <div className="segmented" aria-label="Policy editor mode">
          <button type="button" aria-pressed={mode === "visual"} onClick={() => switchMode("visual")}><SlidersHorizontal size={14} aria-hidden="true" /> Visual</button>
          <button type="button" aria-pressed={mode === "json"} onClick={() => switchMode("json")}><FileJson size={14} aria-hidden="true" /> JSON</button>
        </div>
      </div>
      {mode === "json" ? (
        <label className="field"><span>Policy JSON</span><textarea className="mono json-editor" value={json} onChange={(event) => setJson(event.target.value)} spellCheck={false} rows={17} required /></label>
      ) : (
        <>
          <fieldset className="form-group">
            <legend>Eligible wallets</legend>
            <label className="check"><input type="checkbox" checked={policy.enabled} onChange={(event) => field("enabled", event.target.checked)} /> Enable sponsorship in this policy</label>
            <label className="check"><input type="checkbox" checked={policy.allowAnyWallet} onChange={(event) => field("allowAnyWallet", event.target.checked)} /> Allow every wallet</label>
            <label className="field"><span>Wallet allowlist</span><small>Enter one Atlantic address per line.</small><textarea className="mono" rows={4} value={wallets} onChange={(event) => setWallets(event.target.value)} spellCheck={false} required={!policy.allowAnyWallet} /></label>
          </fieldset>
          <fieldset className="form-group">
            <legend>Allowed calls</legend>
            <div className="workflow-inline">
              <p className="muted small">Start with {atlanticExample.name} {atlanticExample.signature} on Atlantic.</p>
              <button className="button button-small button-soft" type="button" onClick={addExampleCall} disabled={project.archived || policy.calls.length >= 100}><FlaskConical size={15} aria-hidden="true" /> Use test call</button>
            </div>
            {policy.calls.map((call, index) => (
              <div key={index} className="call-row">
                <label className="field"><span>Contract address {index + 1}</span><input className="mono" value={call.target} onChange={(event) => updateCall(index, "target", event.target.value)} pattern="0x[0-9A-Fa-f]{40}" placeholder="0x…" required /></label>
                <label className="field"><span>Function selector {index + 1}</span><input className="mono" value={call.selector} onChange={(event) => updateCall(index, "selector", event.target.value)} pattern="0x[0-9A-Fa-f]{8}" placeholder="0xcc10e252" required /></label>
                <button type="button" className="button icon-button call-remove" aria-label={"Remove call " + (index + 1)} onClick={() => field("calls", policy.calls.filter((_, position) => index !== position))} disabled={policy.calls.length === 1}><X size={17} aria-hidden="true" /></button>
              </div>
            ))}
            <button className="button button-small" type="button" onClick={() => field("calls", [...policy.calls, { target: "", selector: "" }])} disabled={policy.calls.length >= 100}><Plus size={15} aria-hidden="true" /> Add call</button>
          </fieldset>
          <fieldset className="form-group">
            <legend>Request limits and fee ceilings</legend>
            <div className="field-grid">
              {counts.map(([key, label]) => (
                <label className="field" key={key}><span>{label}</span><input type="number" min={1} max={1_000_000_000} step={1} value={policy[key] || ""} onChange={(event) => field(key, event.target.valueAsNumber || 0)} required /></label>
              ))}
              {amounts.map(([key, label]) => (
                <label className="field" key={key}><span>{label}</span><input className="mono" inputMode="numeric" pattern="[0-9]+" maxLength={78} value={policy[key]} onChange={(event) => field(key, event.target.value)} required />{(key === "dailyBudgetWei" || key === "weeklyBudgetWei") && <small className="field-hint">{phrs(policy[key])}</small>}</label>
              ))}
            </div>
          </fieldset>
        </>
      )}
      {error ? <Notice tone="negative">{error}</Notice> : null}
      {valid ? <Notice tone="positive">Policy validation passed.</Notice> : null}
      {version !== undefined ? <Notice tone="positive">Policy version {version} saved.</Notice> : null}
      <div className="button-row">
        <button className="button button-primary" disabled={Boolean(busy) || project.archived}>{busy === "save" ? "Saving version…" : "Save policy version"} <ArrowRight size={16} aria-hidden="true" /></button>
        <button className="button" value="validate" disabled={Boolean(busy)}><CircleCheck size={16} aria-hidden="true" /> {busy === "validate" ? "Validating…" : "Validate policy"}</button>
      </div>
    </form>
  );
}

export function Flow({ project, onSave }: { project: Project; onSave: (updated?: Project) => void }) {
  const resource = useResource<{ policies: PolicyVersion[] }>(projectPath(project.id) + "/policies");
  const policies = resource.data?.policies ?? [];
  const [editing, setEditing] = useState<PolicyVersion>();
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState<{ text: string; error?: boolean }>();
  const root = projectPath(project.id) + "/policies";
  const pending = project.pendingPolicyVersion;
  const next = policies.find(({ version }) => version > (project.activeVersion ?? 0));
  const candidate = pending ?? next?.version;
  const submitted = policies.find(({ version }) => version === pending)?.submissionHash;
  const sim = viewHref("sim", project.id);

  async function publication(version: number, cancel = false) {
    setBusy(true);
    setStatus(undefined);
    try {
      if (cancel) {
        const { project: updated } = await apiRequest<{ project: Project }>(root + "/" + version + "/publish", { method: "DELETE" });
        onSave(updated);
        setStatus({ text: updated.activeVersion === version ? "Version " + version + " is already active." : "Publication request cancelled. The draft is saved." });
        return;
      }
      const { project: updated, state } = await apiRequest<PolicyPublication>(root + "/" + version + "/publish", { method: "POST" });
      setStatus({ text: state === "active" ? "Policy version " + version + " is active on Atlantic." : "Version " + version + " was added to the publication queue." });
      resource.refresh();
      onSave(updated);
    } catch (issue) {
      setStatus({ text: errorMessage(issue), error: true });
      onSave();
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="page-stack">
      <PageHeader title="SponsorFlow" description="Define who can request sponsorship, which calls are eligible, and the maximum gas exposure." />
      {project.archived ? <Notice>Restore this project in SponsorHub to make policy changes.</Notice> : null}
      {candidate && !project.archived ? (
        <section className="workflow-banner" aria-labelledby="publication-heading">
          <span className="icon-tile"><Rocket size={20} aria-hidden="true" /></span>
          <div className="workflow-copy">
            <h2 id="publication-heading">{pending ? "Publication requested for version " + pending : "Publish version " + candidate}</h2>
            <p>{submitted ? "The policy transaction has been submitted. SponsorOS checks Atlantic for confirmation." : pending ? "SponsorOS manages the provider and retries publication when your project’s sponsorship is ready. You can preview the saved rules while it waits." : "SponsorOS submits the policy through its managed provider and marks it active after Atlantic confirms it."}</p>
            {submitted ? <TxLink hash={submitted} label="View submitted publication" /> : null}
            <div className="button-row">
              <button className="button button-primary" type="button" disabled={busy} onClick={() => publication(candidate)}>{pending ? <Clock3 size={16} aria-hidden="true" /> : <Rocket size={16} aria-hidden="true" />}{busy ? "Checking publication…" : pending ? "Check publication" : "Publish policy"}</button>
              <Link href={sim + "&version=" + candidate} className="button button-soft"><FlaskConical size={16} aria-hidden="true" /> Preview saved rules</Link>
              {pending && !submitted ? <button className="button button-quiet" type="button" disabled={busy} onClick={() => publication(pending, true)}>Cancel request</button> : null}
              {pending && !submitted && next && next.version > pending ? <button className="button button-quiet" type="button" disabled={busy} onClick={() => publication(next.version)}>Request version {next.version} instead</button> : null}
            </div>
          </div>
          <Badge tone="notice">{submitted ? "Awaiting confirmation" : pending ? "Publication queued" : "Saved draft"}</Badge>
        </section>
      ) : null}
      {status ? <Notice tone={status.error ? "negative" : "positive"}>{status.text}</Notice> : null}
      {resource.error ? <Notice tone="negative">{resource.error} <button className="text-link" type="button" onClick={resource.refresh}>Retry</button></Notice> : null}
      {resource.loading ? <Loading>Loading policy versions</Loading> : null}
      {resource.data ? (
        <PolicyEditor key={editing?.version ?? "current"} startPolicy={editing?.policy ?? policies[0]?.policy ?? initialPolicy} project={project} onSaved={resource.refresh} />
      ) : null}
      <section className="panel stack">
        <div className="section-heading"><div><h2>Policy history</h2><p className="muted">Each saved version is preserved with its activation evidence.</p></div>{project.activeVersion ? <Badge tone="positive">Active v{project.activeVersion}</Badge> : null}</div>
        {resource.data && !policies.length ? <EmptyState title="No policy versions yet">Save a version with the builder above.</EmptyState> : null}
        {policies.length ? (
          <ul className="record-list">
            {policies.map((item) => (
              <li key={item.version}>
                <div><strong>Version {item.version}</strong><p className="muted small">{datetime(item.createdAt)}</p>{item.activationHash ? <TxLink hash={item.activationHash} label="Activation transaction" /> : null}</div>
                <div className="button-row">
                  <Link className="button button-small" href={sim + "&version=" + item.version}><FlaskConical size={14} aria-hidden="true" /> Preview</Link>
                  <button className="button button-small" type="button" onClick={() => setEditing(item)}>Use in builder</button>
                  {item.version === project.activeVersion ? <Badge tone="positive">Active</Badge> : <Badge tone={item.version === pending ? "notice" : "neutral"}>{item.version === pending ? "Queued" : item.activationHash ? "Published" : "Draft"}</Badge>}
                </div>
              </li>
            ))}
          </ul>
        ) : null}
      </section>
    </div>
  );
}
