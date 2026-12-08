"use client";

import dynamic from "next/dynamic";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { Braces, FlaskConical, FolderClosed, House, LogOut, Menu, Radar, Shield, SlidersHorizontal, X } from "lucide-react";
import { useState } from "react";
import { Brand, EmptyState, Loading, Notice } from "@/components/ui";
import { apiRequest, type Project, type Readiness, type Session } from "@/lib/api";
import { errorMessage } from "@/lib/format";
import { useResource } from "@/lib/use-resource";
import { type View, viewHref, views } from "@/lib/views";
import { AccountAccess, type AccessMode } from "./AccountAccess";
import { Overview } from "./Overview";

function LoadingTool() {
  return <Loading>Loading tool</Loading>;
}

const Flow = dynamic(() => import("./Flow").then((mod) => mod.Flow), { loading: LoadingTool });
const QuotaView = dynamic(() => import("./Quota").then((mod) => mod.QuotaView), { loading: LoadingTool });
const Watch = dynamic(() => import("./Watch").then((mod) => mod.Watch), { loading: LoadingTool });
const Sim = dynamic(() => import("./Sim").then((mod) => mod.Sim), { loading: LoadingTool });
const Kit = dynamic(() => import("./Kit").then((mod) => mod.Kit), { loading: LoadingTool });
const Hub = dynamic(() => import("./Hub").then((mod) => mod.Hub), { loading: LoadingTool });

const icons = { overview: House, flow: SlidersHorizontal, quota: Shield, watch: Radar, sim: FlaskConical, kit: Braces, hub: FolderClosed };

