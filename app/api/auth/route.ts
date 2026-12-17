import { db, makeId } from "@/lib/db";
import {
  currentUserProfile,
  endSession,
  fail,
  hash,
  sameOrigin,
  startSession,
  verify,
} from "@/lib/auth";

const hits = new Map<string, { n: number; reset: number }>();

export async function GET() {
  const user = await currentUserProfile();
  if (!user) return fail("Not signed in", 401);
  return Response.json({ user });
}

export async function POST(req: Request) {
  if (!sameOrigin(req)) return fail("Blocked origin", 403);
  const body = (await req.json().catch(() => ({}))) as {
    mode?: string;
    email?: string;
    password?: string;
    name?: string;
  };
  const mode = body.mode ?? "login";
  const users = (await db()).collection("users");

  if (mode === "demo") {
    const demoEmail = "operator@jarvis.local";
    const fixedDemoId = "000000000000000000000001";
    let user = await users.findOne({ email: demoEmail });
    let userId = user ? String(user._id) : fixedDemoId;
    if (!user) {
      const res = await users.insertOne({
        _id: fixedDemoId,
        email: demoEmail,
        name: "Local Commander",
        password: hash(makeId() + makeId()),
        role: "operator",
        isLocalGuest: true,
        createdAt: new Date(),
      });
      userId = res.insertedId;
    }
    await startSession({
      _id: userId,
      email: demoEmail,
      name: String(user?.name ?? "Local Commander"),
      isLocalGuest: true,
    });
    return Response.json({ ok: true, mode: "demo" });
  }

  const email = body.email;
  const password = body.password;
  if (
    typeof email !== "string" ||
    typeof password !== "string" ||
    !/^\S+@\S+\.\S+$/.test(email) ||
    password.length < 8 ||
    password.length > 128
  ) {
    return fail("Enter a valid email and a password of 8 to 128 characters.");
  }

  const key = email.toLowerCase().trim();
  let h = hits.get(key);
  if (!h || h.reset < Date.now()) hits.set(key, (h = { n: 0, reset: Date.now() + 15 * 60000 }));
  if (++h.n > 12) return fail("Too many attempts. Try again in 15 minutes.", 429);

  if (mode === "register") {
    const displayName =
      typeof body.name === "string" && body.name.trim()
        ? body.name.trim().slice(0, 60)
        : key.split("@")[0];
    try {
      const r = await users.insertOne({
        email: key,
        name: displayName,
        password: hash(password),
        role: "user",
        isLocalGuest: false,
        createdAt: new Date(),
      });
      await startSession({
        _id: r.insertedId,
        email: key,
        name: displayName,
        isLocalGuest: false,
      });
    } catch (e) {
      if ((e as { code?: number }).code === 11000) {
        return fail("An account with that email already exists.");
      }
      throw e;
    }
  } else {
    const u = await users.findOne({ email: key });
    if (!u || !verify(password, String(u.password ?? ""))) {
      return fail("Email or password is incorrect.", 401);
    }
    await startSession({
      _id: String(u._id),
      email: String(u.email ?? key),
      name: String(u.name ?? key.split("@")[0]),
      isLocalGuest: Boolean(u.isLocalGuest),
    });
  }
  return Response.json({ ok: true });
}

export async function PATCH(req: Request) {
  if (!sameOrigin(req)) return fail("Blocked origin", 403);
  const profile = await currentUserProfile();
  if (!profile) return fail("Sign in again.", 401);
  const body = (await req.json().catch(() => ({}))) as { name?: string };
  const name = typeof body.name === "string" ? body.name.trim().slice(0, 60) : "";
  if (!name) return fail("Name cannot be empty.");
  await (await db()).collection("users").updateOne({ _id: profile._id }, { $set: { name } });
  await startSession({ ...profile, name });
  return Response.json({ ok: true, name });
}

export async function DELETE(req: Request) {
  if (!sameOrigin(req)) return fail("Blocked origin", 403);
  await endSession();
  return Response.json({ ok: true });
}
