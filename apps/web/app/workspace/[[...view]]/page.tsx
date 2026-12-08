import { Suspense } from "react";
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { Workspace } from "@/components/workspace/Workspace";
import { Loading } from "@/components/ui";
import { views } from "@/lib/views";

interface PageProps {
  params: Promise<{ view?: string[] }>;
}

function getView(segments: string[] = []) {
  if (segments.length > 1) notFound();
  if (segments[0] === "login") return { id: "login" as const, name: "Sign in" };
  if (segments[0] === "signup") return { id: "signup" as const, name: "Create an account" };
  return views.find(({ id }) => id === (segments[0] ?? "overview")) ?? notFound();
}

export async function generateMetadata({ params }: PageProps): Promise<Metadata> {
  return { title: getView((await params).view).name };
}

export default async function WorkspacePage({ params }: PageProps) {
  const selected = getView((await params).view);
  return (
    <Suspense fallback={<main id="main-content" className="workspace-loading"><Loading>Opening workspace</Loading></main>}>
      <Workspace view={selected.id} />
    </Suspense>
  );
}
