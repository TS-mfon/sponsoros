"use client";

import { ChevronDown, CircleCheck, Clock3, FileJson, FlaskConical, Plus, Rocket, SlidersHorizontal, X } from "lucide-react";
import Link from "next/link";
import { useState, type FormEvent } from "react";
import { Badge, EmptyState, Loading, Notice, PageHeader, TxLink, type Tone } from "@/components/ui";
import { ApiError, apiRequest, projectPath, type Policy, type PolicyVersion, type Project, type Readiness } from "@/lib/api";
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

type EditorAction = "validate" | "draft" | "save-activate";
type PublicationAction = "activate" | "check" | "cancel";
type PolicyFeedback = { text: string; tone: Tone };

interface PolicyEditorProps {
  startPolicy: Policy;
  project: Project;
  operation?: EditorAction | PublicationAction;
  canActivate: boolean;
  feedback?: PolicyFeedback;
  onEdit: () => void;
  onSubmitPolicy: (policy: Policy, action: EditorAction) => void;
}

function PolicyEditor({ startPolicy, project, operation, canActivate, feedback, onEdit, onSubmitPolicy }: PolicyEditorProps) {
  const [policy, setPolicy] = useState(startPolicy);
  const [wallets, setWallets] = useState(startPolicy.wallets.join("\n"));
  const [json, setJson] = useState("");
  const [mode, setMode] = useState<"visual" | "json">("visual");
  const [advanced, setAdvanced] = useState(false);
  const [error, setError] = useState("");
  const cleanWallets = wallets.split(/[\s,]+/).filter(Boolean);

  function clearFeedback() {
    setError("");
    onEdit();
  }

  function field<Key extends keyof Policy>(key: Key, value: Policy[Key]) {
    setPolicy((current) => ({ ...current, [key]: value }));
    clearFeedback();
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
      clearFeedback();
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
    clearFeedback();
  }

  function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (operation) return;
    const submitter = event.nativeEvent instanceof SubmitEvent ? event.nativeEvent.submitter : null;
    const value = submitter?.getAttribute("value");
    const action = value === "validate" || value === "save-activate" ? value : "draft";
    if ((action !== "validate" && project.archived) || (action === "save-activate" && !canActivate)) return;
    clearFeedback();
    try {
      onSubmitPolicy(mode === "json" ? readPolicy(json) : { ...policy, wallets: cleanWallets }, action);
    } catch (issue) {
      setError(errorMessage(issue));
    }
  }

  function showInvalidField(event: FormEvent<HTMLFormElement>) {
    const field = event.currentTarget.querySelector<HTMLInputElement | HTMLTextAreaElement>("input:invalid, textarea:invalid");
    if (!field || field !== event.target) return;
    const label = field.labels?.item(0)?.querySelector("span")?.textContent;
    onEdit();
    setError(label ? label + ". " + field.validationMessage : field.validationMessage);
  }

  function requestLimit([key, label]: (typeof counts)[number]) {
    return <label className="field" key={key}><span>{label}</span><input type="number" min={1} max={1_000_000_000} step={1} value={policy[key] || ""} onChange={(event) => field(key, event.target.valueAsNumber || 0)} required /></label>;
  }

  return (
    <form className="panel stack form-panel" onSubmit={save} onInvalid={showInvalidField}>
      <div className="section-heading">
        <div><h2>Policy builder</h2><p className="muted">Validate your rules, save a draft, or send a saved version to Atlantic for activation.</p></div>
        <div className="segmented" aria-label="Policy editor mode">
          <button type="button" aria-pressed={mode === "visual"} onClick={() => switchMode("visual")}><SlidersHorizontal size={14} aria-hidden="true" /> Visual</button>
          <button type="button" aria-pressed={mode === "json"} onClick={() => switchMode("json")}><FileJson size={14} aria-hidden="true" /> JSON</button>
        </div>
      </div>
      {mode === "json" ? (
        <label className="field"><span>Policy JSON</span><textarea className="mono json-editor" value={json} onChange={(event) => { setJson(event.target.value); clearFeedback(); }} spellCheck={false} rows={17} required /></label>
      ) : (
        <>
          <fieldset className="form-group">
            <legend>Eligible wallets</legend>
            <label className="check"><input type="checkbox" checked={policy.enabled} onChange={(event) => field("enabled", event.target.checked)} /> Enable sponsorship in this policy</label>
            <label className="check"><input type="checkbox" checked={policy.allowAnyWallet} onChange={(event) => field("allowAnyWallet", event.target.checked)} /> Allow every wallet</label>
            <label className="field"><span>Wallet allowlist</span><small>Enter one Atlantic address per line.</small><textarea className="mono" rows={4} value={wallets} onChange={(event) => { setWallets(event.target.value); clearFeedback(); }} spellCheck={false} required={!policy.allowAnyWallet} /></label>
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
            <legend>Quotas</legend>
            <p className="muted small">Daily quotas reset at 00:00 UTC.</p>
            <div className="field-grid">
              {counts.filter(([key]) => key.endsWith("DailyLimit")).map(requestLimit)}
            </div>
            <div className="button-row">
              <button type="button" className="button button-small policy-advanced-toggle" aria-expanded={advanced} aria-controls="policy-advanced-limits" onClick={() => setAdvanced((open) => !open)}>
                Advanced limits <ChevronDown size={15} aria-hidden="true" />
              </button>
            </div>
            <div id="policy-advanced-limits" hidden={!advanced}>
              {advanced ? (
                <div className="field-grid">
                  {counts.filter(([key]) => key.endsWith("WeeklyLimit")).map(requestLimit)}
                  {amounts.map(([key, label]) => (
                    <label className="field" key={key}><span>{label}</span><input className="mono" inputMode="numeric" pattern="[0-9]+" maxLength={78} value={policy[key]} onChange={(event) => field(key, event.target.value)} required />{(key === "dailyBudgetWei" || key === "weeklyBudgetWei") && <small className="field-hint">{phrs(policy[key])}</small>}</label>
                  ))}
                </div>
              ) : null}
            </div>
          </fieldset>
        </>
      )}
      {error ? <Notice tone="negative">{error}</Notice> : null}
      {feedback ? <Notice tone={feedback.tone}>{feedback.text}</Notice> : null}
      <div className="button-row">
        <button className="button button-soft" type="submit" value="draft" disabled={Boolean(operation) || project.archived}>{operation === "draft" ? "Saving draft…" : "Save draft"}</button>
        <button className="button button-primary" type="submit" value="save-activate" disabled={Boolean(operation) || !canActivate}><Rocket size={16} aria-hidden="true" /> {operation === "save-activate" ? "Saving and activating…" : "Save and activate"}</button>
        <button className="button" type="submit" value="validate" disabled={Boolean(operation)}><CircleCheck size={16} aria-hidden="true" /> {operation === "validate" ? "Validating…" : "Validate policy"}</button>
      </div>
    </form>
  );
}

