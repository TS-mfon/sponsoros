"use client";

import { ArrowLeft, ArrowRight, Filter, Radio, RefreshCw } from "lucide-react";
import Link from "next/link";
import { useEffect, useState, type FormEvent } from "react";
import { Bar, BarChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { CopyButton } from "@/components/CopyButton";
import { Badge, DefinitionList, EmptyState, JsonBlock, Loading, Notice, PageHeader, TxLink } from "@/components/ui";
import { type Activity, type Project, type RequestRecord } from "@/lib/api";
import { datetime, phrs, shortHex, titleCase } from "@/lib/format";
import { useResource } from "@/lib/use-resource";
import { viewHref } from "@/lib/views";

const statuses = ["preparing", "prepared", "submission_pending", "submitted", "confirmed", "reverted", "rejected", "failed"];

function recordsPath(project: string, filter: string, cursor: string | null) {
  const params = new URLSearchParams(filter);
  if (project) params.set("project", project);
  if (cursor) params.set("cursor", cursor);
  return "/activity?" + params.toString();
}

function RequestRow({ record }: { record: RequestRecord }) {
  const confirmed = record.status === "confirmed";
  const rejected = ["reverted", "rejected", "failed"].includes(record.status);
  const beforeSubmission = record.status === "rejected" && !record.hash && !record.receipt && !record.submittedAt;
  const status = beforeSubmission ? "Rejected before submission" : titleCase(record.status);
  const fee = record.feeWei != null ? phrs(record.feeWei)
    : beforeSubmission ? "No transaction fee"
    : record.receipt ? "Settlement pending" : "—";
  return (
    <details className="request-record">
      <summary>
        <span><strong>{status}</strong><small>{datetime(record.createdAt)}</small></span>
        <span className="mono record-target" title={record.transaction?.to}>{shortHex(record.transaction?.to)}</span>
        <span className="record-fee">{fee}</span>
        <Badge tone={confirmed ? "positive" : rejected ? "negative" : "neutral"}>{record.code ? titleCase(record.code.toLowerCase()) : titleCase(record.status)}</Badge>
      </summary>
      <div className="request-details stack">
        {record.message ? <p className="muted">{record.message}</p> : null}
        <DefinitionList entries={[
          { name: "Request ID", value: <span className="button-row"><code className="breakable">{record.id}</code><CopyButton value={record.id} label="Copy request ID" /></span> },
          { name: "Sender", value: <code className="breakable">{record.transaction?.sender ?? "—"}</code> },
          { name: "Target", value: <code className="breakable">{record.transaction?.to ?? "—"}</code> },
          { name: "Payer", value: <code className="breakable">{record.feePayer ?? "—"}</code> },
          { name: "Atlantic transaction", value: record.hash && record.explorerUrl ? <span className="button-row"><TxLink hash={record.hash} /><CopyButton value={record.hash} label="Copy transaction hash" /></span> : "—" },
          { name: "Reserved in", value: <TxLink hash={record.reservationHash} /> },
          { name: "Confirmed at", value: datetime(record.confirmedAt) },
          { name: "Transaction fee", value: fee },
          ...(beforeSubmission ? [{ name: "Transaction receipt", value: "No receipt" }] : []),
        ]} />
        {record.receipt ? <details><summary>Transaction receipt</summary><JsonBlock value={record.receipt} /></details> : null}
        {record.settlement ? <details><summary>Fee settlement evidence</summary><JsonBlock value={record.settlement} /></details> : null}
      </div>
    </details>
  );
}

function Totals({ data }: { data: Activity }) {
  const totals = data.totals;
  const categories = [
    { name: "Confirmed", count: totals.successful },
    { name: "Failed", count: totals.failed },
    { name: "Rejected", count: totals.rejected },
  ];
  return <section className="panel stack">
    <div className="section-heading"><div><h2>Request outcomes</h2><p className="muted">Counts and settled fees for the active filters.</p></div><Badge>Atlantic</Badge></div>
    <DefinitionList entries={[
      { name: "Requests", value: totals.requests },
      { name: "Successful", value: totals.successful },
      { name: "Failed", value: totals.failed },
      { name: "Rejected", value: totals.rejected },
      { name: "Settled sponsor spend", value: phrs(totals.settledSpendWei) },
      { name: "Fee evidence pending", value: totals.unresolvedSpend },
      { name: "Avg. Confirmation time", value: totals.avgConfirmationMs == null ? "—" : (totals.avgConfirmationMs / 1000).toLocaleString("en", { maximumFractionDigits: 2 }) + " s" },
    ]} />
    {categories.some(({ count }) => count > 0) ? <div className="activity-chart" aria-hidden="true">
      <ResponsiveContainer width="100%" height={185}>
        <BarChart data={categories} margin={{ top: 8, right: 16, left: 0, bottom: 4 }}>
          <XAxis dataKey="name" tick={{ fill: "#536a95", fontSize: 12 }} axisLine={false} tickLine={false} />
          <YAxis allowDecimals={false} width={30} tick={{ fill: "#536a95", fontSize: 12 }} axisLine={false} tickLine={false} />
          <Tooltip cursor={{ fill: "#e8f0ff" }} contentStyle={{ backgroundColor: "#ffffff", borderColor: "#c9d9f7" }} />
          <Bar name="Requests" dataKey="count" fill="#326be3" radius={[4, 4, 0, 0]} maxBarSize={66} />
        </BarChart>
      </ResponsiveContainer>
    </div> : null}
  </section>;
}

export function Watch({ project, projects }: { project: Project; projects: Project[] }) {
  const [selected, setSelected] = useState(project.id);
  const [filter, setFilter] = useState("");
  const [pages, setPages] = useState<string[]>([]);
  const current = pages.at(-1) ?? null;
  const activity = useResource<Activity>(recordsPath(selected, filter, current));
  const data = activity.data;
  const refresh = activity.refresh;

  useEffect(() => {
    const interval = window.setInterval(() => {
      if (document.visibilityState === "visible") refresh();
    }, 15_000);
    return () => window.clearInterval(interval);
  }, [refresh]);

  function filterRecords(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const query = new URLSearchParams();
    for (const [name, raw] of form.entries()) {
      const value = String(raw).trim();
      if (value && name !== "project") query.set(name, value);
    }
    const nextProject = String(form.get("project") ?? "");
    if (nextProject === selected && query.toString() === filter && !pages.length) activity.refresh();
    setSelected(nextProject);
    setFilter(query.toString());
    setPages([]);
  }

  return <div className="page-stack">
    <PageHeader title="SponsorWatch" description="Review recorded requests, Atlantic receipts, and settled sponsor spend.">
      <button type="button" className="button" onClick={activity.refresh}><RefreshCw size={16} aria-hidden="true" /> Refresh activity</button>
    </PageHeader>
    <form className="panel stack" onSubmit={filterRecords}>
      <div className="workflow-title"><span className="icon-tile"><Filter size={16} aria-hidden="true" /></span><h2>Filter activity</h2></div>
      <div className="field-grid filter-grid">
        <label className="field"><span>Project</span><select name="project" defaultValue={project.id}><option value="">All projects</option>{projects.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}</select></label>
        <label className="field"><span>Wallet</span><input className="mono" name="wallet" pattern="0x[0-9A-Fa-f]{40}" placeholder="0x…" /></label>
        <label className="field"><span>Contract</span><input className="mono" name="contract" pattern="0x[0-9A-Fa-f]{40}" placeholder="0x…" /></label>
        <label className="field"><span>Status</span><select name="status"><option value="">All statuses</option>{statuses.map((status) => <option key={status} value={status}>{titleCase(status)}</option>)}</select></label>
        <label className="field"><span>From date (UTC)</span><input type="date" name="from" /></label>
        <label className="field"><span>Through date (UTC)</span><input type="date" name="to" /></label>
      </div>
      <div><button type="submit" className="button button-primary"><Filter size={15} aria-hidden="true" /> Apply filters</button></div>
    </form>
    {activity.loading ? <Loading>Loading activity</Loading> : null}
    {activity.error ? <Notice tone="negative">{activity.error}</Notice> : null}
    {data ? <>
      <Totals data={data} />
      {data.byProject?.length || data.byWallet?.length ? <div className="overview-bottom">
        {data.byProject?.length ? <section className="panel stack"><h2>Spend by project</h2><DefinitionList entries={data.byProject.map((row) => ({ name: row.name, value: phrs(row.settledSpendWei) }))} /></section> : null}
        {data.byWallet?.length ? <section className="panel stack"><h2>Spend by wallet</h2><DefinitionList entries={data.byWallet.map((row) => ({ name: shortHex(row.wallet), value: phrs(row.settledSpendWei) }))} /></section> : null}
      </div> : null}
      <section className="panel stack">
        <div className="section-heading"><div className="workflow-title"><span className="icon-tile"><Radio size={16} aria-hidden="true" /></span><h2>Transaction history</h2></div><Badge>{data.requests.length} on this page</Badge></div>
        {data.requests.length ? <div className="request-list">{data.requests.map((row) => <RequestRow key={row.id} record={row} />)}</div> : (
          <EmptyState title="No activity for this project" action={<Link className="button button-soft" href={viewHref("kit", project.id)}>Open SponsorKit</Link>}>Send a sponsorship request through SponsorKit to record an outcome and any available transaction evidence.</EmptyState>
        )}
        {pages.length || data.cursor ? <div className="button-row">
          {pages.length ? <button className="button button-small" type="button" onClick={() => setPages(pages.slice(0, -1))}><ArrowLeft size={14} aria-hidden="true" /> Previous</button> : null}
          {data.cursor ? <button className="button button-small" type="button" onClick={() => setPages([...pages, data.cursor!])}>Next <ArrowRight size={14} aria-hidden="true" /></button> : null}
        </div> : null}
      </section>
    </> : null}
  </div>;
}
