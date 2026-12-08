"use client";

import { Gauge, RefreshCw, Shield } from "lucide-react";
import Link from "next/link";
import { useState, type FormEvent } from "react";
import { Badge, DefinitionList, Loading, Notice, PageHeader } from "@/components/ui";
import { apiRequest, projectPath, type Project, type Quota } from "@/lib/api";
import { errorMessage, phrs } from "@/lib/format";
import { useResource } from "@/lib/use-resource";
import { viewHref } from "@/lib/views";

const names: Record<string, string> = {
  walletDaily: "Wallet daily requests",
  walletWeekly: "Wallet weekly requests",
  projectDaily: "Project daily requests",
  projectWeekly: "Project weekly requests",
  dailyBudgetWei: "Daily budget",
  weeklyBudgetWei: "Weekly budget",
  maxGas: "Gas limit per request",
  maxFeePerGasWei: "Fee ceiling per gas",
};

function describe(key: string) {
  return names[key] ?? key.replace(/([A-Z])/g, " $1").replace(/^./, (letter) => letter.toUpperCase());
}

function quotaRows(values: Record<string, unknown> | null | undefined) {
  return Object.entries(values || {}).map(([key, value]) => ({
    name: describe(key),
    value: value == null ? "—" : key === "maxFeePerGasWei" ? String(value) + " wei" : key.endsWith("Wei") ? phrs(String(value)) : String(value),
  }));
}

export function QuotaView({ project, onSave }: { project: Project; onSave: (project: Project) => void }) {
  const [wallet, setWallet] = useState("");
  const root = projectPath(project.id);
  const quota = useResource<Quota>(root + "/quotas" + (wallet ? "?wallet=" + encodeURIComponent(wallet) : ""));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [confirmation, setConfirmation] = useState(false);
  const data = quota.data;

  function filter(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const address = String(new FormData(event.currentTarget).get("wallet") ?? "").trim();
    if (wallet === address) quota.refresh();
    else setWallet(address);
  }

  async function changePause() {
    setError("");
    setBusy(true);
    try {
      const result = await apiRequest<{ project: Project }>(root + "/pause", { method: "POST", body: { paused: !project.paused } });
      setConfirmation(false);
      onSave(result.project);
      quota.refresh();
    } catch (issue) {
      setError(errorMessage(issue));
    } finally {
      setBusy(false);
    }
  }

  return <div className="page-stack">
    <PageHeader title="QuotaGuard" description="Inspect the policy ceilings, reserved exposure, and remaining sponsorship allowance.">
      <button className="button" type="button" onClick={quota.refresh}><RefreshCw size={16} aria-hidden="true" /> Refresh quota</button>
    </PageHeader>
    <section className="panel stack">
      <div className="section-heading"><div className="workflow-title"><span className="icon-tile"><Gauge size={18} aria-hidden="true" /></span><div><h2>Allowance</h2><p className="muted">Daily and weekly windows are measured in UTC.</p></div></div><Badge tone={data?.source === "onchain" ? "positive" : "notice"}>{data?.source === "onchain" ? "On-chain state" : "Live usage unavailable"}</Badge></div>
      <form className="inline-form" onSubmit={filter}>
        <label className="field"><span>Wallet address <small>Optional</small></span><input name="wallet" className="mono" pattern="0x[0-9A-Fa-f]{40}" placeholder="0x…" spellCheck={false} /></label>
        <button className="button" type="submit">Check allowance</button>
      </form>
      {quota.loading ? <Loading>Loading quota</Loading> : null}
      {quota.error ? <Notice tone="negative">{quota.error}</Notice> : null}
      {data?.message ? <Notice tone="neutral">{project.activeVersion ? data.message : "Confirmed usage will appear after a policy is published."} {!project.activeVersion ? <Link className="text-link" href={viewHref("flow", project.id)}>Open SponsorFlow</Link> : null}</Notice> : null}
      {data?.limits ? <DefinitionList entries={quotaRows(data.limits)} /> : null}
    </section>
    {data?.used || data?.remaining || data?.window ? <div className="overview-bottom">
      {data.used ? <section className="panel stack"><h2>Reserved usage</h2><DefinitionList entries={quotaRows(data.used)} /></section> : null}
      {data.remaining ? <section className="panel stack"><h2>Remaining allowance</h2><DefinitionList entries={quotaRows(data.remaining)} /></section> : null}
      {data.window && typeof data.window === "object" ? <section className="panel stack"><h2>Current windows</h2><DefinitionList entries={quotaRows(data.window as Record<string, unknown>)} /></section> : null}
    </div> : null}
    <section className="panel stack">
      <div className="section-heading"><div><h2>Project sponsorship</h2><p className="muted">Pause requests for this project while retaining its history.</p></div><Badge tone={project.paused ? "notice" : "neutral"}>{project.paused ? "Paused" : "Open"}</Badge></div>
      {error ? <Notice tone="negative">{error}</Notice> : null}
      {project.archived ? <Notice>Restore this project in SponsorHub to change its sponsorship status.</Notice> : <div className="button-row">
        {confirmation ? <>
          <button className="button button-primary" type="button" onClick={changePause} disabled={busy}>{busy ? "Saving…" : project.paused ? "Confirm resume" : "Confirm pause"}</button>
          <button className="button" type="button" onClick={() => setConfirmation(false)} disabled={busy}>Cancel</button>
        </> : <button className="button" type="button" onClick={() => setConfirmation(true)}><Shield size={16} aria-hidden="true" /> {project.paused ? "Resume sponsorship" : "Pause sponsorship"}</button>}
      </div>}
    </section>
  </div>;
}