export function Flow({ project, onSave }: { project: Project; onSave: (updated?: Project) => void }) {
  const path = projectPath(project.id);
  const root = path + "/policies";
  const resource = useResource<{ policies: PolicyVersion[] }>(root);
  const readiness = useResource<Readiness>("/readiness");
  const policies = resource.data?.policies ?? [];
  const [editing, setEditing] = useState<PolicyVersion>();
  const [operation, setOperation] = useState<EditorAction | PublicationAction>();
  const [editorFeedback, setEditorFeedback] = useState<PolicyFeedback>();
  const [publicationFeedback, setPublicationFeedback] = useState<PolicyFeedback>();
  const pending = project.pendingPolicyVersion;
  const next = policies.find(({ version }) => version > (project.activeVersion ?? 0));
  const submitted = policies.find(({ submissionHash, activationHash }) => submissionHash && !activationHash);
  const candidate = submitted?.version ?? pending ?? next?.version;
  const checking = Boolean(pending || submitted);
  const canPublish = readiness.data?.policyPublication === true;
  const canActivate = canPublish && !project.archived && !submitted;
  const sim = viewHref("sim", project.id);

  function refresh(updated?: Project) {
    resource.refresh();
    readiness.refresh();
    onSave(updated);
  }

  async function activate(version: number): Promise<{ project?: Project; feedback: PolicyFeedback }> {
    try {
      const { project: updated } = await apiRequest<{ project: Project }>(root + "/" + version + "/activate", { method: "POST" });
      if (updated.activeVersion !== version) throw new Error("SponsorOS could not verify the active policy version.");
      return { project: updated, feedback: { text: "Policy version " + version + " is active on Atlantic.", tone: "positive" } };
    } catch (issue) {
      if (issue instanceof ApiError && issue.code === "PUBLICATION_PENDING") {
        return { feedback: { text: "Policy version " + version + " was submitted and is awaiting Atlantic confirmation.", tone: "notice" } };
      }
      throw issue;
    }
  }

  async function submitPolicy(policy: Policy, action: EditorAction) {
    setOperation(action);
    setEditorFeedback(undefined);
    const request = { method: "POST" as const, body: { policy } };
    let saved: number | undefined;
    let updated: Project | undefined;
    try {
      if (action === "validate") {
        await apiRequest(root + "/validate", request);
        setEditorFeedback({ text: "Policy validation passed.", tone: "positive" });
        return;
      }
      const { version } = await apiRequest<{ version: PolicyVersion }>(root, request);
      saved = version.version;
      resource.replace({ policies: [version, ...policies.filter((item) => item.version !== saved)] });
      if (action === "save-activate") {
        const result = await activate(saved);
        updated = result.project;
        setEditorFeedback(result.feedback);
      } else {
        setEditorFeedback({ text: "Policy version " + saved + " saved as a draft.", tone: "positive" });
      }
    } catch (issue) {
      const text = (saved ? "Policy version " + saved + " was saved. " : "") + errorMessage(issue);
      setEditorFeedback({ text, tone: "negative" });
    } finally {
      if (action !== "validate") refresh(updated);
      setOperation(undefined);
    }
  }

  async function publication(version: number, action: PublicationAction) {
    setOperation(action);
    setPublicationFeedback(undefined);
    let updated: Project | undefined;
    try {
      if (action === "cancel") {
        ({ project: updated } = await apiRequest<{ project: Project }>(root + "/" + version + "/publish", { method: "DELETE" }));
        const text = updated.activeVersion === version ? "Version " + version + " is already active." : "Publication request cancelled. The draft is saved.";
        setPublicationFeedback({ text, tone: "positive" });
      } else {
        const result = await activate(version);
        updated = result.project;
        setPublicationFeedback(result.feedback);
      }
    } catch (issue) {
      setPublicationFeedback({ text: errorMessage(issue), tone: "negative" });
    } finally {
      refresh(updated);
      setOperation(undefined);
    }
  }

  return (
    <div className="page-stack">
      <PageHeader title="SponsorFlow" description="Define who can request sponsorship, which calls are eligible, and the maximum gas exposure." />
      {project.archived ? <Notice>Restore this project in SponsorHub to make policy changes.</Notice> : null}
      {!project.archived && readiness.loading ? <Loading>Checking Atlantic capabilities</Loading> : null}
      {!project.archived && !readiness.loading && !canPublish ? (
        <Notice>Policy activation is unavailable. You can save and preview drafts in SponsorSim. <button className="text-link" type="button" onClick={readiness.refresh}>Refresh provider status</button></Notice>
      ) : null}
      {!project.archived && canPublish && readiness.data?.live !== true ? (
        <Notice tone="neutral">Policy activation is available. Sponsored execution is awaiting SponsorOS setup.</Notice>
      ) : null}
      {candidate && !project.archived ? (
        <section className="workflow-banner" aria-labelledby="publication-heading">
          <span className="icon-tile"><Rocket size={20} aria-hidden="true" /></span>
          <div className="workflow-copy">
            <h2 id="publication-heading">{submitted ? "Awaiting Atlantic confirmation for version " + candidate : pending ? "Publication requested for version " + pending : "Activate version " + candidate}</h2>
            <p>{submitted ? "Check the submitted transaction to confirm this version on Atlantic." : pending ? "Check this publication request or preview the saved rules while it waits." : "Activation sends this saved version through the managed provider. It becomes active after Atlantic confirms the transaction."}</p>
            {submitted ? <TxLink hash={submitted.submissionHash} label="View submitted publication" /> : null}
            <div className="button-row">
              <button className="button button-primary" type="button" disabled={Boolean(operation) || (!checking && !canActivate)} onClick={() => publication(candidate, checking ? "check" : "activate")}>
                {checking ? <Clock3 size={16} aria-hidden="true" /> : <Rocket size={16} aria-hidden="true" />}
                {operation === "check" ? "Checking publication…" : operation === "activate" ? "Activating…" : checking ? "Check publication" : "Activate saved version"}
              </button>
              <Link href={sim + "&version=" + candidate} className="button button-soft"><FlaskConical size={16} aria-hidden="true" /> Preview saved rules</Link>
              {pending && !submitted ? <button className="button button-quiet" type="button" disabled={Boolean(operation)} onClick={() => publication(pending, "cancel")}>Cancel request</button> : null}
            </div>
          </div>
          <Badge tone="notice">{submitted ? "Awaiting confirmation" : pending ? "Publication queued" : "Saved draft"}</Badge>
        </section>
      ) : null}
      {publicationFeedback ? <Notice tone={publicationFeedback.tone}>{publicationFeedback.text}</Notice> : null}
      {resource.error ? <Notice tone="negative">{resource.error} <button className="text-link" type="button" onClick={resource.refresh}>Retry</button></Notice> : null}
      {resource.loading ? <Loading>Loading policy versions</Loading> : null}
      {resource.data ? (
        <PolicyEditor
          key={editing?.version ?? "current"}
          startPolicy={editing?.policy ?? policies[0]?.policy ?? initialPolicy}
          project={project}
          operation={operation}
          canActivate={canActivate}
          feedback={editorFeedback}
          onEdit={() => setEditorFeedback(undefined)}
          onSubmitPolicy={submitPolicy}
        />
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
                  <button className="button button-small" type="button" disabled={Boolean(operation)} onClick={() => { setEditing(item); setEditorFeedback(undefined); }}>Use in builder</button>
                  {item.version === project.activeVersion ? <Badge tone="positive">Active</Badge> : <Badge tone={item.version === pending || item.submissionHash ? "notice" : "neutral"}>{item.submissionHash ? "Awaiting confirmation" : item.version === pending ? "Queued" : item.activationHash ? "Published" : "Draft"}</Badge>}
                </div>
              </li>
            ))}
          </ul>
        ) : null}
      </section>
    </div>
  );
}
