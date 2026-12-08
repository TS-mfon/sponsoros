"use client";

import { Plus, X } from "lucide-react";
import { useState, type FormEvent } from "react";
import { Badge, EmptyState, Loading, Notice, PageHeader, TxLink } from "@/components/ui";
import { apiRequest, projectPath, type Policy, type PolicyVersion, type Project } from "@/lib/api";
import { datetime, errorMessage } from "@/lib/format";
import { useResource } from "@/lib/use-resource";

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
  maxFeePerGasWei: "5000000000",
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
          <button type="button" aria-pressed={mode === "visual"} onClick={() => switchMode("visual")}>Visual</button>
          <button type="button" aria-pressed={mode === "json"} onClick={() => switchMode("json")}>JSON</button>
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
                <label className="field" key={key}><span>{label}</span><input className="mono" inputMode="numeric" pattern="[0-9]+" maxLength={78} value={policy[key]} onChange={(event) => field(key, event.target.value)} required /></label>
              ))}
            </div>
          </fieldset>
        </>
      )}
      {error ? <Notice tone="negative">{error}</Notice> : null}
      {valid ? <Notice tone="positive">Policy validation passed.</Notice> : null}
      {version !== undefined ? <Notice tone="positive">Policy version {version} saved.</Notice> : null}
      <div className="button-row">
        <button className="button button-primary" disabled={Boolean(busy) || project.archived}>{busy === "save" ? "Saving version…" : "Save policy version"}</button>
        <button className="button" value="validate" disabled={Boolean(busy)}>{busy === "validate" ? "Validating…" : "Validate policy"}</button>
      </div>
    </form>
  );
}

export function Flow({ project, onSave }: { project: Project; onSave: (updated?: Project) => void }) {
  const resource = useResource<{ policies: PolicyVersion[] }>(projectPath(project.id) + "/policies");
  const policies = resource.data?.policies ?? [];
  const [editing, setEditing] = useState<PolicyVersion>();
  const [confirmVersion, setConfirmVersion] = useState<number>();
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState<{ text: string; error?: boolean }>();

  async function activate(version: number) {
    setBusy(true);
    setStatus(undefined);
    try {
      const { project: updated } = await apiRequest<{ project: Project }>(projectPath(project.id) + "/policies/" + version + "/activate", { method: "POST" });
      setConfirmVersion(undefined);
      setStatus({ text: "Policy version " + version + " activated." });
      resource.refresh();
      onSave(updated);
    } catch (issue) {
      setStatus({ text: errorMessage(issue), error: true });
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="page-stack">
      <PageHeader title="SponsorFlow" description="Define who can request sponsorship, which calls are eligible, and the maximum gas exposure." />
      {project.archived ? <Notice>Restore this project in SponsorHub to make policy changes.</Notice> : null}
      {!project.archived && !project.liveSponsorship ? <Notice>Activating a policy requires hosted sponsorship for this project.</Notice> : null}
      {resource.error ? <Notice tone="negative">{resource.error} <button className="text-link" type="button" onClick={resource.refresh}>Retry</button></Notice> : null}
      {resource.loading ? <Loading>Loading policy versions</Loading> : null}
      {resource.data ? (
        <PolicyEditor key={editing?.version ?? "current"} startPolicy={editing?.policy ?? policies[0]?.policy ?? initialPolicy} project={project} onSaved={resource.refresh} />
      ) : null}
      <section className="panel stack">
        <div className="section-heading"><div><h2>Policy history</h2><p className="muted">Each saved version is preserved with its activation evidence.</p></div>{project.activeVersion ? <Badge tone="positive">Active v{project.activeVersion}</Badge> : null}</div>
        {resource.data && !policies.length ? <EmptyState title="No policy versions yet">Save a version with the builder above.</EmptyState> : null}
        {status ? <Notice tone={status.error ? "negative" : "positive"}>{status.text}</Notice> : null}
        {policies.length ? (
          <ul className="record-list">
            {policies.map((item) => (
              <li key={item.version}>
                <div><strong>Version {item.version}</strong><p className="muted small">{datetime(item.createdAt)}</p>{item.activationHash ? <TxLink hash={item.activationHash} label="Activation transaction" /> : null}</div>
                {confirmVersion === item.version && project.liveSponsorship && !project.archived ? (
                  <div className="button-row">
                    <button className="button button-small button-primary" type="button" onClick={() => activate(item.version)} disabled={busy}>Confirm activation</button>
                    <button className="button button-small" type="button" onClick={() => setConfirmVersion(undefined)} disabled={busy}>Cancel</button>
                  </div>
                ) : (
                  <div className="button-row">
                    <button className="button button-small" type="button" onClick={() => setEditing(item)}>Use in builder</button>
                    {item.version === project.activeVersion ? <Badge tone="positive">Active</Badge> : null}
                    {project.liveSponsorship && !project.archived && item.version > (project.activeVersion ?? 0) ? <button className="button button-small" type="button" onClick={() => setConfirmVersion(item.version)}>Activate version</button> : null}
                  </div>
                )}
              </li>
            ))}
          </ul>
        ) : null}
      </section>
    </div>
  );
}
