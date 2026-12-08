"use client";

import Link from "next/link";
import { ArrowRight, CircleDot, Plus } from "lucide-react";
import { useEffect, useState } from "react";
import { ProofReceipt } from "@/components/ProofReceipt";
import { Badge, DefinitionList, EmptyState, Loading, Notice, PageHeader, TxLink } from "@/components/ui";
import { apiRequest, projectPath, type Activity, type Project, type Readiness, type RequestRecord, type Role } from "@/lib/api";
import { datetime, errorMessage, phrs, titleCase } from "@/lib/format";
import { useResource } from "@/lib/use-resource";
import { viewHref } from "@/lib/views";

interface OverviewProps {
  project?: Project;
  readiness?: Readiness;
  readinessError?: string;
  onRefresh: () => void;
  role: Role;
}

const pendingStatuses = new Set(["preparing", "prepared", "submission_pending", "submitted"]);

function DemoGuide({ project, readiness, onRefresh }: Pick<OverviewProps, "readiness" | "onRefresh"> & { project: Project }) {
  const [request, setRequest] = useState<RequestRecord>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const path = request && pendingStatuses.has(request.status) ? projectPath(project.id) + "/requests/" + encodeURIComponent(request.id) : null;

  useEffect(() => {
    if (!path) return;
    let active = true;
    let current: AbortController | undefined;
    async function poll() {
      if (current || !path) return;
      current = new AbortController();
      try {
        const detail = await apiRequest<{ request: RequestRecord }>(path, { signal: current.signal });
        if (active) setRequest(detail.request);
      } catch (issue) {
        if (active) setError(errorMessage(issue));
      } finally {
        current = undefined;
      }
    }
    const interval = window.setInterval(poll, 4_000);
    return () => {
      active = false;
      window.clearInterval(interval);
      current?.abort();
    };
  }, [path]);

  async function runDemo() {
    setError("");
    setBusy(true);
    try {
      const result = await apiRequest<{ request: RequestRecord }>("/demo/execute", { method: "POST" });
      setRequest(result.request);
    } catch (issue) {
      setError(errorMessage(issue));
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="panel panel-feature stack">
      <div className="section-heading"><div><h2>Guided demo</h2><p className="muted">Build a policy and follow a sponsored call through to its receipt.</p></div><Badge tone={readiness?.demoLive ? "positive" : "notice"}>{readiness?.demoLive ? "Live demo available" : "Simulation available"}</Badge></div>
      <ol className="demo-steps">
        <li><span><strong>Configure a policy</strong><small>Choose eligible calls and set a wallet limit.</small></span><Link className="button button-small" href={viewHref("flow", project.id)}>Open SponsorFlow <ArrowRight size={15} aria-hidden="true" /></Link></li>
        <li><span><strong>Inspect the integration</strong><small>Copy the SDK example with this project’s ID.</small></span><Link className="button button-small" href={viewHref("kit", project.id)}>Open SponsorKit <ArrowRight size={15} aria-hidden="true" /></Link></li>
        <li><span><strong>Run a policy scenario</strong><small>See the decision and reason for each selected case.</small></span><Link className="button button-small" href={viewHref("sim", project.id)}>Open SponsorSim <ArrowRight size={15} aria-hidden="true" /></Link></li>
        <li><span><strong>Send the fixed example</strong><small>Uses the demo’s configured sender, destination, and quota.</small></span><button className="button button-primary button-small" type="button" onClick={runDemo} disabled={!readiness?.demoLive || busy || Boolean(path)}>{busy ? "Sending transaction…" : "Send live demo transaction"}</button></li>
        <li><span><strong>Inspect the receipt</strong><small>Follow the transaction status and its fee evidence.</small></span><Link className="button button-small" href={viewHref("watch", project.id)}>Open SponsorWatch <ArrowRight size={15} aria-hidden="true" /></Link></li>
      </ol>
      {!readiness?.demoLive ? <Notice>Live execution requires an activated sender and a funded demo sponsor. <button className="text-link" type="button" onClick={onRefresh}>Check readiness</button></Notice> : null}
      {error ? <Notice tone="negative">{error}</Notice> : null}
      {request ? <Notice tone={request.confirmedAt && !request.code ? "positive" : "neutral"}>{titleCase(request.status)}{request.message ? ". " + request.message : ""} {request.hash ? <TxLink hash={request.hash} label="View on explorer" /> : null}</Notice> : null}
    </section>
  );
}

export function Overview({ project, readiness, readinessError, onRefresh, role }: OverviewProps) {
  const activity = useResource<Activity>(project ? "/activity?project=" + encodeURIComponent(project.id) : null);
  const totals = activity.data?.totals;

  return (
    <div className="page-stack">
      <PageHeader title="Project overview" description="Manage sponsorship policy, quota, and transaction evidence on Pharos Atlantic.">
        {role === "operator" ? <Link className="button button-primary" href={viewHref("hub", project?.id)}><Plus size={17} aria-hidden="true" /> Manage projects</Link> : null}
      </PageHeader>
      {role === "demo" && project ? <DemoGuide key={project.id} project={project} readiness={readiness} onRefresh={onRefresh} /> : null}
      {!project ? <EmptyState title="Start with a project" action={<Link className="button button-primary" href={viewHref("hub")}>Create a project</Link>}>Projects define who can request gas sponsorship and which calls it can cover.</EmptyState> : (
        <section className="panel stack">
          <div className="section-heading">
            <div><h2>{project.name}</h2>{project.description ? <p className="muted">{project.description}</p> : null}</div>
            <Badge tone={project.archived || project.paused ? "notice" : "neutral"}>{project.archived ? "Archived" : project.paused ? "Paused" : project.activeVersion ? "Policy v" + project.activeVersion : "No active policy"}</Badge>
          </div>
          {activity.loading ? <Loading>Loading activity</Loading> : totals ? (
            <DefinitionList entries={[
              { name: "Requests", value: totals.requests },
              { name: "Successful", value: totals.successful },
              { name: "Settled spend", value: phrs(totals.settledSpendWei) },
              { name: "Fee evidence pending", value: totals.unresolvedSpend },
            ]} />
          ) : activity.error ? <Notice tone="negative">{activity.error} <button className="text-link" type="button" onClick={activity.refresh}>Retry</button></Notice> : null}
          <div className="button-row">
            <Link className="button" href={viewHref("flow", project.id)}>Manage policy</Link>
            <Link className="button" href={viewHref("watch", project.id)}>View activity</Link>
          </div>
        </section>
      )}
      <div className="overview-bottom">
        <section className="panel stack">
          <div className="section-heading"><h2>Network readiness</h2><button className="text-link" onClick={onRefresh} type="button">Refresh</button></div>
          {readinessError ? <Notice tone="negative">{readinessError}</Notice> : null}
          {readiness ? (
            <>
              <DefinitionList entries={[
                { name: "Chain ID", value: <span className="mono">{readiness.chainId}</span> },
                { name: "Live sponsorship", value: <Badge tone={readiness.live ? "positive" : "notice"}>{readiness.live ? "Ready" : "Setup required"}</Badge> },
              ]} />
              {readiness.blockers.length ? <ul className="readiness-list">{readiness.blockers.map((item) => <li key={item}><CircleDot size={13} aria-hidden="true" />{item}</li>)}</ul> : null}
            </>
          ) : !readinessError ? <Loading>Checking readiness</Loading> : null}
          {project ? <p className="muted small">Project created {datetime(project.createdAt)}</p> : null}
        </section>
        <ProofReceipt />
      </div>
    </div>
  );
}
