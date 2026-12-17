import { MongoClient, Db, ObjectId, Collection, Document } from "mongodb";
import { promises as fs } from "fs";
import path from "path";
import os from "os";
import crypto from "crypto";

export type DbEngine = "mongodb" | "upstash-redis" | "local-vault";

type FilterValue = unknown;
export type Filter = Record<string, FilterValue>;
export type Update = {
  $set?: Record<string, unknown>;
  $setOnInsert?: Record<string, unknown>;
  $push?: Record<string, unknown>;
  $inc?: Record<string, number>;
  $unset?: Record<string, unknown>;
};

export interface CollectionCursor<T extends Record<string, unknown>> {
  sort(spec: Record<string, 1 | -1>): CollectionCursor<T>;
  limit(n: number): CollectionCursor<T>;
  toArray(): Promise<T[]>;
}

export interface JarvisCollection<T extends Record<string, unknown> = Record<string, unknown>> {
  findOne(filter: Filter, options?: { projection?: Record<string, 0 | 1> }): Promise<T | null>;
  find(filter: Filter, options?: { projection?: Record<string, 0 | 1> }): CollectionCursor<T>;
  insertOne(doc: Partial<T>): Promise<{ insertedId: string }>;
  updateOne(
    filter: Filter,
    update: Update,
    options?: { upsert?: boolean }
  ): Promise<{ matchedCount: number; modifiedCount: number; upsertedId?: string }>;
  findOneAndUpdate(
    filter: Filter,
    update: Update,
    options?: { upsert?: boolean; returnDocument?: "before" | "after" }
  ): Promise<T | null>;
  deleteOne(filter: Filter): Promise<{ deletedCount: number }>;
  deleteMany(filter: Filter): Promise<{ deletedCount: number }>;
  countDocuments(filter?: Filter): Promise<number>;
}

export interface JarvisDb {
  engine: DbEngine;
  detail: string;
  collection<T extends Record<string, unknown> = Record<string, unknown>>(
    name: string
  ): JarvisCollection<T>;
}

const isHex24 = (v: unknown): v is string => typeof v === "string" && /^[a-f0-9]{24}$/i.test(v);

export function validId(id: unknown): id is string {
  return typeof id === "string" && isHex24(id);
}

export function makeId(): string {
  return crypto.randomBytes(12).toString("hex");
}

function normalizeDoc<T extends Record<string, unknown>>(doc: unknown): T | null {
  if (!doc || typeof doc !== "object") return null;
  const copy = { ...(doc as Record<string, unknown>) };
  if (copy._id && typeof copy._id === "object" && "toHexString" in (copy._id as object)) {
    copy._id = (copy._id as ObjectId).toHexString();
  }
  return copy as T;
}

function toMongoFilter(filter: Filter): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(filter)) {
    if (k === "_id" && isHex24(v)) {
      out._id = { $in: [v, new ObjectId(v)] };
    } else if (k === "$or" && Array.isArray(v)) {
      out.$or = v.map((sub) => toMongoFilter(sub as Filter));
    } else {
      out[k] = v;
    }
  }
  return out;
}

