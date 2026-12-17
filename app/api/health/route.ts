import { dbStatus } from "@/lib/db";
import { currentUser } from "@/lib/auth";
import { listAvailableModels } from "@/lib/settings";

export async function GET() {
  try {
    const [dbInfo, userId] = await Promise.all([dbStatus(), currentUser()]);
    let providersSummary: { id: string; name: string; configured: boolean; models: number }[] = [];
    if (userId) {
      const { providers } = await listAvailableModels(userId);
      providersSummary = providers.map((p) => ({
        id: p.id,
        name: p.name,
        configured: p.configured,
        models: p.models.length,
      }));
    }
    return Response.json({
      ok: true,
      service: "JARVIS Full-Stack AI",
      version: "2.0.0",
      db: dbInfo,
      authenticated: Boolean(userId),
      providers: providersSummary,
      timestamp: new Date().toISOString(),
    });
  } catch (e) {
    return Response.json(
      { ok: false, error: e instanceof Error ? e.message : "Health check failed" },
      { status: 500 }
    );
  }
}
