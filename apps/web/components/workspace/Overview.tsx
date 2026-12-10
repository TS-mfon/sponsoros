"use client";

import Link from "next/link";
import { ArrowRight, Check, RadioTower, Radar, RefreshCw } from "lucide-react";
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

type SetupStep = "project" | "rules" | "preview" | "sdk";

interface SetupState {
  project?: Project;
  latestVersion?: number;
  confirmingVersion?: number;
}

interface NextAction {
  label: string;
  detail: string;
  href: string;
  step?: SetupStep;
}

function previewHref(projectId: string, version: number) {
  return viewHref("sim", projectId) + "&version=" + version;
}

function nextAction({ project, latestVersion, confirmingVersion }: SetupState, hasActivity: boolean): NextAction {
  if (!project) return {
    label: "Create a project", detail: "Choose the app that will use sponsored transactions on Pharos Atlantic.",
    href: viewHref("hub"), step: "project",
  };
  if (project.archived) return {
    label: "Open project settings", detail: "Restore this project to continue setting up sponsorship.", href: viewHref("hub", project.id),
  };
  if (confirmingVersion || project.pendingPolicyVersion) return {
    label: "Check policy publication", detail: "Open your saved rules to see the latest publication status.",
    href: viewHref("flow", project.id), step: "rules",
  };
  if (project.paused) return {
    label: "Review sponsorship limits", detail: "Sponsorship is paused. Review your quotas and resume when you’re ready.", href: viewHref("quota", project.id),
  };
  if (!latestVersion && !project.activeVersion) return {
    label: "Set sponsorship rules", detail: "Choose an allowed wallet and contract call, then set your project’s spending limits.",
    href: viewHref("flow", project.id), step: "rules",
  };
  if (latestVersion && latestVersion > (project.activeVersion ?? 0)) return {
    label: "Preview saved policy", detail: "Check a call against version " + latestVersion + " before you activate it.",
    href: previewHref(project.id, latestVersion), step: "preview",
  };
  if (hasActivity) return {
    label: "View request activity", detail: "Open request history to see decisions, receipts, and confirmed fees.", href: viewHref("watch", project.id),
  };
  return {
    label: "Connect the SDK", detail: "Create a project API key and run your first request from your server.",
    href: viewHref("kit", project.id), step: "sdk",
  };
}

function SetupGuide({ project, latestVersion, confirmingVersion, currentStep }: SetupState & { currentStep?: SetupStep }) {
  const activeVersion = project?.activeVersion;
  const pendingVersion = project?.pendingPolicyVersion;
  const savedVersion = latestVersion ?? activeVersion;
  const steps = [
    {
      id: "project", title: project ? "Project settings" : "Create a project", done: Boolean(project),
      detail: project ? project.name : "Give your app a workspace for its rules, keys, and requests.",
      href: project ? viewHref("hub", project.id) : undefined,
    },
    {
      id: "rules", title: "Set sponsorship rules", done: Boolean(savedVersion),
      detail: confirmingVersion ? `Version ${confirmingVersion} is awaiting Atlantic confirmation.`
        : pendingVersion ? `Version ${pendingVersion} is queued for publication.`
        : savedVersion && savedVersion === activeVersion ? `Version ${activeVersion} is published on Atlantic.`
        : savedVersion ? `Draft version ${savedVersion} is saved. Activate it from Policies when ready.`
        : "Choose the wallets and calls to cover, and set spending limits.",
      href: project && !project.archived ? viewHref("flow", project.id) : undefined,
    },
    {
      id: "preview", title: "Test a request",
      detail: "Preview your saved rules without signing or sending a transaction.",
      href: project && savedVersion ? previewHref(project.id, savedVersion) : undefined,
    },
    {
      id: "sdk", title: "Connect the SDK",
      detail: "Run a server example with your project ID and private API key.",
      href: project && !project.archived ? viewHref("kit", project.id) : undefined,
    },
  ];

  return (
    <section className="panel setup-guide" aria-labelledby="setup-heading">
      <h2 id="setup-heading">Set up sponsorship</h2>
      <ol className="setup-steps" role="list">
        {steps.map(({ id, title, detail, href, done }, index) => (
          <li className="setup-step" key={id} aria-current={currentStep === id ? "step" : undefined}>
            <span className={"icon-tile setup-step-marker" + (done ? " setup-done" : "")}>
              {done ? <><Check size={17} aria-hidden="true" /><span className="sr-only">Completed</span></> : <span aria-hidden="true">{index + 1}</span>}
            </span>
            <div className="setup-step-copy">
              <h3>{href && currentStep !== id ? <Link className="setup-link" href={href}>{title}<ArrowRight size={15} aria-hidden="true" /></Link> : title}</h3>
              <p className="muted">{detail}</p>
            </div>
          </li>
        ))}
      </ol>
    </section>
  );
}