function wrapMongoCollection<T extends Record<string, unknown>>(
  col: Collection<Document>
): JarvisCollection<T> {
  return {
    async findOne(filter, options) {
      const doc = await col.findOne(toMongoFilter(filter), options);
      return normalizeDoc<T>(doc);
    },
    find(filter, options) {
      let cursor = col.find(toMongoFilter(filter), options);
      const api: CollectionCursor<T> = {
        sort(spec) {
          cursor = cursor.sort(spec);
          return api;
        },
        limit(n) {
          cursor = cursor.limit(n);
          return api;
        },
        async toArray() {
          const rows = await cursor.toArray();
          return rows.map((r) => normalizeDoc<T>(r)!);
        },
      };
      return api;
    },
    async insertOne(doc) {
      const payload: Record<string, unknown> = { ...doc };
      if (payload._id === undefined) payload._id = new ObjectId();
      else if (isHex24(payload._id)) payload._id = new ObjectId(payload._id);
      const res = await col.insertOne(payload);
      return { insertedId: res.insertedId.toString() };
    },
    async updateOne(filter, update, options) {
      const mongoFilter = toMongoFilter(filter);
      const mongoUpdate: Record<string, unknown> = { ...update };
      if (
        options?.upsert &&
        filter._id &&
        isHex24(filter._id) &&
        !update.$setOnInsert?._id
      ) {
        mongoFilter._id = new ObjectId(filter._id);
      }
      const res = await col.updateOne(mongoFilter, mongoUpdate, options);
      return {
        matchedCount: res.matchedCount,
        modifiedCount: res.modifiedCount,
        upsertedId: res.upsertedId ? res.upsertedId.toString() : undefined,
      };
    },
    async findOneAndUpdate(filter, update, options) {
      const doc = await col.findOneAndUpdate(
        toMongoFilter(filter),
        update as Record<string, unknown>,
        {
          upsert: options?.upsert,
          returnDocument: options?.returnDocument ?? "after",
        }
      );
      return normalizeDoc<T>(doc);
    },
    async deleteOne(filter) {
      const res = await col.deleteOne(toMongoFilter(filter));
      return { deletedCount: res.deletedCount };
    },
    async deleteMany(filter) {
      const res = await col.deleteMany(toMongoFilter(filter));
      return { deletedCount: res.deletedCount };
    },
    async countDocuments(filter = {}) {
      return col.countDocuments(toMongoFilter(filter));
    },
  };
}

// --- Persistent Local Vault & Upstash Serverless Fallback ---
type VaultData = Record<string, Record<string, unknown>[]>;

const DATA_DIR = process.env.VERCEL
  ? path.join(os.tmpdir(), ".jarvis-data")
  : path.join(process.cwd(), ".jarvis-data");
const VAULT_FILE = path.join(DATA_DIR, "vault.json");

function reviveDates(obj: unknown): unknown {
  if (Array.isArray(obj)) return obj.map(reviveDates);
  if (obj && typeof obj === "object") {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(obj)) {
      if (
        (k === "expires" || k === "createdAt" || k === "updatedAt") &&
        typeof v === "string" &&
        /^\d{4}-\d{2}-\d{2}T/.test(v)
      ) {
        out[k] = new Date(v);
      } else {
        out[k] = reviveDates(v);
      }
    }
    return out;
  }
  return obj;
}

function matchesFilter(doc: Record<string, unknown>, filter: Filter): boolean {
  for (const [key, cond] of Object.entries(filter)) {
    if (key === "$or" && Array.isArray(cond)) {
      if (!cond.some((sub) => matchesFilter(doc, sub as Filter))) return false;
      continue;
    }
    const val = doc[key];
    if (cond && typeof cond === "object" && !(cond instanceof Date) && !(cond instanceof RegExp)) {
      const ops = cond as Record<string, unknown>;
      if ("$gt" in ops) {
        const cmp = ops.$gt instanceof Date ? ops.$gt.getTime() : Number(ops.$gt);
        const cur = val instanceof Date ? val.getTime() : Number(val);
        if (!(cur > cmp)) return false;
      }
      if ("$lt" in ops) {
        const cmp = ops.$lt instanceof Date ? ops.$lt.getTime() : Number(ops.$lt);
        const cur = val instanceof Date ? val.getTime() : Number(val);
        if (!(cur < cmp)) return false;
      }
      if ("$in" in ops && Array.isArray(ops.$in)) {
        if (!ops.$in.some((item) => String(item) === String(val))) return false;
      }
      if ("$regex" in ops) {
        const re = new RegExp(String(ops.$regex), String(ops.$options ?? "i"));
        if (!re.test(String(val ?? ""))) return false;
      }
    } else if (cond instanceof RegExp) {
      if (!cond.test(String(val ?? ""))) return false;
    } else {
      const left = val instanceof Date ? val.toISOString() : val;
      const right = cond instanceof Date ? cond.toISOString() : cond;
      if (left !== right) return false;
    }
  }
  return true;
}

function applyProjection<T extends Record<string, unknown>>(
  doc: T,
  projection?: Record<string, 0 | 1>
): T {
  if (!projection) return structuredClone(doc);
  const includes = Object.entries(projection).filter(([, v]) => v === 1).map(([k]) => k);
  if (!includes.length) return structuredClone(doc);
  const out: Record<string, unknown> = { _id: doc._id };
  for (const key of includes) {
    if (key in doc) out[key] = structuredClone(doc[key]);
  }
  return out as T;
}

