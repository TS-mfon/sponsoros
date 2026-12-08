import Link from "next/link";
import { ArrowUpRight, LoaderCircle } from "lucide-react";
import type { ReactNode } from "react";
import { explorerTx, shortHex } from "@/lib/format";

export type Tone = "neutral" | "positive" | "notice" | "negative";

export function Brand() {
  return (
    <Link href="/" className="brand" aria-label="SponsorOS home">
      <span className="brand-mark" aria-hidden="true"><i /><i /><i /></span>
      <span>SponsorOS</span>
    </Link>
  );
}

export function Badge({ children, tone = "neutral" }: { children: ReactNode; tone?: Tone }) {
  return <span className={"badge badge-" + tone}>{children}</span>;
}

export function Notice({ children, tone = "notice" }: { children: ReactNode; tone?: Tone }) {
  return <div className={"notice notice-" + tone} role={tone === "negative" ? "alert" : "status"}>{children}</div>;
}

export function Loading({ children }: { children: ReactNode }) {
  return <p className="loading" role="status"><LoaderCircle size={16} aria-hidden="true" />{children}</p>;
}

export function PageHeader({ children, title, description }: { children?: ReactNode; title: string; description: string }) {
  return (
    <header className="page-heading">
      <div>
        <h1>{title}</h1>
        <p className="muted">{description}</p>
      </div>
      {children ? <div className="page-actions">{children}</div> : null}
    </header>
  );
}

export function EmptyState({ title, children, action }: { title: string; children: ReactNode; action?: ReactNode }) {
  return (
    <section className="empty-state">
      <h2>{title}</h2>
      <p className="muted">{children}</p>
      {action}
    </section>
  );
}

export function External({ href, children, className = "" }: { href: string; children: ReactNode; className?: string }) {
  return (
    <a href={href} target="_blank" rel="noopener noreferrer" className={"external " + className}>
      {children}<ArrowUpRight size={14} aria-hidden="true" />
    </a>
  );
}

export function TxLink({ hash, label }: { hash: string | null | undefined; label?: string }) {
  const href = explorerTx(hash);
  return href ? <External href={href} className={label ? "" : "mono"}>{label ?? shortHex(hash)}</External> : <span className="muted">—</span>;
}

export function DefinitionList({ entries }: { entries: { name: string; value: ReactNode }[] }) {
  return (
    <dl className="definition-list">
      {entries.map(({ name, value }) => <div key={name}><dt>{name}</dt><dd>{value}</dd></div>)}
    </dl>
  );
}

export function JsonBlock({ value }: { value: unknown }) {
  return <pre className="code-block"><code>{JSON.stringify(value, null, 2)}</code></pre>;
}
