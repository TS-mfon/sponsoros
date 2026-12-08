import Link from "next/link";
import { ArrowRight, Braces, FlaskConical, FolderClosed, Radar, Shield, SlidersHorizontal } from "lucide-react";
import { Brand, External } from "@/components/ui";
import { ProofReceipt } from "@/components/ProofReceipt";
import { StartDemo } from "@/components/StartDemo";
import { docs } from "@/lib/proof";

const modules = [
  { name: "SponsorFlow", icon: SlidersHorizontal, description: "Version policies for wallets, target contracts, and gas ceilings." },
  { name: "QuotaGuard", icon: Shield, description: "Inspect limits, reserved usage, and the next quota window." },
  { name: "SponsorWatch", icon: Radar, description: "Follow confirmed receipts, fee attribution, and settlement evidence." },
  { name: "SponsorSim", icon: FlaskConical, description: "Test policy scenarios on isolated usage snapshots." },
  { name: "SponsorKit", icon: Braces, description: "Integrate with the TypeScript SDK and a wallet that signs native transactions." },
  { name: "SponsorHub", icon: FolderClosed, description: "Manage projects and scoped API credentials." },
];

export default function Home() {
  return (
    <div className="landing">
      <header className="landing-nav site-width">
        <Brand />
        <nav aria-label="Main navigation">
          <a className="landing-tools-link" href="#tools">Tools</a>
          <Link href="/workspace/kit">SDK</Link>
          <Link href="/workspace/login" className="button">Operator sign-in <ArrowRight size={15} aria-hidden="true" /></Link>
        </nav>
      </header>

      <main id="main-content">
        <section className="hero site-width">
          <div className="hero-copy">
            <p className="network-label"><span className="network-dot" /> Pharos Atlantic Testnet</p>
            <h1>Gas sponsorship, under your control.</h1>
            <p className="hero-summary">Set the rules for native sponsored transactions. Track who paid, what executed, and which evidence confirms it.</p>
            <div className="hero-actions">
              <StartDemo />
              <Link href="/workspace/kit" className="text-link">Read the SDK guide</Link>
            </div>
          </div>
          <div className="hero-art">
            <ProofReceipt />
          </div>
        </section>

        <section className="landing-section site-width" id="tools" aria-labelledby="tools-title">
          <div className="landing-section-heading">
            <h2 id="tools-title">Operate sponsorship from one workspace.</h2>
            <p className="muted">Build a policy, test the boundaries, and follow the transactions it sponsors.</p>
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
      </main>

      <footer className="landing-footer site-width">
        <Brand />
        <div>
          <External href={docs.network}>Network docs</External>
          <External href={docs.campaign}>Challenge rules</External>
        </div>
      </footer>
    </div>
  );
}