function applyUpdate(doc: Record<string, unknown>, update: Update, isInsert: boolean) {
  if (update.$set) {
    for (const [k, v] of Object.entries(update.$set)) doc[k] = structuredClone(v);
  }
  if (isInsert && update.$setOnInsert) {
    for (const [k, v] of Object.entries(update.$setOnInsert)) {
      if (!(k in doc)) doc[k] = structuredClone(v);
    }
  }
  if (update.$inc) {
    for (const [k, delta] of Object.entries(update.$inc)) {
      doc[k] = Number(doc[k] ?? 0) + delta;
    }
  }
  if (update.$push) {
    for (const [k, item] of Object.entries(update.$push)) {
      const arr = Array.isArray(doc[k]) ? (doc[k] as unknown[]) : [];
      if (item && typeof item === "object" && "$each" in (item as Record<string, unknown>)) {
        arr.push(...((item as { $each: unknown[] }).$each ?? []));
      } else {
        arr.push(structuredClone(item));
      }
      doc[k] = arr;
    }
  }
  if (update.$unset) {
    for (const k of Object.keys(update.$unset)) delete doc[k];
  }
}

class LocalVaultStore {
  private data: VaultData = {};
  private loaded = false;
  private writeQueue: Promise<void> = Promise.resolve();
  private filePath: string;
  private upstashUrl: string;
  private upstashToken: string;

  constructor(filePath = VAULT_FILE, upstashUrl = "", upstashToken = "") {
    this.filePath = filePath;
    this.upstashUrl = upstashUrl.replace(/\/+$/, "");
    this.upstashToken = upstashToken;
  }

  get isUpstash() {
    return Boolean(this.upstashUrl && this.upstashToken);
  }

  async ensureLoaded() {
    if (this.loaded && !this.isUpstash) return;
    try {
      let raw: string | null = null;
      if (this.isUpstash) {
        const res = await fetch(`${this.upstashUrl}/get/jarvis_vault_v1`, {
          headers: { authorization: `Bearer ${this.upstashToken}` },
          cache: "no-store",
        });
        if (res.ok) {
          const json = (await res.json()) as { result?: string | null };
          raw = json.result ?? null;
        }
      } else {
        raw = await fs.readFile(this.filePath, "utf8");
      }
      this.data = raw ? ((reviveDates(JSON.parse(raw)) as VaultData) ?? {}) : {};
    } catch {
      this.data = {};
    }
    if (Array.isArray(this.data.sessions)) {
      const now = Date.now();
      this.data.sessions = this.data.sessions.filter((s) => {
        const exp = s.expires instanceof Date ? s.expires.getTime() : new Date(String(s.expires)).getTime();
        return exp > now;
      });
    }
    this.loaded = true;
  }

  private persist() {
    const snapshot = JSON.stringify(this.data);
    this.writeQueue = this.writeQueue.then(async () => {
      if (this.isUpstash) {
        await fetch(`${this.upstashUrl}/set/jarvis_vault_v1`, {
          method: "POST",
          headers: {
            authorization: `Bearer ${this.upstashToken}`,
            "content-type": "application/json",
          },
          body: JSON.stringify(snapshot),
        });
        return;
      }
      const pretty = JSON.stringify(this.data, null, 2);
      await fs.mkdir(path.dirname(this.filePath), { recursive: true });
      const tmp = `${this.filePath}.tmp`;
      await fs.writeFile(tmp, pretty, "utf8");
      try {
        await fs.rename(tmp, this.filePath);
      } catch {
        await fs.writeFile(this.filePath, pretty, "utf8");
        await fs.unlink(tmp).catch(() => {});
      }
    });
    return this.writeQueue;
  }

  private rows(name: string) {
    return (this.data[name] ??= []);
  }

