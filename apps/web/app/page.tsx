import Link from "next/link";
import { ArrowDown, ArrowRight, Braces, FlaskConical, FolderClosed, Radar, Shield, SlidersHorizontal } from "lucide-react";
import { NetworkField } from "@/components/NetworkField";
import { Brand, External } from "@/components/ui";
import { docs } from "@/lib/docs";

const modules = [
  { name: "SponsorFlow", icon: SlidersHorizontal, description: "Set which wallets, contracts, and functions you sponsor." },
  { name: "QuotaGuard", icon: Shield, description: "Set spending caps and inspect on-chain reservations." },
  { name: "SponsorWatch", icon: Radar, description: "Follow requests through confirmation and fee settlement." },
  { name: "SponsorSim", icon: FlaskConical, description: "Preflight your transaction against project rules and Atlantic state." },
  { name: "SponsorKit", icon: Braces, description: "Prepare, sign, and submit native sponsored transactions with the SDK." },
  { name: "SponsorHub", icon: FolderClosed, description: "Manage projects and project-scoped credentials." },
];

export default function Home() {
  return (
    <main id="main-content" className="landing">
      <section className="landing-hero" aria-labelledby="hero-title">
        <NetworkField />
        <header className="landing-nav">
          <Brand />
          <nav aria-label="Main navigation">
            <a className="landing-tools-link" href="#tools">Tools</a>
            <Link href="/workspace/kit" className="landing-sdk-link">SDK</Link>
            <Link href="/workspace/login">Sign in</Link>
            <Link href="/workspace/signup" className="landing-create-account">Create account</Link>
          </nav>
        </header>
        <div className="hero-copy">
          <h1 id="hero-title"><span>Gas sponsorship.</span><span>Under control.</span></h1>
          <p className="hero-summary">Set your policy, sponsor eligible transactions, and track fees on Pharos Atlantic.</p>
          <Link href="/workspace" className="hero-open" aria-label="Open workspace"><ArrowRight size={27} strokeWidth={1.6} aria-hidden="true" /></Link>
        </div>
        <a className="hero-scroll" href="#tools">Explore the tools <ArrowDown size={15} aria-hidden="true" /></a>
        <p className="hero-network"><span className="network-dot" /> Pharos Atlantic</p>
      </section>

      <section className="landing-section site-width" id="tools" aria-labelledby="tools-title">
        <div className="landing-section-heading">
          <h2 id="tools-title">Your sponsorship workspace</h2>
          <Link href="/workspace/signup" className="text-link">Create an account <ArrowRight size={16} aria-hidden="true" /></Link>
        </div>
        <ul className="module-list">
          {modules.map(({ name, icon: Icon, description }) => (
            <li key={name}>
              <Icon aria-hidden="true" size={22} />
              <div><h3>{name}</h3><p className="muted">{description}</p></div>
            </li>
          ))}
        </ul>
      </section>

      <footer className="landing-footer site-width">
        <Brand />
        <div>
          <External href={docs.network}>Network docs</External>
          <Link href="/workspace/kit" className="text-link">SDK guide</Link>
        </div>
      </footer>
    </main>
  );
}
