import { createSponsorMcp } from '@sponsoros/mcp';
import { handleApi } from '@sponsoros/service';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 60;

const sponsorMcp = createSponsorMcp(handleApi, process.env.SPONSOROS_ORIGIN);

async function route(request: Request, { params }: { params: Promise<{ projectId: string }> }) {
  const { projectId } = await params;
  return sponsorMcp(request, projectId);
}

export { route as GET, route as POST, route as DELETE };