  collection<T extends Record<string, unknown>>(name: string): JarvisCollection<T> {
    const store = this;
    return {
      async findOne(filter, options) {
        await store.ensureLoaded();
        const found = store.rows(name).find((d) => matchesFilter(d, filter));
        return found ? applyProjection(found as T, options?.projection) : null;
      },
      find(filter, options) {
        let sortSpec: Record<string, 1 | -1> | null = null;
        let limitNum = Infinity;
        const api: CollectionCursor<T> = {
          sort(spec) {
            sortSpec = spec;
            return api;
          },
          limit(n) {
            limitNum = n;
            return api;
          },
          async toArray() {
            await store.ensureLoaded();
            let list = store.rows(name).filter((d) => matchesFilter(d, filter));
            if (sortSpec) {
              const entries = Object.entries(sortSpec);
              list = [...list].sort((a, b) => {
                for (const [field, dir] of entries) {
                  const av = a[field] instanceof Date ? (a[field] as Date).getTime() : (a[field] as string | number | boolean);
                  const bv = b[field] instanceof Date ? (b[field] as Date).getTime() : (b[field] as string | number | boolean);
                  if (av === bv) continue;
                  if (av === undefined) return dir;
                  if (bv === undefined) return -dir;
                  return av < bv ? -dir : dir;
                }
                return 0;
              });
            }
            if (Number.isFinite(limitNum)) list = list.slice(0, limitNum);
            return list.map((d) => applyProjection(d as T, options?.projection));
          },
        };
        return api;
      },
      async insertOne(doc) {
        await store.ensureLoaded();
        const list = store.rows(name);
        if (name === "users" && doc.email && list.some((u) => u.email === doc.email)) {
          const err = new Error("Duplicate email") as Error & { code: number };
          err.code = 11000;
          throw err;
        }
        const copy = structuredClone(doc) as Record<string, unknown>;
        if (!copy._id) copy._id = makeId();
        list.push(copy);
        await store.persist();
        return { insertedId: String(copy._id) };
      },
      async updateOne(filter, update, options) {
        await store.ensureLoaded();
        const list = store.rows(name);
        const idx = list.findIndex((d) => matchesFilter(d, filter));
        if (idx >= 0) {
          applyUpdate(list[idx], update, false);
          await store.persist();
          return { matchedCount: 1, modifiedCount: 1 };
        }
        if (options?.upsert) {
          const doc: Record<string, unknown> = {};
          for (const [k, v] of Object.entries(filter)) {
            if (!k.startsWith("$") && (typeof v !== "object" || v instanceof Date)) {
              doc[k] = v;
            }
          }
          if (!doc._id) doc._id = makeId();
          applyUpdate(doc, update, true);
          list.push(doc);
          await store.persist();
          return { matchedCount: 0, modifiedCount: 0, upsertedId: String(doc._id) };
        }
        return { matchedCount: 0, modifiedCount: 0 };
      },
      async findOneAndUpdate(filter, update, options) {
        await store.ensureLoaded();
        const list = store.rows(name);
        const idx = list.findIndex((d) => matchesFilter(d, filter));
        if (idx >= 0) {
          const before = structuredClone(list[idx]) as T;
          applyUpdate(list[idx], update, false);
          await store.persist();
          return options?.returnDocument === "before" ? before : (structuredClone(list[idx]) as T);
        }
        if (options?.upsert) {
          const doc: Record<string, unknown> = {};
          for (const [k, v] of Object.entries(filter)) {
            if (!k.startsWith("$")) doc[k] = v;
          }
          if (!doc._id) doc._id = makeId();
          applyUpdate(doc, update, true);
          list.push(doc);
          await store.persist();
          return structuredClone(doc) as T;
        }
        return null;
      },
      async deleteOne(filter) {
        await store.ensureLoaded();
        const list = store.rows(name);
        const idx = list.findIndex((d) => matchesFilter(d, filter));
        if (idx < 0) return { deletedCount: 0 };
        list.splice(idx, 1);
        await store.persist();
        return { deletedCount: 1 };
      },
      async deleteMany(filter) {
        await store.ensureLoaded();
        const list = store.rows(name);
        const kept = list.filter((d) => !matchesFilter(d, filter));
        const deletedCount = list.length - kept.length;
        if (deletedCount > 0) {
          store.data[name] = kept;
          await store.persist();
        }
        return { deletedCount };
      },
      async countDocuments(filter = {}) {
        await store.ensureLoaded();
        return store.rows(name).filter((d) => matchesFilter(d, filter)).length;
      },
    };
  }
}

