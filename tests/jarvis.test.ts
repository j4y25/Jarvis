import test from "node:test";
import assert from "node:assert/strict";
import { promises as fs } from "node:fs";
import path from "node:path";
import os from "node:os";

import { stripWakeWord, matchVoiceCommand } from "../lib/commands";
import { evaluateMath, parseTimerDuration, safeCalculate } from "../lib/tools";
import { extractTopicAndSentenceLimit } from "../lib/ai";
import { createVaultDbForTest } from "../lib/db";
import {
  decryptSecret,
  encryptSecret,
  hash,
  maskSecret,
  sameOrigin,
  signSessionToken,
  verify,
  verifySessionToken,
} from "../lib/auth";

test("stripWakeWord detects wake phrases and isolates bare wake", () => {
  assert.deepEqual(stripWakeWord("Hey Jarvis set a timer for 5 minutes"), {
    woken: true,
    bareWakeOnly: false,
    command: "set a timer for 5 minutes",
  });
  assert.deepEqual(stripWakeWord("Jarvis"), {
    woken: true,
    bareWakeOnly: true,
    command: "",
  });
  assert.deepEqual(stripWakeWord("jervis, open youtube"), {
    woken: true,
    bareWakeOnly: false,
    command: "open youtube",
  });
  assert.deepEqual(stripWakeWord("Hey, Jarvis"), {
    woken: true,
    bareWakeOnly: true,
    command: "",
  });
  assert.deepEqual(stripWakeWord("what is the weather"), {
    woken: false,
    bareWakeOnly: false,
    command: "what is the weather",
  });
});

test("matchVoiceCommand routes voice commands accurately", () => {
  assert.deepEqual(matchVoiceCommand("Set a timer for 5 minutes for tea"), {
    kind: "set_timer",
    rawDuration: "5 minutes for tea",
  });
  assert.deepEqual(matchVoiceCommand("What's the weather in Tokyo?"), {
    kind: "weather",
    location: "Tokyo",
  });
  assert.deepEqual(matchVoiceCommand("Add task deploy jarvis live"), {
    kind: "add_task",
    title: "deploy jarvis live",
  });
  assert.deepEqual(matchVoiceCommand("Take a note: buy coffee beans"), {
    kind: "add_note",
    content: "buy coffee beans",
  });
  assert.deepEqual(matchVoiceCommand("Remember that I prefer TypeScript"), {
    kind: "remember",
    fact: "I prefer TypeScript",
  });
  assert.deepEqual(matchVoiceCommand("Open YouTube"), {
    kind: "open_site",
    url: "https://www.youtube.com",
    label: "YouTube",
  });
  assert.deepEqual(matchVoiceCommand("Search Google for Next.js 15"), {
    kind: "search_web",
    engine: "google",
    query: "Next.js 15",
  });
  assert.deepEqual(matchVoiceCommand("Switch to 3D mode"), {
    kind: "toggle_hud",
  });
  assert.deepEqual(matchVoiceCommand("Immersive mode"), {
    kind: "toggle_hud",
    mode: "immersive",
  });
  assert.deepEqual(matchVoiceCommand("Go to sleep"), { kind: "sleep" });
  assert.deepEqual(matchVoiceCommand("Calculate 18% of 4250"), {
    kind: "calculate",
    expression: "18% of 4250",
  });
  assert.equal(matchVoiceCommand("Explain how React fiber reconciliation works"), null);
});

test("safe math parser & unit conversions", async () => {
  assert.equal(evaluateMath("2 + 3 * 4"), 14);
  assert.equal(evaluateMath("18% of 4250"), 765);
  assert.equal(evaluateMath("sqrt(144) + 2^3"), 20);
  assert.throws(() => evaluateMath("10 / 0"));

  const dist = await safeCalculate("10 km to miles");
  assert.equal(dist.ok, true);
  assert.match(dist.result, /6\.21/);

  const temp = await safeCalculate("100 C to F");
  assert.equal(temp.ok, true);
  assert.equal(temp.result, "212°F");
});

test("extractTopicAndSentenceLimit cleans conversational prompts", () => {
  assert.deepEqual(
    extractTopicAndSentenceLimit("Explain what quantum entanglement is in 2 crisp sentences"),
    { topic: "quantum entanglement", maxSentences: 2 }
  );
  assert.deepEqual(extractTopicAndSentenceLimit("Who was Alan Turing?"), {
    topic: "Alan Turing",
    maxSentences: undefined,
  });
});

test("parseTimerDuration extracts compound durations and labels", () => {
  assert.deepEqual(parseTimerDuration("5 minutes for coffee"), {
    seconds: 300,
    label: "coffee",
  });
  assert.deepEqual(parseTimerDuration("1 hour 30 min"), {
    seconds: 5400,
    label: "JARVIS Timer",
  });
  assert.equal(parseTimerDuration("no numbers here"), null);
});

test("LocalVault persistence handles CRUD, sorting, upsert, and duplicate detection", async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "jarvis-vault-"));
  const file = path.join(dir, "vault.json");
  try {
    const db1 = createVaultDbForTest(file);
    const users = db1.collection("users");
    const inserted = await users.insertOne({ email: "jay@example.com", name: "Jay" });
    assert.ok(inserted.insertedId);

    await assert.rejects(() => users.insertOne({ email: "jay@example.com" }), /Duplicate/);

    const usage = db1.collection("usage");
    const u1 = await usage.findOneAndUpdate(
      { _id: `${inserted.insertedId}:2026-12-17` },
      { $inc: { n: 1 } },
      { upsert: true, returnDocument: "after" }
    );
    assert.equal(u1?.n, 1);

    const convos = db1.collection("conversations");
    await convos.insertOne({ userId: inserted.insertedId, title: "Alpha", updatedAt: new Date(1000) });
    await convos.insertOne({ userId: inserted.insertedId, title: "Beta", updatedAt: new Date(2000) });

    // Re-instantiate from disk to confirm atomic persistence
    const db2 = createVaultDbForTest(file);
    const list = await db2.collection("conversations").find({ userId: inserted.insertedId }).sort({ updatedAt: -1 }).toArray();
    assert.equal(list.length, 2);
    assert.equal(list[0].title, "Beta");
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
});

test("Auth password hashing, secret encryption, and sameOrigin", () => {
  const stored = hash("super-secret-pass");
  assert.equal(verify("super-secret-pass", stored), true);
  assert.equal(verify("wrong-pass", stored), false);
  assert.equal(verify("any", "malformed"), false);

  const cipher = encryptSecret("AIzaSyTestKey123456");
  assert.ok(cipher.startsWith("v1:"));
  assert.equal(decryptSecret(cipher), "AIzaSyTestKey123456");
  assert.equal(maskSecret("AIzaSyTestKey123456"), "AIza••••3456");

  const localReq = new Request("http://127.0.0.1:3000/api/chat", {
    method: "POST",
    headers: { origin: "http://localhost:3000", host: "127.0.0.1:3000" },
  });
  assert.equal(sameOrigin(localReq), true);

  const evilReq = new Request("http://localhost:3000/api/chat", {
    method: "POST",
    headers: { origin: "https://evil.example", host: "localhost:3000" },
  });
  assert.equal(sameOrigin(evilReq), false);

  const sessionToken = signSessionToken({
    _id: "000000000000000000000001",
    email: "operator@jarvis.local",
    name: "Local Commander",
    isLocalGuest: true,
  });
  const verified = verifySessionToken(sessionToken);
  assert.equal(verified?._id, "000000000000000000000001");
  assert.equal(verified?.name, "Local Commander");
  assert.equal(verifySessionToken(`${sessionToken}tampered`), null);
});
