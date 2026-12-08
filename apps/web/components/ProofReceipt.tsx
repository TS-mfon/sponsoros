import { ArrowDownRight, Check, ShieldCheck } from "lucide-react";
import { Badge, TxLink } from "@/components/ui";
import { shortHex } from "@/lib/format";
import { atlanticProof } from "@/lib/proof";

export function ProofReceipt() {
  return (
    <figure className="proof-receipt">
      <header className="proof-header">
        <span className="proof-type mono">{atlanticProof.type}</span>
        <div><strong>Native sponsored transaction</strong><p className="muted">Historical FaucetSponsor receipt</p></div>
        <Badge tone="positive"><Check size={13} aria-hidden="true" /> Confirmed</Badge>
      </header>
      <dl className="proof-roles">
        <div>
          <dt><ArrowDownRight size={16} aria-hidden="true" /> Sender</dt>
          <dd className="mono" title={atlanticProof.sender}>{shortHex(atlanticProof.sender)}</dd>
        </div>
        <div>
          <dt><ShieldCheck size={16} aria-hidden="true" /> RPC payer</dt>
          <dd className="mono" title={atlanticProof.payer}>{shortHex(atlanticProof.payer)}</dd>
        </div>
      </dl>
      <figcaption>
        <span>Block <span className="mono">{atlanticProof.block.toLocaleString("en-US")}</span></span>
        <TxLink hash={atlanticProof.hash} label="Open historical receipt" />
      </figcaption>
    </figure>
  );
}