function NetworkReadiness({ project, readiness, readinessError, onRefresh }: OverviewProps) {
  const publication = readiness?.policyPublication === true;
  const execution = readiness?.live === true;
  return (
    <section className="panel stack">
      <div className="section-heading">
        <div>
          <h2 className="inline-title"><RadioTower size={19} aria-hidden="true" />Network readiness</h2>
          <p className="muted">Pharos Atlantic Testnet</p>
        </div>
        <button className="button button-quiet icon-button" type="button" aria-label="Refresh network readiness" onClick={onRefresh}><RefreshCw size={15} aria-hidden="true" /></button>
      </div>
      {readinessError ? <Notice tone="negative">{readinessError}</Notice> : null}
      {readiness ? (
        <>
          <dl className="network-checks">
            <div><dt>Policy activation</dt><dd><Badge tone={publication ? "positive" : "notice"}>{publication ? "Available" : "Unavailable"}</Badge></dd></div>
            <div><dt>Sponsored execution</dt><dd><Badge tone={execution ? "positive" : "notice"}>{execution ? "Available" : "Unavailable"}</Badge></dd></div>
            {project ? <div><dt>Project sponsor</dt><dd><Badge tone={project.liveSponsorship ? "positive" : "neutral"}>{project.liveSponsorship ? "Connected" : "Unverified"}</Badge></dd></div> : null}
          </dl>
          {!execution ? <p className="muted small">You can preview saved rules and connect the SDK while live sponsorship is unavailable.</p> : null}
          {publication && project && !project.liveSponsorship ? <p className="muted small">Policy activation checks whether this project has a sponsor allowance.</p> : null}
          <details className="network-details">
            <summary>Network details</summary>
            <p className="muted small">Chain ID <span className="mono">{readiness.chainId}</span></p>
            {readiness.blockers.length ? <ul>{readiness.blockers.map((blocker) => <li key={blocker}>{blocker}</li>)}</ul> : null}
          </details>
        </>
      ) : !readinessError ? <Loading>Checking readiness</Loading> : null}
    </section>
  );
}

function ProjectActivity({ project, activity }: { project: Project; activity: ReturnType<typeof useResource<Activity>> }) {
  const totals = activity.data?.totals;
  return (
    <section className="panel stack">
      <h2 className="inline-title"><Radar size={19} aria-hidden="true" />Activity</h2>
      {activity.loading ? <Loading>Loading activity</Loading> : null}
      {activity.error ? <Notice tone="negative">{activity.error} <button className="text-link" type="button" onClick={activity.refresh}>Retry</button></Notice> : null}
      {totals && totals.requests > 0 ? (
        <DefinitionList entries={[
          { name: "Requests", value: totals.requests },
          { name: "Confirmed", value: totals.successful },
          { name: "Settled spend", value: phrs(totals.settledSpendWei) },
          { name: "Awaiting fee evidence", value: totals.unresolvedSpend },
        ]} />
      ) : totals ? <p className="muted small">Your project’s first sponsorship request will appear here.</p> : null}
      <Link className="text-link" href={viewHref("watch", project.id)}>View transaction history <ArrowRight size={15} aria-hidden="true" /></Link>
    </section>
  );
}

export function Overview({ project, readiness, readinessError, onRefresh }: OverviewProps) {
  const policies = useResource<{ policies: PolicyVersion[] }>(project ? projectPath(project.id) + "/policies" : null);
  const activity = useResource<Activity>(project ? "/activity?project=" + encodeURIComponent(project.id) : null);
  const latestVersion = policies.data?.policies[0]?.version;
  const confirmingVersion = policies.data?.policies.find(({ submissionHash, activationHash }) => submissionHash && !activationHash)?.version;
  const state = { project, latestVersion, confirmingVersion };
  const action = nextAction(state, Boolean(activity.data?.totals.requests));
  const checkingPolicy = policies.loading && project && !project.activeVersion && !project.archived && !project.paused && !project.pendingPolicyVersion;
  const checkingActivity = activity.loading && action.step === "sdk";
  const projectStatus = project?.archived ? "Archived" : project?.paused ? "Paused" : confirmingVersion ? "Awaiting confirmation"
    : project?.pendingPolicyVersion ? "Publication queued" : project?.activeVersion ? "Published policy v" + project.activeVersion : undefined;

  return (
    <div className="page-stack">
      <header className="overview-hero">
        <div className="overview-hero-copy">
          <h1>Project overview</h1>
          {project ? <p className="overview-project"><strong>{project.name}</strong>{projectStatus ? <span>{projectStatus}</span> : null}</p> : null}
          {checkingPolicy || checkingActivity ? <Loading>{checkingPolicy ? "Checking saved policies" : "Checking recent activity"}</Loading> : (
            <>
              <p>{action.detail}</p>
              <Link className="button overview-primary" href={action.href}>{action.label}<ArrowRight size={16} aria-hidden="true" /></Link>
            </>
          )}
        </div>
      </header>
      {policies.error ? <Notice tone="negative">{policies.error} <button className="text-link" type="button" onClick={policies.refresh}>Retry</button></Notice> : null}
      <div className="overview-grid">
        <SetupGuide {...state} currentStep={checkingPolicy || checkingActivity ? undefined : action.step} />
        <div className="overview-rail">
          <NetworkReadiness project={project} readiness={readiness} readinessError={readinessError} onRefresh={onRefresh} />
          {project ? <ProjectActivity project={project} activity={activity} /> : null}
        </div>
      </div>
    </div>
  );
}
