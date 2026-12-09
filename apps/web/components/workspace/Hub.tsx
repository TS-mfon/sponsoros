"use client";

import { Archive, ArrowRight, FolderClosed, FolderPlus, KeyRound, Radar, RotateCcw, Settings2, SlidersHorizontal } from "lucide-react";
import Link from "next/link";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { CopyButton } from "@/components/CopyButton";
import { Badge, DefinitionList, EmptyState, External, Loading, Notice, PageHeader, TxLink } from "@/components/ui";
import { apiRequest, projectPath, type AccessKey, type PolicyVersion, type Project } from "@/lib/api";
import { datetime, errorMessage, externalUrl } from "@/lib/format";
import { useResource } from "@/lib/use-resource";
import { viewHref } from "@/lib/views";

interface HubProps {
  project?: Project;
  projects: Project[];
  onSelect: (id: string) => void;
  onSave: (project?: Project) => void;
}

function ProjectForm({ project, onSave, onCancel }: { project?: Project; onSave: HubProps["onSave"]; onCancel?: () => void }) {
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ text: string; error?: boolean }>();

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const body = {
      name: String(form.get("name") ?? "").trim(),
      description: String(form.get("description") ?? "").trim(),
      dappUrl: String(form.get("dappUrl") ?? "").trim() || null,
    };
    setMessage(undefined);
    setBusy(true);
    try {
      const result = await apiRequest<{ project: Project }>(project ? projectPath(project.id) : "/projects", { method: project ? "PATCH" : "POST", body });
      onSave(result.project);
      setMessage({ text: project ? "Project changes saved." : "Project created." });
    } catch (issue) {
      setMessage({ text: errorMessage(issue), error: true });
    } finally {
      setBusy(false);
    }
  }

  return (
    <form className="panel stack form-panel" onSubmit={save}>
      <div className="section-heading"><h2 className="inline-title">{project ? <Settings2 size={19} aria-hidden="true" /> : <FolderPlus size={19} aria-hidden="true" />}{project ? "Project settings" : "Create a project"}</h2></div>
      <label className="field"><span>Project name</span><input name="name" required maxLength={80} defaultValue={project?.name} autoFocus={Boolean(onCancel)} /></label>
      <label className="field"><span>Description <small>Optional</small></span><textarea name="description" maxLength={500} rows={3} defaultValue={project?.description ?? ""} /></label>
      <label className="field"><span>App URL <small>Optional</small></span><input name="dappUrl" type="url" maxLength={512} defaultValue={project?.dappUrl ?? ""} placeholder="https://example.com" /></label>
      {message ? <Notice tone={message.error ? "negative" : "positive"}>{message.text}</Notice> : null}
      <div className="button-row">
        <button className="button button-primary" disabled={busy}>{busy ? "Saving…" : project ? "Save project settings" : "Create project"}</button>
        {onCancel ? <button className="button" type="button" onClick={onCancel}>Cancel</button> : null}
      </div>
    </form>
  );
}

