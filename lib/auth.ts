import {
  randomBytes,
  scryptSync,
  timingSafeEqual,
  createHash,
  createHmac,
  createCipheriv,
  createDecipheriv,
} from "crypto";
import { promises as fs, existsSync, readFileSync, mkdirSync, writeFileSync } from "fs";
import path from "path";
import os from "os";
import { cookies } from "next/headers";
import { db } from "./db";
import type { UserProfile } from "./types";

const sha = (s: string) => createHash("sha256").update(s).digest("hex");

export function hash(password: string, salt = randomBytes(16).toString("hex")) {
  return `${salt}:${scryptSync(password, salt, 64).toString("hex")}`;
}

export function verify(password: string, stored: string) {
  const parts = stored.split(":");
  if (parts.length !== 2 || !parts[0]) return false;
  const derived = Buffer.from(hash(password, parts[0]), "utf8");
  const expected = Buffer.from(stored, "utf8");
  if (derived.length !== expected.length) return false;
  return timingSafeEqual(derived, expected);
}

let cachedMasterKey: Buffer | null = null;

function getMasterKey(): Buffer {
  if (cachedMasterKey) return cachedMasterKey;
  const envSecret = process.env.JARVIS_SECRET?.trim();
  if (envSecret) {
    cachedMasterKey = createHash("sha256").update(envSecret).digest();
    return cachedMasterKey;
  }
  const keyDir = process.env.VERCEL
    ? path.join(os.tmpdir(), ".jarvis-data")
    : path.join(process.cwd(), ".jarvis-data");
  const keyFile = path.join(keyDir, ".secret");
  try {
    if (existsSync(keyFile)) {
      const hex = readFileSync(keyFile, "utf8").trim();
      if (hex.length === 64) {
        cachedMasterKey = Buffer.from(hex, "hex");
        return cachedMasterKey;
      }
    }
    mkdirSync(keyDir, { recursive: true });
    const key = randomBytes(32);
    writeFileSync(keyFile, key.toString("hex"), { mode: 0o600 });
    cachedMasterKey = key;
    return cachedMasterKey;
  } catch {
    cachedMasterKey = createHash("sha256").update("jarvis-ephemeral-dev-key").digest();
    return cachedMasterKey;
  }
}

