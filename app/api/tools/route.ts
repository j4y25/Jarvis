import { currentUser, fail, sameOrigin } from "@/lib/auth";
import { executeToolCall } from "@/lib/tools";

export async function POST(req: Request) {
  const userId = await currentUser();
  if (!userId || !sameOrigin(req)) return fail("Not allowed", 403);
  const body = (await req.json().catch(() => ({}))) as {
    tool?: string;
    args?: Record<string, unknown>;
  };
  if (!body.tool) return fail("Tool name required");
  const result = await executeToolCall(userId, body.tool, body.args ?? {});
  return Response.json(result);
}