function AccessKeys({ project }: { project: Project }) {
  const section = useRef<HTMLElement>(null);
  const url = projectPath(project.id) + "/keys";
  const resource = useResource<{ keys: AccessKey[] }>(url);
  const [secret, setSecret] = useState("");
  const [message, setMessage] = useState<{ text: string; error?: boolean }>();
  const [busy, setBusy] = useState(false);
  const [confirm, setConfirm] = useState<string>();

  useEffect(() => {
    if (window.location.hash === "#api-keys") section.current?.scrollIntoView();
  }, []);

  async function createKey(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const name = String(new FormData(form).get("name") ?? "").trim();
    setBusy(true);
    setMessage(undefined);
    try {
      const result = await apiRequest<{ key: AccessKey; secret: string }>(url, { method: "POST", body: { name } });
      form.reset();
      setSecret(result.secret);
      resource.refresh();
    } catch (issue) {
      setMessage({ text: errorMessage(issue), error: true });
    } finally {
      setBusy(false);
    }
  }

  async function revoke(id: string) {
    setBusy(true);
    setMessage(undefined);
    try {
      await apiRequest(url + "/" + encodeURIComponent(id), { method: "DELETE" });
      setConfirm(undefined);
      setMessage({ text: "API key revoked." });
      resource.refresh();
    } catch (issue) {
      setMessage({ text: errorMessage(issue), error: true });
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="panel stack" id="api-keys" ref={section}>
      <div className="section-heading"><div><h2 className="inline-title"><KeyRound size={19} aria-hidden="true" />API keys</h2><p className="muted">Project keys authenticate SDK requests. Keep them in server-side code.</p></div></div>
      {project.archived ? null : (
        <form className="inline-form" onSubmit={createKey}>
          <label className="field"><span>Key name</span><input name="name" maxLength={80} placeholder="Server integration" required /></label>
          <button className="button button-primary" disabled={busy}><KeyRound size={16} aria-hidden="true" />{busy ? "Working…" : "Create API key"}</button>
        </form>
      )}
      {secret ? (
        <div className="secret-panel stack" role="status">
          <strong>Copy your new key</strong><p className="muted small">This is the only time the full key appears.</p>
          <code>{secret}</code>
          <div className="button-row"><CopyButton value={secret} label="Copy API key" /><button className="button button-small" type="button" onClick={() => setSecret("")}>Done</button></div>
        </div>
      ) : null}
      {message ? <Notice tone={message.error ? "negative" : "positive"}>{message.text}</Notice> : null}
      {resource.loading ? <Loading>Loading API keys</Loading> : resource.error ? <Notice tone="negative">{resource.error} <button className="text-link" onClick={resource.refresh} type="button">Retry</button></Notice> : null}
      {resource.data && !resource.data.keys.length ? <EmptyState title="No API keys yet">Create a project key to use SponsorKit.</EmptyState> : null}
      {resource.data?.keys.length ? (
        <ul className="record-list">{resource.data.keys.map((key) => (
          <li key={key.id}>
            <div><strong>{key.name}</strong><p className="muted small">{key.prefix ? <code>{key.prefix} · </code> : null}{datetime(key.createdAt)}</p></div>
            {key.revokedAt ? <Badge tone="notice">Revoked</Badge> : confirm === key.id ? (
              <div className="button-row"><button className="button button-danger button-small" type="button" onClick={() => revoke(key.id)} disabled={busy}>Confirm revoke</button><button className="button button-small" type="button" onClick={() => setConfirm(undefined)} disabled={busy}>Cancel</button></div>
            ) : <button className="button button-small" type="button" onClick={() => setConfirm(key.id)} disabled={busy}>Revoke key</button>}
          </li>
        ))}</ul>
      ) : null}
    </section>
  );
}

function ArchiveProject({ project, onSave }: { project: Project; onSave: HubProps["onSave"] }) {
  const [confirm, setConfirm] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function changeArchived() {
    setBusy(true);
    setError("");
    try {
      const result = await apiRequest<{ project: Project }>(projectPath(project.id), { method: "PATCH", body: { archived: !project.archived } });
      setConfirm(false);
      onSave(result.project);
    } catch (issue) {
      setError(errorMessage(issue));
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="panel stack">
      <div className="section-heading"><div><h2 className="inline-title">{project.archived ? <RotateCcw size={19} aria-hidden="true" /> : <Archive size={19} aria-hidden="true" />}{project.archived ? "Restore project" : "Archive project"}</h2><p className="muted">{project.archived ? "Restore project access and policy editing." : "Archiving stops new sponsorship requests and preserves transaction history."}</p></div></div>
      {error ? <Notice tone="negative">{error}</Notice> : null}
      <div className="button-row">
        {confirm ? (
          <>
            <button className={"button " + (project.archived ? "button-primary" : "button-danger")} type="button" onClick={changeArchived} disabled={busy}>{busy ? "Saving…" : project.archived ? "Confirm restore" : "Confirm archive"}</button>
            <button className="button" type="button" onClick={() => setConfirm(false)} disabled={busy}>Cancel</button>
          </>
        ) : <button className="button" type="button" onClick={() => setConfirm(true)}>{project.archived ? "Restore project" : "Archive project"}</button>}
      </div>
    </section>
  );
}

function ProjectDetails({ project }: { project: Project }) {
  const appUrl = externalUrl(project.dappUrl);
  const versions = useResource<{ policies: PolicyVersion[] }>(projectPath(project.id) + "/policies");
  const latest = versions.data?.policies[0]?.version;
  const draft = latest && latest > (project.activeVersion ?? 0) ? latest : undefined;
  const pending = project.pendingPolicyVersion;
  const submitted = versions.data?.policies.find(({ submissionHash, activationHash }) => submissionHash && !activationHash);
  const pendingCopy = submitted ? `Version ${submitted.version} was submitted for activation.` : pending ? `Version ${pending} is queued for publication.` : "";
  const draftCopy = draft ? `Draft version ${draft} is saved for editing and testing.` : "Create a draft in SponsorFlow to configure and test your policy.";
  const showPolicyState = submitted || pending || draft || project.activeVersion === null;

  return (
    <section className="panel panel-accent stack">
      <div className="section-heading">
        <div>
          <h2 className="inline-title"><FolderClosed size={19} aria-hidden="true" />Project details</h2>
          <p className="muted breakable">{project.name}</p>
        </div>
        {project.archived || project.paused ? <Badge tone="notice">{project.archived ? "Archived" : "Paused"}</Badge> : null}
      </div>
      <DefinitionList entries={[
        { name: "Project ID", value: <span className="mono breakable">{project.id}</span> },
        { name: "Published policy", value: project.activeVersion ? `Version ${project.activeVersion}` : "No published policy" },
        { name: "Created", value: datetime(project.createdAt) },
        { name: "App URL", value: appUrl ? <External href={appUrl}>Open app</External> : "—" },
      ]} />
      {showPolicyState ? (
        <div className="project-policy-summary">
          <SlidersHorizontal size={18} aria-hidden="true" />
          <div>
            <strong>{submitted ? "Awaiting Atlantic confirmation" : pending ? "Publication queued" : draft ? "Policy draft saved" : "Policy setup"}</strong>
            {versions.loading && !pending ? <Loading>Checking policy drafts</Loading> : null}
            {versions.error && !pending ? <p className="muted">Policy drafts are unavailable. <button className="text-link" onClick={versions.refresh} type="button">Retry</button></p> : null}
            {pending || versions.data ? <p className="muted">{submitted || pending ? pendingCopy : draftCopy} The published policy appears here after confirmation on Atlantic.</p> : null}
            {submitted ? <TxLink hash={submitted.submissionHash} label="View submitted activation" /> : null}
          </div>
        </div>
      ) : null}
      <div className="button-row">
        <Link className="button button-soft button-small" href={viewHref("flow", project.id)}><SlidersHorizontal size={15} aria-hidden="true" />Open SponsorFlow</Link>
        <Link className="button button-small" href="#api-keys"><KeyRound size={15} aria-hidden="true" />Manage API keys</Link>
        <Link className="button button-small" href={viewHref("watch", project.id)}><Radar size={15} aria-hidden="true" />View project activity</Link>
        <CopyButton value={project.id} label="Copy project ID" />
      </div>
    </section>
  );
}

export function Hub({ project, projects, onSave, onSelect }: HubProps) {
  const [creating, setCreating] = useState(false);

  function created(next?: Project) {
    setCreating(false);
    onSave(next);
  }

  return (
    <div className="page-stack">
      <PageHeader title="SponsorHub" description="Manage your projects and the credentials that connect them to SponsorKit.">
        {projects.length > 0 && !creating ? <button className="button button-primary" type="button" onClick={() => setCreating(true)}><FolderPlus size={17} aria-hidden="true" /> New project</button> : null}
      </PageHeader>
      {projects.length ? (
        <section className="panel stack">
          <div className="section-heading"><h2>Projects</h2><Badge>{projects.length}</Badge></div>
          <ul className="record-list">{projects.map((item) => (
            <li key={item.id}>
              <div className="hub-project-row">
                <span className="icon-tile"><FolderClosed size={17} aria-hidden="true" /></span>
                <div><strong>{item.name}</strong><p className="muted small">{item.description || "Created " + datetime(item.createdAt)}</p></div>
              </div>
              {item.id === project?.id ? <Badge tone="positive">Selected</Badge> : <button className="button button-small" type="button" onClick={() => onSelect(item.id)}>Open project <ArrowRight size={14} aria-hidden="true" /></button>}
            </li>
          ))}</ul>
        </section>
      ) : null}
      {creating || !project ? <ProjectForm onSave={created} onCancel={project ? () => setCreating(false) : undefined} /> : null}
      {project && !creating ? (
        <>
          <ProjectDetails project={project} />
          {!project.archived ? <ProjectForm key={project.id} project={project} onSave={onSave} /> : null}
          <AccessKeys project={project} />
          <ArchiveProject project={project} onSave={onSave} />
        </>
      ) : null}
    </div>
  );
}
