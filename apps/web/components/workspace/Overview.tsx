"use client";

import Link from "next/link";
import { ArrowRight, Braces, Check, FlaskConical, FolderPlus, RadioTower, Radar, RefreshCw, SlidersHorizontal } from "lucide-react";
import { Badge, DefinitionList, Loading, Notice } from "@/components/ui";
import { projectPath, type Activity, type PolicyVersion, type Project, type Readiness } from "@/lib/api";
import { phrs } from "@/lib/format";
import { useResource } from "@/lib/use-resource";
import { viewHref } from "@/lib/views";

interface OverviewProps {
  project?: Project;
  readiness?: Readiness;
  readinessError?: string;
  onRefresh: () => void;
}

function SetupGuide({ project, latestVersion }: { project?: Project; latestVersion?: number }) {
  const projectId = project?.id;
  const pendingVersion = project?.pendingPolicyVersion;
  const activeVersion = project?.activeVersion;
  const draftVersion = latestVersion && latestVersion > (activeVersion ?? 0) ? latestVersion : undefined;
  const hasPolicy = Boolean(draftVersion || activeVersion);
  const editable = project && !project.archived;
  const steps = [
    {
      title: "Create a project", icon: FolderPlus, done: Boolean(projectId),
      detail: project ? project.name : "Register the dApp you want to sponsor.",
    },
    {
      title: "Configure sponsorship", icon: SlidersHorizontal, done: hasPolicy,
      detail: pendingVersion ? `Version ${pendingVersion} queued for publication.`
        : draftVersion ? `Draft version ${draftVersion} saved.`
        : activeVersion ? `Version ${activeVersion} published on Atlantic.`
        : "Set eligible wallets, contracts, functions, and budgets.",
      href: editable ? viewHref("flow", projectId) : undefined,
    },
    {
      title: "Preflight a transaction", icon: FlaskConical,
      detail: draftVersion ? `Test a call against draft version ${draftVersion}.` : "Check a sender, contract, and calldata before sending.",
      href: projectId && hasPolicy ? viewHref("sim", projectId) + (draftVersion ? "&version=" + draftVersion : "") : undefined,
    },
    {
      title: "Connect your app", icon: Braces,
      detail: "Create a project key and copy your SDK configuration.",
      href: projectId ? viewHref("kit", projectId) : undefined,
      keysHref: editable ? viewHref("hub", projectId) + "#api-keys" : undefined,
    },
  ];

  return (
    <section className="panel setup-guide" aria-labelledby="setup-heading">
      <h2 id="setup-heading">Sponsorship setup</h2>
      <ol className="setup-steps" role="list">
        {steps.map(({ title, icon: Icon, detail, href, done, keysHref }) => (
          <li className="setup-step" key={title}>
            <span className={"icon-tile" + (done ? " setup-done" : "")}>
              {done ? <><Check size={17} aria-hidden="true" /><span className="sr-only">Completed</span></> : <Icon size={17} aria-hidden="true" />}
            </span>
            <div className="setup-step-copy">
              <h3>{href ? <Link className="setup-link" href={href}>{title}<ArrowRight size={15} aria-hidden="true" /></Link> : title}</h3>
              <p className="muted">{detail}</p>
              {keysHref ? <Link className="text-link" href={keysHref}>Manage API keys</Link> : null}
            </div>
          </li>
        ))}
      </ol>
    </section>
  );
}

function NetworkReadiness({ project, readiness, readinessError, onRefresh }: OverviewProps) {
  return (
    <section className="panel panel-accent stack">
      <div className="section-heading">
        <h2 className="inline-title"><RadioTower size={19} aria-hidden="true" />Network readiness</h2>
        <button className="button button-quiet icon-button" type="button" aria-label="Refresh network readiness" onClick={onRefresh}><RefreshCw size={15} aria-hidden="true" /></button>
      </div>
      {readinessError ? <Notice tone="negative">{readinessError}</Notice> : null}
      {readiness ? (
        <>
          <DefinitionList entries={[
            { name: "Chain ID", value: <span className="mono">{readiness.chainId}</span> },
            { name: "Hosted service", value: <Badge tone={readiness.live ? "positive" : "notice"}>{readiness.live ? "Ready" : "Setup required"}</Badge> },
            ...(project ? [{ name: "Project sponsor", value: <Badge tone={project.liveSponsorship ? "positive" : "neutral"}>{project.liveSponsorship ? "Provisioned" : "Awaiting setup"}</Badge> }] : []),
          ]} />
          {project && (!project.liveSponsorship || !readiness.live) ? (
            <p className="muted small">Save and test drafts while hosted sponsorship is being configured. SponsorFlow shows the publication status.</p>
          ) : null}
        </>
      ) : !readinessError ? <Loading>Checking readiness</Loading> : null}
    </section>
  );
}

function ProjectActivity({ project }: { project: Project }) {
  const activity = useResource<Activity>("/activity?project=" + encodeURIComponent(project.id));
  const totals = activity.data?.totals;
  return (
    <section className="panel stack">
      <div className="section-heading"><h2 className="inline-title"><Radar size={19} aria-hidden="true" />Activity</h2></div>
      {activity.loading ? <Loading>Loading activity</Loading> : null}
      {activity.error ? <Notice tone="negative">{activity.error} <button className="text-link" type="button" onClick={activity.refresh}>Retry</button></Notice> : null}
      {totals ? (
        <DefinitionList entries={[
          { name: "Requests", value: totals.requests },
          { name: "Confirmed", value: totals.successful },
          { name: "Settled spend", value: phrs(totals.settledSpendWei) },
          { name: "Fee evidence pending", value: totals.unresolvedSpend },
        ]} />
      ) : null}
      <Link className="text-link" href={viewHref("watch", project.id)}>View transaction history <ArrowRight size={15} aria-hidden="true" /></Link>
    </section>
  );
}

export function Overview({ project, readiness, readinessError, onRefresh }: OverviewProps) {
  const policies = useResource<{ policies: PolicyVersion[] }>(project ? projectPath(project.id) + "/policies" : null);
  const projectStatus = project?.archived ? "Archived" : project?.paused ? "Paused" : project?.pendingPolicyVersion ? "Publication queued" : project?.activeVersion ? "Published policy v" + project.activeVersion : "Draft setup";
  return (
    <div className="page-stack">
      <header className="overview-hero">
        <div className="overview-hero-copy">
          <h1>Project overview</h1>
          {project ? (
            <>
              <p className="overview-project"><strong>{project.name}</strong><span>{projectStatus}</span></p>
              <Link className="button overview-primary" href={viewHref("hub", project.id)} aria-label="Open project details"><ArrowRight size={16} aria-hidden="true" />Project details</Link>
            </>
          ) : (
            <>
              <p>Create a project to set wallet quotas, test sponsorship rules, and connect your app.</p>
              <Link className="button overview-primary" href={viewHref("hub")}><FolderPlus size={17} aria-hidden="true" />Create a project</Link>
            </>
          )}
        </div>
      </header>
      <div className="overview-grid">
        <SetupGuide project={project} latestVersion={policies.data?.policies[0]?.version} />
        <div className="overview-rail">
          <NetworkReadiness project={project} readiness={readiness} readinessError={readinessError} onRefresh={onRefresh} />
          {project ? <ProjectActivity key={project.id} project={project} /> : null}
        </div>
      </div>
    </div>
  );
}
