"use client";

import Link from "next/link";
import { CircleDot, Plus, RadioTower } from "lucide-react";
import { Badge, DefinitionList, EmptyState, Loading, Notice, PageHeader } from "@/components/ui";
import { type Activity, type Project, type Readiness } from "@/lib/api";
import { datetime, phrs } from "@/lib/format";
import { useResource } from "@/lib/use-resource";
import { viewHref } from "@/lib/views";

interface OverviewProps {
  project?: Project;
  readiness?: Readiness;
  readinessError?: string;
  onRefresh: () => void;
}

export function Overview({ project, readiness, readinessError, onRefresh }: OverviewProps) {
  const activity = useResource<Activity>(project ? "/activity?project=" + encodeURIComponent(project.id) : null);
  const totals = activity.data?.totals;

  return (
    <div className="page-stack">
      <PageHeader title="Project overview" description="Manage sponsorship policy, quota, and transaction evidence on Pharos Atlantic.">
        <Link className="button button-primary" href={viewHref("hub", project?.id)}><Plus size={17} aria-hidden="true" /> Manage projects</Link>
      </PageHeader>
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
            <Link className="button" href={viewHref("sim", project.id)}>Preflight a transaction</Link>
            <Link className="button" href={viewHref("watch", project.id)}>View activity</Link>
          </div>
        </section>
      )}
      <div className="overview-readiness">
        <section className="panel stack">
          <div className="section-heading"><h2 className="inline-title"><RadioTower size={18} aria-hidden="true" /> Network readiness</h2><button className="text-link" onClick={onRefresh} type="button">Refresh</button></div>
          {readinessError ? <Notice tone="negative">{readinessError}</Notice> : null}
          {readiness ? (
            <>
              <DefinitionList entries={[
                { name: "Chain ID", value: <span className="mono">{readiness.chainId}</span> },
                { name: "Live sponsorship", value: <Badge tone={readiness.live ? "positive" : "notice"}>{readiness.live ? "Ready" : "Setup required"}</Badge> },
              ]} />
              {project && readiness.live && !project.liveSponsorship ? <Notice>Hosted sponsorship has yet to be provisioned for this project.</Notice> : null}
              {readiness.blockers.length ? <ul className="readiness-list">{readiness.blockers.map((item) => <li key={item}><CircleDot size={13} aria-hidden="true" />{item}</li>)}</ul> : null}
            </>
          ) : !readinessError ? <Loading>Checking readiness</Loading> : null}
          {project ? <p className="muted small">Project created {datetime(project.createdAt)}</p> : null}
        </section>
      </div>
    </div>
  );
}
