import type { ReactNode } from "react";
import { WorkspaceTourProvider } from "@/components/workspace/WorkspaceGuidance";

export default function WorkspaceLayout({ children }: { children: ReactNode }) {
  return <WorkspaceTourProvider>{children}</WorkspaceTourProvider>;
}
