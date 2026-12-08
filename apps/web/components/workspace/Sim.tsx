"use client";

import { Download, Play } from "lucide-react";
import { useState, type FormEvent } from "react";
import { Badge, EmptyState, JsonBlock, Loading, Notice, PageHeader } from "@/components/ui";
import { apiRequest, projectPath, type Project, type Simulation } from "@/lib/api";
import { datetime, download, errorMessage, titleCase } from "@/lib/format";
import { useResource } from "@/lib/use-resource";

const scenarios = [
  ["eligible", "Eligible call"],
  ["ineligible-wallet", "Wallet eligibility"],
  ["wallet-quota", "Wallet quota"],
  ["project-quota", "Project quota"],
  ["global-budget", "Global budget"],
  ["unsupported-contract", "Contract allowlist"],
  ["unsupported-function", "Function allowlist"],
  ["invalid-policy", "Invalid policy"],
  ["repeated", "Duplicate request"],
  ["concurrent", "Concurrent reservations"],
] as const;

function Report({ report }: { report: Simulation }) {
  const passing = report.results.filter((result) => result.passed).length;
  return <section className="panel stack">
    <div className="section-heading">
      <div><h2>Scenario report</h2><p className="muted">{datetime(report.createdAt)}</p></div>
      <Badge tone={passing === report.results.length ? "positive" : "notice"}>{passing} / {report.results.length} passed</Badge>
    </div>
    <div className="request-list">
      {report.results.map((result) => <details className="request-record" key={result.scenario}>
        <summary><strong>{scenarios.find(([id]) => id === result.scenario)?.[1] ?? titleCase(result.scenario)}</strong><code>{result.actual.code}</code><Badge tone={result.passed ? "positive" : "negative"}>{result.passed ? "Pass" : "Fail"}</Badge></summary>
        <div className="request-details stack">
          {result.actual.message ? <p>{result.actual.message}</p> : null}
          <JsonBlock value={{ expected: result.expected, actual: result.actual, input: result.input, details: result.details, error: result.error }} />
        </div>
      </details>)}
    </div>
    <div><button className="button button-small" type="button" onClick={() => download("sponsoros-simulation-" + report.id + ".json", JSON.stringify(report, null, 2))}><Download size={15} aria-hidden="true" /> Export report</button></div>
  </section>;
}

export function Sim({ project }: { project: Project }) {
  const [selected, setSelected] = useState(() => new Set<string>(scenarios.map(([id]) => id)));
  const [report, setReport] = useState<Simulation>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const path = projectPath(project.id) + "/simulations";
  const history = useResource<{ simulations: Simulation[] }>(path);

  async function simulate(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setError("");
    try {
      const result = await apiRequest<{ simulation: Simulation }>(path, { method: "POST", body: { scenarios: [...selected] } });
      setReport(result.simulation);
      history.refresh();
    } catch (issue) {
      setError(errorMessage(issue));
    } finally {
      setBusy(false);
    }
  }

  function toggle(id: string) {
    setSelected((current) => {
      const next = new Set(current);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  return <div className="page-stack">
    <PageHeader title="SponsorSim" description="Exercise your policy against isolated wallet, quota, replay, and concurrency scenarios." />
    <form className="panel stack" onSubmit={simulate}>
      <div className="section-heading"><div><h2>Policy scenarios</h2><p className="muted">{project.activeVersion ? "Runs against policy v" + project.activeVersion + "." : "Runs against the latest saved policy."}</p></div><Badge>Isolated simulation</Badge></div>
      <fieldset className="form-group">
        <legend>Choose scenarios</legend>
        <div className="scenario-grid">{scenarios.map(([id, label]) => (
          <label className="check" key={id}><input type="checkbox" checked={selected.has(id)} onChange={() => toggle(id)} /> {label}</label>
        ))}</div>
      </fieldset>
      {error ? <Notice tone="negative">{error}</Notice> : null}
      <div><button className="button button-primary" type="submit" disabled={busy || !selected.size || project.archived}><Play size={16} aria-hidden="true" /> {busy ? "Running scenarios…" : "Run scenarios"}</button></div>
    </form>
    {report ? <Report report={report} /> : null}
    <section className="panel stack">
      <h2>Previous reports</h2>
      {history.loading ? <Loading>Loading reports</Loading> : null}
      {history.error ? <Notice tone="negative">{history.error}</Notice> : null}
      {history.data?.simulations.length ? <ul className="record-list">
        {history.data.simulations.map((item) => <li key={item.id}><span>{datetime(item.createdAt)}</span><button className="button button-small" type="button" onClick={() => setReport(item)}>Open report</button></li>)}
      </ul> : history.data ? <EmptyState title="No simulation reports yet">Run scenarios to create a report for this project.</EmptyState> : null}
    </section>
  </div>;
}
