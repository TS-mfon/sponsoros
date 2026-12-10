"use client";

import dynamic from "next/dynamic";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { ArrowUpRight, Braces, ChevronDown, ChevronRight, CircleUserRound, FlaskConical, FolderClosed, House, LogOut, Menu, Radar, Shield, SlidersHorizontal, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { Brand, EmptyState, Loading, Notice } from "@/components/ui";
import { apiRequest, type Project, type Readiness, type Session } from "@/lib/api";
import { docs } from "@/lib/docs";
import { errorMessage } from "@/lib/format";
import { useResource } from "@/lib/use-resource";
import { type View, viewHref, views } from "@/lib/views";
import { AccountAccess, type AccessMode } from "./AccountAccess";
import { Overview } from "./Overview";
import { WorkspaceGuidance } from "./WorkspaceGuidance";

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
const navItems = new Map(views.map((item) => [item.id, item]));
const navGroups: { label?: string; items: View[] }[] = [
  { items: ["overview"] },
  { label: "Set up", items: ["hub", "flow", "sim", "kit"] },
  { label: "Monitor", items: ["quota", "watch"] },
];

function WorkspaceNavigation({ view, projectId, signedIn, onNavigate }: { view: View; projectId?: string; signedIn: boolean; onNavigate?: () => void }) {
  return (
    <nav className="tool-navigation" aria-label="Workspace tools">
      {navGroups.map(({ label, items }) => {
        const visible = items.filter((item) => signedIn || item === "kit");
        if (!visible.length) return null;
        return (
          <div className="tool-group" key={label ?? "overview"}>
            {label && signedIn ? <p className="tool-group-label">{label}</p> : null}
            {visible.map((id) => {
              const item = navItems.get(id)!;
              const Icon = icons[id];
              return (
                <Link className="tool-link" aria-current={view === id ? "page" : undefined} key={id} href={viewHref(id, projectId)} onClick={onNavigate}>
                  <span className="tool-icon"><Icon size={18} aria-hidden="true" /></span>
                  <span className="tool-name">{item.navigationLabel}{id !== "overview" ? <small>{item.name}</small> : null}</span>
                </Link>
              );
            })}
          </div>
        );
      })}
    </nav>
  );
}

export function Workspace({ view }: { view: View | AccessMode }) {
  const search = useSearchParams();
  const session = useResource<Session>("/session");
  const account = session.data?.role === "operator" ? session.data.account : undefined;
  const accessView = view === "login" || view === "signup";
  const readiness = useResource<Readiness>(account && view === "overview" ? "/readiness" : null);
  const projects = useResource<{ projects: Project[] }>(account && !accessView ? "/projects" : null);
  const items = projects.data?.projects ?? [];
  const requested = search.get("project");
  const project = requested ? items.find((item) => item.id === requested) : items.find((item) => !item.archived) ?? items[0];
  const navigationProjectId = project?.id ?? (projects.loading || projects.error ? requested ?? undefined : undefined);
  const [menuOpen, setMenuOpen] = useState(false);
  const drawer = useRef<HTMLDialogElement>(null);
  const drawerClose = useRef<HTMLButtonElement>(null);
  const [signOutError, setSignOutError] = useState("");
  const [signingOut, setSigningOut] = useState(false);

  useEffect(() => {
    const desktop = window.matchMedia("(min-width: 801px)");
    const closeOnDesktop = () => {
      if (desktop.matches) drawer.current?.close();
    };
    desktop.addEventListener("change", closeOnDesktop);
    return () => desktop.removeEventListener("change", closeOnDesktop);
  }, []);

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

  const activeView: View = view;
  const nav = navItems.get(activeView);

  function openMenu() {
    if (!drawer.current || drawer.current.open) return;
    drawer.current.showModal();
    drawerClose.current?.focus();
    setMenuOpen(true);
  }

  function closeMenu() {
    drawer.current?.close();
  }

  function projectChanged(id: string) {
    closeMenu();
    if (id !== requested) window.history.pushState(null, "", viewHref(activeView, id));
  }

  function projectSaved(updated?: Project) {
    if (updated) {
      const next = items.some((item) => item.id === updated.id)
        ? items.map((item) => item.id === updated.id ? updated : item)
        : [updated, ...items];
      projects.replace({ projects: next });
    }
    projects.refresh();
    if (updated && updated.id !== project?.id) projectChanged(updated.id);
  }

  function content() {
    if (view === "kit") return <Kit key={project?.id ?? "public"} project={project} signedIn={Boolean(account)} />;
    if (projects.error && !project) return <Notice tone="negative">{projects.error} <button className="text-link" type="button" onClick={projects.refresh}>Retry</button></Notice>;
    if (projects.loading) return <Loading>Loading projects</Loading>;
    if (requested && !project) return (
      <EmptyState title="Project unavailable" action={<Link className="button button-primary" href={viewHref("hub")}>Open projects</Link>}>
        Select a project from your workspace.
      </EmptyState>
    );
    if (view === "overview") return <Overview project={project} readiness={readiness.data} readinessError={readiness.error} onRefresh={readiness.refresh} />;
    if (view === "hub") return <Hub key={project?.id ?? "new"} project={project} projects={items} onSelect={projectChanged} onSave={projectSaved} />;
    if (!project) {
      return (
        <EmptyState title="Create a project to continue" action={<Link className="button button-primary" href={viewHref("hub")}>Create a project</Link>}>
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

  const sessionActions = (
    <div className="sidebar-bottom">
      {account ? (
        <>
          <div className="sidebar-account">
            <span className="icon-tile"><CircleUserRound size={17} aria-hidden="true" /></span>
            <p title={account.email}>{account.email}</p>
          </div>
          <button className="button button-quiet sidebar-signout" type="button" onClick={signOut} disabled={signingOut}><LogOut size={16} aria-hidden="true" />{signingOut ? "Ending session…" : "Sign out"}</button>
        </>
      ) : (
        <>
          <Link className="button button-primary" href="/workspace/signup">Create account</Link>
          <Link className="text-link" href="/workspace/login">Sign in</Link>
        </>
      )}
      {signOutError ? <Notice tone="negative">{signOutError}</Notice> : null}
    </div>
  );

  return (
    <div className="workspace">
      <aside className="sidebar">
        <div className="sidebar-brand"><Brand /></div>
        <WorkspaceNavigation view={view} projectId={navigationProjectId} signedIn={Boolean(account)} />
        {sessionActions}
      </aside>
      <dialog
        ref={drawer}
        id="workspace-navigation"
        className="sidebar-drawer"
        aria-label="Workspace navigation"
        onClose={() => setMenuOpen(false)}
        onClick={(event) => { if (event.target === event.currentTarget) closeMenu(); }}
      >
        <div className="drawer-surface">
          <div className="drawer-heading">
            <Brand />
            <button className="button button-quiet icon-button" type="button" ref={drawerClose} aria-label="Close workspace navigation" onClick={closeMenu}><X size={20} aria-hidden="true" /></button>
          </div>
          {menuOpen ? <WorkspaceNavigation view={view} projectId={navigationProjectId} signedIn={Boolean(account)} onNavigate={closeMenu} /> : null}
          {menuOpen ? sessionActions : null}
        </div>
      </dialog>
      <div className="workspace-body">
        <header className="workspace-topbar">
          <button className="button button-quiet icon-button mobile-menu" type="button" aria-label="Open workspace navigation" aria-controls="workspace-navigation" aria-expanded={menuOpen} onClick={openMenu}>
            <Menu size={20} aria-hidden="true" />
          </button>
          <div className="topbar-title">
            {account ? <span className="topbar-home"><Link href={viewHref("overview", navigationProjectId)}>Workspace</Link><ChevronRight size={14} aria-hidden="true" /></span> : null}
            <span>{nav?.navigationLabel}</span>
          </div>
          <div className="topbar-context">
            {items.length ? (
              <label className="project-select">
                <span className="sr-only">Selected project</span>
                <FolderClosed className="project-select-icon" size={16} aria-hidden="true" />
                <select onChange={(event) => projectChanged(event.target.value)} value={project?.id ?? ""}>
                  {!project ? <option value="" disabled>Select a project</option> : null}
                  {items.map((item) => <option value={item.id} key={item.id}>{item.name}{item.archived ? " (archived)" : ""}</option>)}
                </select>
                <ChevronDown className="project-select-chevron" size={14} aria-hidden="true" />
              </label>
            ) : null}
            <a className="topbar-network" href={docs.network} target="_blank" rel="noopener noreferrer" aria-label="Pharos Atlantic network documentation (opens in a new tab)">
              <span className="network-dot" /><span>Atlantic</span><ArrowUpRight className="network-link-icon" size={13} aria-hidden="true" />
            </a>
          </div>
        </header>
        <main className="workspace-content" id="main-content">
          <WorkspaceGuidance view={activeView} projectId={navigationProjectId} signedIn={Boolean(account)} />
          {content()}
        </main>
      </div>
    </div>
  );
}