export function createVaultDbForTest(filePath: string): JarvisDb {
  const vault = new LocalVaultStore(filePath);
  return {
    engine: "local-vault",
    detail: `Test Vault (${filePath})`,
    collection: <T extends Record<string, unknown>>(name: string) => vault.collection<T>(name),
  };
}

const g = globalThis as {
  jarvisDbPromise?: Promise<JarvisDb>;
  jarvisDbInfo?: { engine: DbEngine; detail: string };
  jarvisVault?: LocalVaultStore;
};

async function connectMongo(uri: string): Promise<Db> {
  const client = new MongoClient(uri, {
    serverSelectionTimeoutMS: 1800,
    connectTimeoutMS: 1800,
  });
  await client.connect();
  const d = client.db();
  await Promise.all([
    d.collection("users").createIndex({ email: 1 }, { unique: true }),
    d.collection("sessions").createIndex({ expires: 1 }, { expireAfterSeconds: 0 }),
    d.collection("conversations").createIndex({ userId: 1, updatedAt: -1 }),
    d.collection("notes").createIndex({ userId: 1, updatedAt: -1 }),
    d.collection("tasks").createIndex({ userId: 1, updatedAt: -1 }),
    d.collection("memories").createIndex({ userId: 1, createdAt: -1 }),
    d.collection("settings").createIndex({ userId: 1 }, { unique: true }),
  ]);
  return d;
}

export function db(): Promise<JarvisDb> {
  return (g.jarvisDbPromise ??= (async (): Promise<JarvisDb> => {
    const uri = process.env.MONGODB_URI?.trim();
    if (uri) {
      try {
        const mongo = await connectMongo(uri);
        const info = { engine: "mongodb" as const, detail: "Connected to MongoDB" };
        g.jarvisDbInfo = info;
        return {
          ...info,
          collection: <T extends Record<string, unknown>>(name: string) =>
            wrapMongoCollection<T>(mongo.collection(name)),
        };
      } catch (e) {
        const msg = e instanceof Error ? e.message : "MongoDB unreachable";
        const upUrl = process.env.UPSTASH_REDIS_REST_URL || process.env.KV_REST_API_URL || "";
        const upToken = process.env.UPSTASH_REDIS_REST_TOKEN || process.env.KV_REST_API_TOKEN || "";
        const vault = (g.jarvisVault ??= new LocalVaultStore(VAULT_FILE, upUrl, upToken));
        await vault.ensureLoaded();
        const info = vault.isUpstash
          ? { engine: "upstash-redis" as const, detail: "Upstash Redis Serverless Store" }
          : {
              engine: "local-vault" as const,
              detail: `Vault active (MongoDB fallback: ${msg.slice(0, 70)})`,
            };
        g.jarvisDbInfo = info;
        return {
          ...info,
          collection: <T extends Record<string, unknown>>(name: string) =>
            vault.collection<T>(name),
        };
      }
    }
    const upUrl = process.env.UPSTASH_REDIS_REST_URL || process.env.KV_REST_API_URL || "";
    const upToken = process.env.UPSTASH_REDIS_REST_TOKEN || process.env.KV_REST_API_TOKEN || "";
    const vault = (g.jarvisVault ??= new LocalVaultStore(VAULT_FILE, upUrl, upToken));
    await vault.ensureLoaded();
    const info = vault.isUpstash
      ? { engine: "upstash-redis" as const, detail: "Upstash Redis Serverless Store" }
      : {
          engine: "local-vault" as const,
          detail: process.env.VERCEL
            ? "Ephemeral /tmp Vault (add MONGODB_URI or Upstash in Vercel for permanent storage)"
            : "Local JSON Vault (.jarvis-data/vault.json)",
        };
    g.jarvisDbInfo = info;
    return {
      ...info,
      collection: <T extends Record<string, unknown>>(name: string) => vault.collection<T>(name),
    };
  })().catch((e) => {
    g.jarvisDbPromise = undefined;
    throw e;
  }));
}

export async function dbStatus() {
  const instance = await db();
  return { engine: instance.engine, detail: instance.detail };
}
