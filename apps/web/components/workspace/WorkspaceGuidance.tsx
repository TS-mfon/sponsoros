"use client";

import { ArrowLeft, ArrowRight, Compass } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { createContext, useContext, useEffect, useRef, useState, type Dispatch, type ReactNode, type RefObject, type SetStateAction } from "react";
import { Badge } from "@/components/ui";
import { viewHref, views, type View } from "@/lib/views";
import { ContextHelp } from "./ContextHelp";

type TourState = "new" | "starting" | "active" | "finished";
const TourContext = createContext<[TourState, Dispatch<SetStateAction<TourState>>] | null>(null);
const tourViews = ["overview", "hub", "flow", "sim", "quota", "watch", "kit"] as const satisfies readonly View[];
const viewNames = Object.fromEntries(views.map(({ id, name }) => [id, name])) as Record<View, string>;

const guidance: Record<View, { title: string; instruction: string; help: string; needsProject?: string }> = {
  overview: {
    title: "Find your next step",
    instruction: "The overview links your setup steps and shows whether your project can use SponsorOS’s managed Atlantic provider.",
    help: "Follow setup, see which policy is published, and check the managed provider before you send a live request.",
  },
  hub: {
    title: "Register your dApp",
    instruction: "Review your project details and create an API key for a trusted server integration when you’re ready.",
    needsProject: "Create a project with the form below. Your selected project follows you through the rest of the tour.",
    help: "Create and select projects, manage their settings, and issue or revoke project-scoped API keys.",
  },
  flow: {
    title: "Decide which calls qualify",
    instruction: "Choose permitted wallets and calls, then set their caps. Save a draft to preview it, or use Save and activate when the Atlantic provider is available.",
    needsProject: "SponsorFlow saves the rules for a project. Create or choose a project in SponsorHub to try the policy builder.",
    help: "Configure allowed wallets, contract selectors, and budgets. A saved version is a draft until Atlantic confirms its publication.",
  },
  sim: {
    title: "Preview an exact call",
    instruction: "Select a saved version and fill in the public sender, target, and call data. A draft preview evaluates the rules without broadcasting a transaction.",
    needsProject: "SponsorSim evaluates an exact call against a saved draft or published policy. Choose a project before entering the call.",
    help: "Draft previews check saved rules. Live preflight also reads Atlantic state. Both return a decision before submission.",
  },
  quota: {
    title: "Read the wallet allowance",
    instruction: "Enter a wallet address. Compare its configured limits with the on-chain allowance when the managed sponsor is connected.",
    needsProject: "QuotaGuard shows a selected project’s limits and available on-chain allowances.",
    help: "Look up a wallet’s allowance for the daily and weekly windows. Published policies can report actual on-chain usage.",
  },
  watch: {
    title: "Read the request evidence",
    instruction: "Open a recorded request for its status and receipt. Requests can be rejected before submission. Spend totals count settled fees, and draft previews stay in SponsorSim.",
    needsProject: "SponsorWatch displays recorded requests and settled fees for your projects. Choose a project to view its history.",
    help: "Recorded requests include pre-submission rejections and on-chain results. Settled spend comes from fee evidence.",
  },
  kit: {
    title: "Connect your application",
    instruction: "Download the SDK and copy the server integration using your project ID and project key. Start with the preview example before sending on Atlantic.",
    help: "Install the SDK, preview a saved policy with a public wallet address, and use an authorized sender signer for live requests.",
  },
};

export function WorkspaceTourProvider({ children }: { children: ReactNode }) {
  const tour = useState<TourState>("new");
  return <TourContext.Provider value={tour}>{children}</TourContext.Provider>;
}

function SiteTour({
  view, projectId, heading, onFinish,
}: { view: View; projectId?: string; heading: RefObject<HTMLHeadingElement | null>; onFinish: () => void }) {
  const index = tourViews.indexOf(view);
  const step = guidance[view];
  const previous = tourViews[index - 1];
  const next = tourViews[index + 1];

  useEffect(() => {
    heading.current?.focus();
  }, [heading, view]);

  return (
    <section className="site-tour" aria-label="Site tour" onKeyDown={(event) => { if (event.key === "Escape") onFinish(); }}>
      <span className="icon-tile site-tour-icon"><Compass size={21} aria-hidden="true" /></span>
      <div className="site-tour-step">
        <Badge tone="positive">Step {index + 1} of {tourViews.length}</Badge>
        <h2 ref={heading} tabIndex={-1}>{step.title}</h2>
        <p>{projectId ? step.instruction : step.needsProject ?? step.instruction}</p>
        <div className="button-row site-tour-actions">
          {previous ? <Link className="button button-small" href={viewHref(previous, projectId)} aria-label={"Back to " + viewNames[previous]}><ArrowLeft size={15} aria-hidden="true" /> Back</Link> : null}
          {next
            ? <Link className="button button-primary button-small" href={viewHref(next, projectId)} aria-label={"Next to " + viewNames[next]}>Next <ArrowRight size={15} aria-hidden="true" /></Link>
            : <button className="button button-primary button-small" type="button" onClick={onFinish}>Finish tour</button>}
          {next ? <button className="button button-quiet button-small" type="button" onClick={onFinish}>Skip tour</button> : null}
        </div>
      </div>
    </section>
  );
}

export function WorkspaceGuidance({ view, projectId, signedIn }: { view: View; projectId?: string; signedIn: boolean }) {
  const router = useRouter();
  const state = useContext(TourContext);
  if (!state) throw new Error("WorkspaceGuidance requires WorkspaceTourProvider.");
  const [tour, setTour] = state;
  const button = useRef<HTMLButtonElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const atStart = tour === "starting" && view === "overview";
  const active = signedIn && (tour === "active" || atStart);

  useEffect(() => {
    if (atStart) setTour("active");
  }, [atStart, setTour]);

  function openTour() {
    if (active) {
      heading.current?.focus();
    } else if (view === "overview") {
      setTour("active");
    } else {
      setTour("starting");
      router.push(viewHref("overview", projectId));
    }
  }

  function finishTour() {
    setTour("finished");
    button.current?.focus();
  }

  const tourLabel = active ? "Jump to site tour" : tour === "finished" ? "Replay site tour" : "Start site tour";
  return (
    <div className="workspace-guidance">
      <div className="guidance-toolbar">
        {signedIn ? (
          <button className="button button-soft button-small guidance-button" ref={button} type="button" aria-label={tourLabel} onClick={openTour}>
            <Compass size={16} aria-hidden="true" /> {tour === "finished" ? "Replay site tour" : "Site tour"}
          </button>
        ) : null}
        <ContextHelp key={view} subject={viewNames[view]} detail={guidance[view].help} />
      </div>
      {active ? <SiteTour view={view} projectId={projectId} heading={heading} onFinish={finishTour} /> : null}
    </div>
  );
}
