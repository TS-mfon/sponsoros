const dateTime = new Intl.DateTimeFormat("en", {
  dateStyle: "medium",
  timeStyle: "short",
  timeZone: "UTC",
});

export function datetime(value: string | null | undefined) {
  if (!value) return "—";
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? "—" : dateTime.format(date) + " UTC";
}

export function shortHex(value: string | null | undefined) {
  if (!value) return "—";
  return value.length > 18 ? value.slice(0, 9) + "…" + value.slice(-6) : value;
}

export function explorerTx(hash: string | null | undefined) {
  return hash && /^0x[\da-f]{64}$/i.test(hash) ? "https://atlantic.pharosscan.xyz/tx/" + hash : null;
}

export function phrs(value: string | null | undefined) {
  if (value == null || !/^\d+$/.test(value)) return "—";
  const amount = BigInt(value);
  const unit = 10n ** 18n;
  const fraction = (amount % unit).toString().padStart(18, "0").replace(/0+$/, "");
  return (amount / unit).toString() + (fraction ? "." + fraction : "") + " PHRS";
}

export function titleCase(value: string) {
  return value.replace(/[_-]/g, " ").replace(/^./, (start) => start.toUpperCase());
}

export function externalUrl(value: string | null) {
  if (!value) return null;
  try {
    const url = new URL(value);
    return url.protocol === "https:" || url.protocol === "http:" ? url.href : null;
  } catch {
    return null;
  }
}

export function download(name: string, content: string, type = "application/json") {
  const url = URL.createObjectURL(new Blob([content], { type }));
  const link = document.createElement("a");
  link.href = url;
  link.download = name;
  link.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 1_000);
}

export function errorMessage(error: unknown) {
  return error instanceof Error ? error.message : "Something went wrong. Try again.";
}
