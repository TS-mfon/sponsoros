"use client";

import { FolderPlus, KeyRound } from "lucide-react";
import Link from "next/link";
import { useState, type FormEvent } from "react";
import { CopyButton } from "@/components/CopyButton";
import { Badge, DefinitionList, EmptyState, External, Loading, Notice, PageHeader } from "@/components/ui";
import { apiRequest, projectPath, type AccessKey, type Project, type Role } from "@/lib/api";
import { datetime, errorMessage, externalUrl } from "@/lib/format";
import { useResource } from "@/lib/use-resource";
import { viewHref } from "@/lib/views";

interface HubProps {
  project?: Project;
  projects: Project[];
  role: Role;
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
      <div className="section-heading"><h2>{project ? "Project settings" : "Create a project"}</h2></div>
      <label className="field"><span>Project name</span><input name="name" required maxLength={80} defaultValue={project?.name} /></label>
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
  const url = projectPath(project.id) + "/keys";
  const resource = useResource<{ keys: AccessKey[] }>(url);
  const [secret, setSecret] = useState("");
  const [message, setMessage] = useState<{ text: string; error?: boolean }>();
  const [busy, setBusy] = useState(false);
  const [confirm, setConfirm] = useState<string>();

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
    <section className="panel stack">
      <div className="section-heading"><div><h2>API keys</h2><p className="muted">Project keys authenticate SDK requests. Keep them in server-side code.</p></div><KeyRound size={20} aria-hidden="true" /></div>
      {project.archived ? null : (
        <form className="inline-form" onSubmit={createKey}>
          <label className="field"><span>Key name</span><input name="name" maxLength={80} placeholder="Server integration" required /></label>
          <button className="button button-primary" disabled={busy}>{busy ? "Working…" : "Create API key"}</button>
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
      <div className="section-heading"><div><h2>{project.archived ? "Restore project" : "Archive project"}</h2><p className="muted">{project.archived ? "Restore project access and policy editing." : "Archiving stops new sponsorship requests and preserves transaction history."}</p></div></div>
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

export function Hub({ project, projects, role, onSave, onSelect }: HubProps) {
  const [creating, setCreating] = useState(false);
  const isOperator = role === "operator";
  const appUrl = externalUrl(project?.dappUrl ?? null);

  function created(next?: Project) {
    setCreating(false);
    onSave(next);
  }

  return (
    <div className="page-stack">
      <PageHeader title="SponsorHub" description="Manage your projects and the credentials that connect them to SponsorKit.">
        {isOperator && projects.length && !creating ? <button className="button button-primary" type="button" onClick={() => setCreating(true)}><FolderPlus size={17} aria-hidden="true" /> New project</button> : null}
      </PageHeader>
      {projects.length ? (
        <section className="panel stack">
          <div className="section-heading"><h2>Projects</h2><Badge>{projects.length}</Badge></div>
          <ul className="record-list">{projects.map((item) => (
            <li key={item.id}>
              <div><strong>{item.name}</strong><p className="muted small">{item.description || "Created " + datetime(item.createdAt)}</p></div>
              {item.id === project?.id ? <Badge tone="positive">Selected</Badge> : <button className="button button-small" type="button" onClick={() => onSelect(item.id)}>Open project</button>}
            </li>
          ))}</ul>
        </section>
      ) : null}
      {isOperator && (creating || !project) ? <ProjectForm onSave={created} onCancel={project ? () => setCreating(false) : undefined} /> : null}
      {project && !creating ? (
        <>
          <section className="panel stack">
            <div className="section-heading"><h2>Project details</h2><Badge tone={project.archived || project.paused ? "notice" : "neutral"}>{project.archived ? "Archived" : project.paused ? "Paused" : "Open"}</Badge></div>
            <DefinitionList entries={[
              { name: "Project ID", value: <span className="mono breakable">{project.id}</span> },
              { name: "Active policy", value: project.activeVersion ? "Version " + project.activeVersion : "None" },
              { name: "Created", value: datetime(project.createdAt) },
              { name: "App URL", value: appUrl ? <External href={appUrl}>Open app</External> : "—" },
            ]} />
            <div className="button-row">
              <CopyButton value={project.id} label="Copy project ID" />
              <Link className="button button-small" href={viewHref("flow", project.id)}>Manage project budgets</Link>
              <Link className="button button-small" href={viewHref("watch", project.id)}>View project activity</Link>
            </div>
          </section>
          {isOperator ? (
            <>
              {!project.archived ? <ProjectForm key={project.id} project={project} onSave={onSave} /> : null}
              <AccessKeys project={project} />
              <ArchiveProject project={project} onSave={onSave} />
            </>
          ) : <Notice tone="neutral">Sign in as an operator to create projects and manage API keys.</Notice>}
        </>
      ) : null}
    </div>
  );
}
