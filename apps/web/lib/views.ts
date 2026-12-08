export const views = [
  { id: "overview", name: "Project overview" },
  { id: "flow", name: "SponsorFlow", subtitle: "Policies" },
  { id: "quota", name: "QuotaGuard", subtitle: "Usage & limits" },
  { id: "watch", name: "SponsorWatch", subtitle: "Transactions" },
  { id: "sim", name: "SponsorSim", subtitle: "Scenarios" },
  { id: "kit", name: "SponsorKit", subtitle: "SDK & examples" },
  { id: "hub", name: "SponsorHub", subtitle: "Projects & access" },
] as const;

export type View = (typeof views)[number]["id"];

export function viewHref(view: View, project?: string) {
  const path = view === "overview" ? "/workspace" : "/workspace/" + view;
  return project ? path + "?project=" + encodeURIComponent(project) : path;
}
