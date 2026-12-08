"use client";

import dynamic from "next/dynamic";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { Braces, FlaskConical, FolderClosed, House, LogOut, Menu, Radar, Shield, SlidersHorizontal, X } from "lucide-react";
import { useState, type FormEvent } from "react";
import { StartDemo } from "@/components/StartDemo";
import { Badge, Brand, EmptyState, Loading, Notice } from "@/components/ui";
import { apiRequest, type Project, type Readiness, type Role } from "@/lib/api";
import { errorMessage } from "@/lib/format";
import { useResource } from "@/lib/use-resource";
import { type View, viewHref, views } from "@/lib/views";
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

function SignIn() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function signIn(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError("");
    setBusy(true);
    try {
      const password = new FormData(event.currentTarget).get("password");
      await apiRequest("/sessions", { method: "POST", body: { password } });
      window.location.assign("/workspace");
    } catch (issue) {
      setError(errorMessage(issue));
      setBusy(false);
    }
  }

  return (
    <div className="access-page">
      <Brand />
      <main className="access-card panel" id="main-content">
        <h1>Operator sign-in</h1>
        <p className="muted">Use your workspace password to manage projects and access.</p>
        <form className="stack" onSubmit={signIn}>
          <label className="field"><span>Operator password</span><input name="password" type="password" autoComplete="current-password" required autoFocus /></label>
          {error ? <Notice tone="negative">{error}</Notice> : null}
          <button className="button button-primary" disabled={busy}>{busy ? "Signing in…" : "Sign in"}</button>
        </form>
        <Link className="text-link" href="/workspace">Continue to the guided demo</Link>
      </main>
    </div>
  );
}

function Access({ error, onStart, retry }: { error?: string; onStart: () => void; retry: () => void }) {
  return (
    <div className="access-page">
      <Brand />
      <main className="access-card panel" id="main-content">
        <h1>Open your workspace</h1>
        <p className="muted">Try the guided demo with an isolated project or sign in to manage your projects.</p>
        {error ? <Notice tone="negative">{error} <button className="text-link" type="button" onClick={retry}>Retry</button></Notice> : null}
        <StartDemo onStart={onStart} />
        <Link className="text-link" href="/workspace/login">Operator sign-in</Link>
      </main>
    </div>
  );
}

export function Workspace({ view }: { view: View | "login" }) {
  const router = useRouter();
  const search = useSearchParams();
  const session = useResource<{ role: Role }>("/session");
  const role = session.data?.role ?? "anonymous";
  const readiness = useResource<Readiness>(view !== "login" ? "/readiness" : null);
  const projects = useResource<{ projects: Project[] }>(role !== "anonymous" ? "/projects" : null);
  const items = projects.data?.projects ?? [];
  const requested = search.get("project");
  const project = items.find((item) => item.id === requested) ?? items.find((item) => !item.archived) ?? items[0];
  const [menuOpen, setMenuOpen] = useState(false);
  const [signOutError, setSignOutError] = useState("");
  const [signingOut, setSigningOut] = useState(false);

  async function signOut() {
    setSignOutError("");
    setSigningOut(true);
    try {
      await apiRequest("/sessions", { method: "DELETE" });
      window.location.assign("/");
    } catch (issue) {
      setSignOutError(errorMessage(issue));
      setSigningOut(false);
    }
  }

  if (view === "login") {
    if (role === "operator") {
      return <div className="access-page"><Brand /><main id="main-content" className="access-card panel"><h1>Operator session active</h1><Link className="button button-primary" href="/workspace">Continue to workspace</Link></main></div>;
    }
    return <SignIn />;
  }

  if (session.loading && view !== "kit") return <main className="workspace-loading" id="main-content"><Loading>Opening workspace</Loading></main>;

  if (role === "anonymous" && view !== "kit") {
    return <Access error={session.error} retry={session.refresh} onStart={session.refresh} />;
  }

  const nav = views.find((item) => item.id === view);

  function projectChanged(id: string) {
    setMenuOpen(false);
    router.push(viewHref(view as View, id));
  }

  function projectSaved(updated?: Project) {
    projects.refresh();
    if (updated && updated.id !== project?.id) router.push(viewHref("hub", updated.id));
  }

  function content() {
    if (view === "kit") return <Kit project={project} />;
    if (projects.error && !project) return <Notice tone="negative">{projects.error} <button className="text-link" type="button" onClick={projects.refresh}>Retry</button></Notice>;
    if (projects.loading) return <Loading>Loading projects</Loading>;
    if (view === "overview") return <Overview project={project} role={role} readiness={readiness.data} readinessError={readiness.error} onRefresh={readiness.refresh} />;
    if (view === "hub") return <Hub key={project?.id ?? "new"} project={project} projects={items} role={role} onSelect={projectChanged} onSave={projectSaved} />;
    if (!project) {
      return (
        <EmptyState title="Create a project to continue" action={<Link className="button button-primary" href={viewHref("hub")}>Open SponsorHub</Link>}>
          Policies, quotas, simulations, and transaction history belong to a project.
        </EmptyState>
      );
    }

    const key = project.id;
    switch (view) {
      case "flow":
        return <Flow key={key} project={project} role={role} onSave={projectSaved} />;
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
          {views.filter((item) => role !== "anonymous" || item.id === "kit").map((item) => {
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
          {role === "anonymous" ? <Link className="text-link" href="/workspace">Open workspace</Link> : (
            <button className="button button-quiet" type="button" onClick={signOut} disabled={signingOut}><LogOut size={16} aria-hidden="true" /> {signingOut ? "Ending session…" : "Sign out"}</button>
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
            {role === "demo" ? <Badge>Demo session</Badge> : null}
            {items.length ? (
              <label className="project-select"><span className="sr-only">Selected project</span>
                <select onChange={(event) => projectChanged(event.target.value)} value={project?.id ?? ""}>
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