export function Workspace({ view }: { view: View | AccessMode }) {
  const router = useRouter();
  const search = useSearchParams();
  const session = useResource<Session>("/session");
  const account = session.data?.role === "operator" ? session.data.account : undefined;
  const accessView = view === "login" || view === "signup";
  const readiness = useResource<Readiness>(account && view === "overview" ? "/readiness" : null);
  const projects = useResource<{ projects: Project[] }>(account && !accessView ? "/projects" : null);
  const items = projects.data?.projects ?? [];
  const requested = search.get("project");
  const project = requested ? items.find((item) => item.id === requested) : items.find((item) => !item.archived) ?? items[0];
  const [menuOpen, setMenuOpen] = useState(false);
  const [signOutError, setSignOutError] = useState("");
  const [signingOut, setSigningOut] = useState(false);

  async function signOut() {
    setSignOutError("");
    setSigningOut(true);
    try {
      await apiRequest("/sessions", { method: "DELETE" });
      window.location.replace("/");
    } catch (issue) {
      setSignOutError(errorMessage(issue));
      setSigningOut(false);
    }
  }

  if (session.loading && view !== "kit") return <main className="workspace-loading" id="main-content"><Loading>Opening workspace</Loading></main>;

  if (accessView && account) {
    return (
      <div className="access-page">
        <Brand />
        <main id="main-content" className="access-card panel">
          <h1>You’re signed in</h1>
          <p className="muted breakable">{account.email}</p>
          <Link className="button button-primary" href="/workspace">Continue to workspace</Link>
        </main>
      </div>
    );
  }

  if (accessView || (!account && view !== "kit")) {
    const mode = view === "signup" || view === "overview" ? "signup" : "login";
    return <AccountAccess key={mode} mode={mode} sessionError={session.error} retry={session.refresh} />;
  }

  const nav = views.find((item) => item.id === view);

  function projectChanged(id: string) {
    setMenuOpen(false);
    router.push(viewHref(view as View, id));
  }

  function projectSaved(updated?: Project) {
    if (updated) {
      const next = items.some((item) => item.id === updated.id)
        ? items.map((item) => item.id === updated.id ? updated : item)
        : [updated, ...items];
      projects.replace({ projects: next });
    }
    projects.refresh();
    if (updated && updated.id !== project?.id) router.push(viewHref("hub", updated.id));
  }

  function content() {
    if (view === "kit") return <Kit project={project} />;
    if (projects.error && !project) return <Notice tone="negative">{projects.error} <button className="text-link" type="button" onClick={projects.refresh}>Retry</button></Notice>;
    if (projects.loading) return <Loading>Loading projects</Loading>;
    if (requested && !project) return (
      <EmptyState title="Project unavailable" action={<Link className="button button-primary" href={viewHref("hub")}>Open SponsorHub</Link>}>
        Select a project from your workspace.
      </EmptyState>
    );
    if (view === "overview") return <Overview project={project} readiness={readiness.data} readinessError={readiness.error} onRefresh={readiness.refresh} />;
    if (view === "hub") return <Hub key={project?.id ?? "new"} project={project} projects={items} onSelect={projectChanged} onSave={projectSaved} />;
    if (!project) {
      return (
        <EmptyState title="Create a project to continue" action={<Link className="button button-primary" href={viewHref("hub")}>Open SponsorHub</Link>}>
          Create a project to configure policies, preflight transactions, and inspect sponsorship activity.
        </EmptyState>
      );
    }

    const key = project.id;
    switch (view) {
      case "flow":
        return <Flow key={key} project={project} onSave={projectSaved} />;
      case "quota":
        return <QuotaView key={key} project={project} onSave={projectSaved} />;
      case "watch":
        return <Watch key={key} project={project} projects={items} />;
      case "sim":
        return <Sim key={key} project={project} />;
    }
  }

  return (
    <div className="workspace">
      <aside className={"sidebar" + (menuOpen ? " sidebar-open" : "")} id="workspace-navigation">
        <div className="sidebar-brand"><Brand /></div>
        <nav className="tool-navigation" aria-label="Workspace tools">
          {views.filter((item) => account || item.id === "kit").map((item) => {
            const Icon = icons[item.id];
            return (
              <Link className="tool-link" aria-current={view === item.id ? "page" : undefined} key={item.id} href={viewHref(item.id, project?.id)} onClick={() => setMenuOpen(false)}>
                <Icon size={18} aria-hidden="true" />
                <span>{item.name}{"subtitle" in item ? <small>{item.subtitle}</small> : null}</span>
              </Link>
            );
          })}
        </nav>
        <div className="sidebar-bottom">
          {account ? (
            <>
              <p className="muted small breakable">{account.email}</p>
              <button className="button button-quiet" type="button" onClick={signOut} disabled={signingOut}><LogOut size={16} aria-hidden="true" /> {signingOut ? "Ending session…" : "Sign out"}</button>
            </>
          ) : (
            <>
              <Link className="button button-primary" href="/workspace/signup">Create account</Link>
              <Link className="text-link" href="/workspace/login">Sign in</Link>
            </>
          )}
          {signOutError ? <Notice tone="negative">{signOutError}</Notice> : null}
        </div>
      </aside>
      <div className="workspace-body">
        <header className="workspace-topbar">
          <button className="button icon-button mobile-menu" type="button" aria-label={menuOpen ? "Close workspace navigation" : "Open workspace navigation"} aria-controls="workspace-navigation" aria-expanded={menuOpen} onClick={() => setMenuOpen((open) => !open)}>
            {menuOpen ? <X size={19} aria-hidden="true" /> : <Menu size={19} aria-hidden="true" />}
          </button>
          <span className="topbar-title">{nav?.name}</span>
          <div className="topbar-context">
            {items.length ? (
              <label className="project-select"><span className="sr-only">Selected project</span>
                <select onChange={(event) => projectChanged(event.target.value)} value={project?.id ?? ""}>
                  {!project ? <option value="" disabled>Select a project</option> : null}
                  {items.map((item) => <option value={item.id} key={item.id}>{item.name}{item.archived ? " (archived)" : ""}</option>)}
                </select>
              </label>
            ) : null}
            <span className="topbar-network"><span className="network-dot" /> Atlantic</span>
          </div>
        </header>
        <main className="workspace-content" id="main-content">{content()}</main>
      </div>
    </div>
  );
}
