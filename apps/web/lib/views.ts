export const views = [
  { id: "overview", name: "Project overview", navigationLabel: "Project overview" },
  { id: "flow", name: "SponsorFlow", navigationLabel: "Policies" },
  { id: "quota", name: "QuotaGuard", navigationLabel: "Quotas" },
  { id: "watch", name: "SponsorWatch", navigationLabel: "Activity" },
  { id: "sim", name: "SponsorSim", navigationLabel: "Test a request" },
  { id: "kit", name: "SponsorKit", navigationLabel: "SDK quickstart" },
  { id: "hub", name: "SponsorHub", navigationLabel: "Projects" },
] as const;

export type View = (typeof views)[number]["id"];

export function viewHref(view: View, project?: string) {
  const path = view === "overview" ? "/workspace" : "/workspace/" + view;
  return project ? path + "?project=" + encodeURIComponent(project) : path;
}
