export type Session =
  | { role: "operator"; account: { id: string; email: string } }
  | { role: "anonymous" };

export interface Project {
  id: string;
  name: string;
  description: string | null;
  dappUrl: string | null;
  archived: boolean;
  paused: boolean;
  liveSponsorship: boolean;
  activeVersion: number | null;
  pendingPolicyVersion?: number | null;
  publicationRequestedAt?: string | null;
  createdAt: string;
}

export interface Readiness {
  network: "pharos-atlantic";
  chainId: number;
  policyPublication: boolean;
  live: boolean;
  blockers: string[];
}

export interface Policy {
  enabled: boolean;
  allowAnyWallet: boolean;
  wallets: string[];
  calls: { target: string; selector: string }[];
  walletDailyLimit: number;
  walletWeeklyLimit: number;
  projectDailyLimit: number;
  projectWeeklyLimit: number;
  dailyBudgetWei: string;
  weeklyBudgetWei: string;
  maxGas: string;
  maxFeePerGasWei: string;
}

export interface PolicyVersion {
  version: number;
  policy: Policy;
  createdAt: string;
  activationHash?: string | null;
  submissionHash?: string | null;
}

export interface PolicyPublication {
  state: "queued" | "active";
  project: Project;
}

export interface PolicyPreview {
  mode: "draft";
  version: number;
  eligibility: Eligibility;
}

export interface RequestRecord {
  id: string;
  projectId: string;
  transaction?: {
    sender: string;
    to: string;
    data: string;
    value: string;
    gasLimit: string;
    maxFeePerGas: string;
    maxPriorityFeePerGas: string;
  };
  status: string;
  code?: string | null;
  message?: string | null;
  hash?: string | null;
  explorerUrl?: string | null;
  feePayer?: string | null;
  feeWei?: string | null;
  receipt?: unknown;
  settlement?: unknown;
  createdAt: string;
  updatedAt: string;
  submittedAt?: string | null;
  reservationHash?: string | null;
  confirmedAt?: string | null;
}

export interface Activity {
  requests: RequestRecord[];
  totals: {
    requests: number;
    successful: number;
    failed: number;
    rejected: number;
    settledSpendWei: string;
    unresolvedSpend: number;
    avgConfirmationMs?: number | null;
  };
  byProject?: { projectId: string; name: string; requests: number; settledSpendWei: string }[];
  byWallet?: { wallet: string; requests: number; settledSpendWei: string }[];
  cursor?: string | null;
}

export interface Eligibility {
  eligible: boolean;
  code: string;
  message: string;
  evidence?: Record<string, unknown>;
}

export interface Quota {
  source: string;
  paused: boolean;
  limits?: Record<string, unknown>;
  used?: Record<string, unknown>;
  remaining?: Record<string, unknown>;
  window?: unknown;
  message?: string;
}

export interface AccessKey {
  id: string;
  name: string;
  prefix?: string;
  createdAt: string;
  revokedAt?: string | null;
  lastUsedAt?: string | null;
}

export class ApiError extends Error {
  constructor(
    message: string,
    public readonly code: string,
    public readonly status: number,
  ) {
    super(message);
    this.name = "ApiError";
  }
}

interface RequestOptions {
  method?: "GET" | "POST" | "PATCH" | "DELETE";
  body?: unknown;
  signal?: AbortSignal;
}

export async function apiRequest<T>(path: string, options: RequestOptions = {}): Promise<T> {
  const response = await fetch("/api/v1" + path, {
    method: options.method ?? "GET",
    body: options.body === undefined ? undefined : JSON.stringify(options.body),
    headers: options.body === undefined ? undefined : { "Content-Type": "application/json" },
    cache: "no-store",
    credentials: "same-origin",
    signal: options.signal,
  });

  const data = response.headers.get("content-type")?.includes("json") ? await response.json() : undefined;

  if (!response.ok) {
    const issue = data?.error;
    const fields = issue?.code === "VALIDATION_ERROR" && Array.isArray(issue.details)
      ? issue.details.slice(0, 3).map(({ path, message }: { path: (string | number)[]; message: string }) => path.join(".") + " — " + message).join(" ")
      : "";
    const message = fields || issue?.message || "The workspace request failed.";
    throw new ApiError(message, issue?.code || "REQUEST_FAILED", response.status);
  }

  return data as T;
}

export function projectPath(id: string) {
  return "/projects/" + encodeURIComponent(id);
}