export function encryptSecret(plain: string): string {
  if (!plain) return "";
  const key = getMasterKey();
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key, iv);
  const encrypted = Buffer.concat([cipher.update(plain, "utf8"), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `v1:${iv.toString("hex")}:${tag.toString("hex")}:${encrypted.toString("hex")}`;
}

export function decryptSecret(payload: string | undefined): string {
  if (!payload) return "";
  if (!payload.startsWith("v1:")) return payload;
  try {
    const [, ivHex, tagHex, dataHex] = payload.split(":");
    if (!ivHex || !tagHex || !dataHex) return "";
    const decipher = createDecipheriv("aes-256-gcm", getMasterKey(), Buffer.from(ivHex, "hex"));
    decipher.setAuthTag(Buffer.from(tagHex, "hex"));
    const dec = Buffer.concat([decipher.update(Buffer.from(dataHex, "hex")), decipher.final()]);
    return dec.toString("utf8");
  } catch {
    return "";
  }
}

export function maskSecret(secret: string | undefined): string {
  if (!secret) return "";
  if (secret.length <= 8) return "••••••••";
  return `${secret.slice(0, 4)}••••${secret.slice(-4)}`;
}

export type SessionPayload = {
  _id: string;
  email: string;
  name: string;
  isLocalGuest?: boolean;
  exp: number;
};

export function signSessionToken(payload: Omit<SessionPayload, "exp">, ttlMs = 14 * 864e5): string {
  const full: SessionPayload = { ...payload, exp: Date.now() + ttlMs };
  const body = Buffer.from(JSON.stringify(full), "utf8").toString("base64url");
  const sig = createHmac("sha256", getMasterKey()).update(body).digest("base64url");
  return `${body}.${sig}`;
}

export function verifySessionToken(token: string | undefined): SessionPayload | null {
  if (!token || !token.includes(".")) return null;
  const parts = token.split(".");
  if (parts.length !== 2) return null;
  const [body, sig] = parts;
  if (!body || !sig) return null;
  try {
    const expected = createHmac("sha256", getMasterKey()).update(body).digest("base64url");
    const a = Buffer.from(sig, "utf8");
    const b = Buffer.from(expected, "utf8");
    if (a.length !== b.length || !timingSafeEqual(a, b)) return null;
    const parsed = JSON.parse(Buffer.from(body, "base64url").toString("utf8")) as SessionPayload;
    if (!parsed?._id || !parsed.exp || parsed.exp <= Date.now()) return null;
    return parsed;
  } catch {
    return null;
  }
}

export async function startSession(
  userOrId: string | { _id: string; email: string; name: string; isLocalGuest?: boolean }
) {
  const profile =
    typeof userOrId === "string"
      ? { _id: userOrId, email: "", name: "Commander", isLocalGuest: false }
      : userOrId;

  const signedToken = signSessionToken(profile);
  const d = await db();
  await d
    .collection("sessions")
    .insertOne({
      token: sha(signedToken),
      userId: profile._id,
      expires: new Date(Date.now() + 14 * 864e5),
    })
    .catch(() => {});

  (await cookies()).set("session", signedToken, {
    httpOnly: true,
    sameSite: "lax",
    secure:
      process.env.NODE_ENV === "production" &&
      (Boolean(process.env.VERCEL) || Boolean(process.env.APP_URL?.startsWith("https://"))),
    maxAge: 14 * 86400,
    path: "/",
  });
}

export async function endSession() {
  const jar = await cookies();
  const val = jar.get("session")?.value;
  if (val) {
    await (await db())
      .collection("sessions")
      .deleteOne({ token: sha(val) })
      .catch(() => {});
  }
  jar.delete("session");
}

export async function currentUser(): Promise<string | null> {
  const profile = await currentUserProfile();
  return profile?._id ?? null;
}

export async function currentUserProfile(): Promise<UserProfile | null> {
  const token = (await cookies()).get("session")?.value;
  if (!token) return null;

  const verified = verifySessionToken(token);
  const d = await db();

  if (verified) {
    if (d.engine !== "local-vault") {
      const u = await d
        .collection("users")
        .findOne(
          { _id: verified._id },
          { projection: { email: 1, name: 1, isLocalGuest: 1, createdAt: 1 } }
        );
      if (u) {
        return {
          _id: String(u._id),
          email: String(u.email ?? verified.email),
          name: String(u.name ?? verified.name),
          isLocalGuest: Boolean(u.isLocalGuest ?? verified.isLocalGuest),
          createdAt: u.createdAt ? new Date(String(u.createdAt)).toISOString() : undefined,
        };
      }
    }
    return {
      _id: verified._id,
      email: verified.email,
      name: verified.name,
      isLocalGuest: verified.isLocalGuest,
    };
  }

  // Legacy opaque session token lookup
  const s = await d
    .collection("sessions")
    .findOne({ token: sha(token), expires: { $gt: new Date() } });
  if (!s) return null;
  const u = await d
    .collection("users")
    .findOne(
      { _id: String(s.userId) },
      { projection: { email: 1, name: 1, isLocalGuest: 1, createdAt: 1 } }
    );
  if (!u) return null;
  return {
    _id: String(u._id),
    email: String(u.email ?? ""),
    name: String(u.name ?? String(u.email ?? "Commander").split("@")[0]),
    isLocalGuest: Boolean(u.isLocalGuest),
    createdAt: u.createdAt ? new Date(String(u.createdAt)).toISOString() : undefined,
  };
}

export function sameOrigin(req: Request): boolean {
  const origin = req.headers.get("origin");
  if (!origin) {
    const fetchSite = req.headers.get("sec-fetch-site");
    return !fetchSite || fetchSite === "same-origin" || fetchSite === "none";
  }
  const allowedOrigins = new Set<string>();
  if (process.env.APP_URL) {
    try {
      allowedOrigins.add(new URL(process.env.APP_URL).origin);
    } catch {
      /* ignore invalid APP_URL */
    }
  }
  const host = req.headers.get("x-forwarded-host") ?? req.headers.get("host");
  const proto = req.headers.get("x-forwarded-proto") ?? (origin.startsWith("https://") ? "https" : "http");
  if (host) {
    allowedOrigins.add(`${proto}://${host}`);
  }
  // Allow localhost <-> 127.0.0.1 equivalent ports in local dev
  try {
    const reqOrigin = new URL(origin);
    if (allowedOrigins.has(reqOrigin.origin)) return true;
    if (
      (reqOrigin.hostname === "localhost" || reqOrigin.hostname === "127.0.0.1") &&
      host
    ) {
      const hostName = host.split(":")[0];
      const hostPort = host.split(":")[1] ?? "";
      if (
        (hostName === "localhost" || hostName === "127.0.0.1") &&
        reqOrigin.port === hostPort
      ) {
        return true;
      }
    }
  } catch {
    return false;
  }
  return false;
}

export const fail = (error: string, status = 400) => Response.json({ error }, { status });

export async function ensureDataDir() {
  await fs.mkdir(path.join(process.cwd(), ".jarvis-data"), { recursive: true });
}
