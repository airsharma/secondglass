// Second Glass backend: one Netlify Function that serves everything under /api/.
// Storage is Netlify Blobs (no setup needed). Settings come from environment variables:
// The first person to open the app becomes its owner. The owner invites people with one-time links
// and can remove them. Nothing has to be set for sign-in to work.
//   ANTHROPIC_API_KEY  optional. Turns on label reading, suggestions and price lookup.
//   CLAUDE_MODEL       optional. Defaults to claude-sonnet-5-6.
//   AI_DAILY_LIMIT     optional. Claude requests allowed per person per day. Defaults to 60.
import { getStore } from "@netlify/blobs";
import { createHash, createHmac, randomBytes, randomUUID, timingSafeEqual } from "node:crypto";

export const config = { path: "/api/*" };

const env = (k) => String(globalThis.Netlify?.env?.get(k) ?? process.env[k] ?? "").trim();
const db = () => getStore({ name: "second-glass", consistency: "strong" });
const json = (data, status = 200) =>
  new Response(JSON.stringify(data), { status, headers: { "content-type": "application/json", "cache-control": "no-store" } });
class Fail extends Error {
  constructor(status, message) { super(message); this.status = status; }
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const sha = (s) => createHash("sha256").update(s).digest();

/* ---------- who is asking ---------- */
const cleanName = (n) => String(n ?? "").normalize("NFKC").replace(/[\u0000-\u001f\u007f]/g, "").replace(/\s+/g, " ").trim().slice(0, 40);
const same = (a, b) => timingSafeEqual(sha(String(a)), sha(String(b)));
const DAY = 864e5;

// Each sign-in gets its own random key. Only a hash of it is kept, on that person's record, so there is no
// shared secret to lose or to fall out of step: a token is "<person id>.<key>" and is good while its hash is listed.
const keyHash = (key) => sha("key:" + key).toString("hex");
async function session(store, id, name) {
  const key = randomBytes(24).toString("hex");
  for (let i = 0; i < 5; i++) {
    const cur = await store.getWithMetadata("user/" + id, { type: "json" });
    if (!cur?.data) throw new Fail(401, "Sign in again.");
    const keys = [...(Array.isArray(cur.data.keys) ? cur.data.keys : []), keyHash(key)].slice(-20); // 20 most recent devices
    const res = await store.setJSON("user/" + id, { ...cur.data, keys }, { onlyIfMatch: cur.etag });
    if (res?.modified !== false) return { id, name: name ?? cur.data.name, token: id + "." + key };
  }
  throw new Fail(409, "Couldn't sign in just now. Try again.");
}
const ownerId = async (store) => (await store.get("owner", { type: "json" }))?.id || "";

// Before invite links, people signed in with a shared INVITE_CODE. While that setting is still present,
// tokens from that time keep working and are swapped for new ones; the first such person becomes the owner.
const legacyId = (name) => sha("name:" + name.toLowerCase()).toString("hex").slice(0, 24);
const legacySign = (id) => createHmac("sha256", "second-glass:" + env("INVITE_CODE")).update(id).digest("hex");

// A 401 says why, so a surprise sign-out can be diagnosed from the sign-in screen and the function log.
function signedOut(why, id) {
  console.warn("signed out:", why, id || "");
  const e = new Fail(401, "Sign in again.");
  e.why = why;
  return e;
}

async function whoIs(req, store) {
  const [id, key] = (req.headers.get("authorization") || "").replace(/^Bearer\s+/i, "").split(".");
  if (!id || !key) throw signedOut("no-token");
  if (!/^[a-f0-9]{24}$/.test(id)) throw signedOut("bad-token");
  const user = await store.get("user/" + id, { type: "json" });
  if (!user) throw signedOut("no-such-person", id);
  let old = false;
  if (!(Array.isArray(user.keys) && user.keys.includes(keyHash(key)))) {
    if (!env("INVITE_CODE") || !same(key, legacySign(id))) throw signedOut("unknown-key", id);
    old = true;
  }
  let owner = await ownerId(store);
  if (old && !owner) {
    await store.setJSON("owner", { id }, { onlyIfNew: true });
    owner = await ownerId(store);
  }
  return { id, name: user.name, owner: owner === id, private: !!user.private && owner !== id, fresh: old ? (await session(store, id)).token : "" };
}

// Slows down guessing: 10 wrong tries per address per 15 minutes.
async function guard(ctx, store) {
  const key = "tries/" + sha("ip:" + (ctx?.ip || "unknown")).toString("hex").slice(0, 24);
  const tries = (await store.get(key, { type: "json" })) || { n: 0, at: 0 };
  const fresh = Date.now() - tries.at > 15 * 60e3;
  if (!fresh && tries.n >= 10) throw new Fail(429, "Too many wrong tries. Wait 15 minutes and try again.");
  return async () => {
    await store.setJSON(key, { n: fresh ? 1 : tries.n + 1, at: fresh ? Date.now() : tries.at });
    await sleep(500);
  };
}

// What the sign-in screen should show.
async function hello(store) {
  if (await ownerId(store)) return json({ mode: "code" });
  return json({ mode: env("INVITE_CODE") ? "legacy" : "setup" });
}

// The very first visitor names themselves and becomes the owner.
async function claim(req, store) {
  if ((await ownerId(store)) || env("INVITE_CODE")) throw new Fail(403, "This app already has an owner. Ask them for an invite link.");
  const name = cleanName((await req.json().catch(() => ({}))).name);
  if (!name) throw new Fail(400, "Type your name.");
  const id = randomBytes(12).toString("hex");
  const won = await store.setJSON("owner", { id }, { onlyIfNew: true });
  if (won?.modified === false) throw new Fail(403, "This app already has an owner. Ask them for an invite link.");
  await store.setJSON("user/" + id, { name, joined: Date.now() });
  return json(await session(store, id, name));
}

// Name plus the old shared code: only until the app has an owner.
async function legacyJoin(req, ctx, store) {
  if ((await ownerId(store)) || !env("INVITE_CODE")) throw new Fail(403, "Invite codes are retired. Ask the owner for an invite link.");
  const body = await req.json().catch(() => ({}));
  const name = cleanName(body.name);
  if (!name) throw new Fail(400, "Type your name.");
  const wrong = await guard(ctx, store);
  if (!same(String(body.code ?? "").trim(), env("INVITE_CODE"))) {
    await wrong();
    throw new Fail(403, "That invite code isn't right.");
  }
  const id = legacyId(name);
  const user = await store.get("user/" + id, { type: "json" });
  if (user && !body.confirm) return json({ exists: true, name: user.name });
  if (!user) await store.setJSON("user/" + id, { name, joined: Date.now() });
  await store.setJSON("owner", { id }, { onlyIfNew: true });
  return json(await session(store, id, user?.name || name));
}

/* ---------- invites ---------- */
// Three kinds, all single-use and stored only as a hash:
//   a link for a new friend (owner only, 14 days), a link that signs an existing person back in (owner only, 7 days),
//   and a short code to sign yourself in on another device (anyone, 15 minutes).
const ALPHABET = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";
const inviteKey = (code) => "invite/" + sha("invite:" + code).toString("hex").slice(0, 40);

// Invite links always point at the site's main address, even when the owner is looking at a deploy preview,
// because preview addresses can sit behind a Netlify login that friends don't have.
const siteUrl = () => (/^https:\/\/[^/]+$/.test(env("URL")) ? env("URL") : "");
async function makeInvite(req, me, store) {
  const target = text((await req.clone().json().catch(() => ({}))).for, 24);
  if (target === me.id) {
    const code = Array.from(randomBytes(8), (b) => ALPHABET[b % ALPHABET.length]).join("");
    await store.setJSON(inviteKey(code), { for: me.id, exp: Date.now() + 15 * 60e3 });
    return json({ code, minutes: 15 });
  }
  if (!me.owner) throw new Fail(403, "Only the owner can invite people.");
  const link = randomBytes(24).toString("hex");
  if (!target) {
    const body = await req.json().catch(() => ({}));
    await store.setJSON(inviteKey(link), { by: me.id, exp: Date.now() + 14 * DAY, private: !!body.private });
    return json({ link, days: 14, base: siteUrl(), private: !!body.private });
  }
  const user = /^[a-f0-9]{24}$/.test(target) ? await store.get("user/" + target, { type: "json" }) : null;
  if (!user) throw new Fail(404, "That person isn't here any more.");
  await store.setJSON(inviteKey(link), { for: target, exp: Date.now() + 7 * DAY });
  return json({ link, days: 7, name: user.name, base: siteUrl() });
}

async function accept(req, ctx, store) {
  const body = await req.json().catch(() => ({}));
  const raw = String(body.code ?? "").trim();
  const long = raw.match(/[a-f0-9]{48}/i);
  const code = long ? long[0].toLowerCase() : raw.toUpperCase().replace(/[^A-Z0-9]/g, "");
  if (!code) throw new Fail(400, "Type your sign-in code or paste your invite link.");
  const wrong = await guard(ctx, store);
  // Way back in for an owner who has lost every signed-in device: set OWNER_CODE in Netlify, redeploy, type it here.
  const loose = (v) => v.normalize("NFKC").replace(/[\u2018\u2019]/g, "'").replace(/\s+/g, " ").trim().toLowerCase(); // forgiving of capitals and spacing
  const rescue = loose(env("OWNER_CODE"));
  if (rescue.length >= 8 && same(loose(raw), rescue)) {
    const id = await ownerId(store);
    const user = id && (await store.get("user/" + id, { type: "json" }));
    if (user) return json(await session(store, id, user.name));
  }
  const key = inviteKey(code);
  const invite = await store.get(key, { type: "json" });
  if (!invite || !(invite.exp > Date.now())) {
    await wrong();
    throw new Fail(403, "That link or code has expired or was already used. Ask for a new one.");
  }
  if (invite.for) {
    const user = await store.get("user/" + invite.for, { type: "json" });
    await store.delete(key);
    if (!user) throw new Fail(403, "That link or code has expired or was already used. Ask for a new one.");
    return json(await session(store, invite.for, user.name));
  }
  const name = cleanName(body.name);
  if (!name) return json({ needName: true });
  // A name must be unique among the people this person will see. (Checking against people hidden from them
  // would reveal that a private person of that name exists.)
  const { blobs } = await store.list({ prefix: "user/" });
  const owner = await ownerId(store);
  const others = await Promise.all(blobs.slice(0, 200).map(async ({ key: k }) => ({ id: k.slice(5), user: await store.get(k, { type: "json" }) })));
  const clash = others.some(({ id: other, user }) => user?.name?.toLowerCase() === name.toLowerCase() && (invite.private ? other === owner : !user.private || other === owner));
  if (clash) throw new Fail(409, "Someone here already uses that name. Add a last initial.");
  const id = randomBytes(12).toString("hex");
  await store.delete(key);
  await store.setJSON("user/" + id, { name, joined: Date.now(), by: invite.by, ...(invite.private ? { private: true } : {}) });
  return json(await session(store, id, name));
}

// The owner can keep a person private: they see only the owner, and only the owner sees them.
async function setPrivate(id, req, me, store) {
  if (!me.owner) throw new Fail(403, "Only the owner can change this.");
  if (!/^[a-f0-9]{24}$/.test(id) || id === me.id) throw new Fail(400, "You can't change that person.");
  const on = !!(await req.json().catch(() => ({}))).private;
  for (let i = 0; i < 5; i++) {
    const cur = await store.getWithMetadata("user/" + id, { type: "json" });
    if (!cur?.data) throw new Fail(404, "That person isn't here any more.");
    const res = await store.setJSON("user/" + id, { ...cur.data, private: on }, { onlyIfMatch: cur.etag });
    if (res?.modified !== false) return json({ private: on });
  }
  throw new Fail(409, "Couldn't save just now. Try again.");
}

async function removePerson(id, me, store) {
  if (!me.owner) throw new Fail(403, "Only the owner can remove people.");
  if (!/^[a-f0-9]{24}$/.test(id) || id === me.id) throw new Fail(400, "You can't remove that person.");
  await store.delete("user/" + id);
  await store.delete("list/" + id);
  await store.delete("prefs/" + id);
  return json({ ok: true });
}

/* ---------- wines ---------- */
const STYLES = ["red", "white", "rose", "sparkling", "orange", "sweet"];
const text = (v, max) => (typeof v === "string" || typeof v === "number" ? String(v).slice(0, max) : "");
const number = (v, max) => { const n = Number(v); return Number.isFinite(n) && n > 0 && n <= max ? n : ""; };
const outOfTen = (v) => (v === "" || v == null || !Number.isFinite(+v) || +v < 0 || +v > 10 ? "" : Math.round(+v));
const pick = (v, allowed) => (allowed.includes(v) ? v : "");
const VIVINO_LABEL = /^https:\/\/images\.vivino\.com\/labels\/[\w-]{6,80}\.jpg$/;
function cleanWine(w, id) {
  const out = {
    id,
    name: text(w.name, 140).trim(),
    producer: text(w.producer, 140),
    vintage: text(w.vintage, 4).replace(/\D/g, ""),
    style: STYLES.includes(w.style) ? w.style : "red",
    grape: text(w.grape, 140),
    region: text(w.region, 140),
    price: number(w.price, 1e6),
    market: number(w.market, 1e6),
    marketBy: text(w.marketBy, 140),
    marketUrl: /^https:\/\//.test(w.marketUrl || "") ? text(w.marketUrl, 500) : "",
    crowd: number(w.crowd, 5),
    crowdBy: text(w.crowdBy, 140),
    note: text(w.note, 2000),
    tags: Array.isArray(w.tags) ? w.tags.slice(0, 20).map((t) => text(t, 30)).filter(Boolean) : [],
    date: /^\d{4}-\d{2}-\d{2}$/.test(w.date || "") ? w.date : "",
    at: Number.isFinite(+w.at) ? +w.at : Date.now(),
    photo: /^[a-f0-9-]{36}$/.test(w.photo || "") ? w.photo : "",
    // your take (sliders, 0 to 10) and the wine's typical style
    look: outOfTen(w.look),
    nose: outOfTen(w.nose),
    taste: outOfTen(w.taste),
    deal: outOfTen(w.deal), // worth the price
    guess: w.guess === "" || w.guess == null || !Number.isFinite(+w.guess) || +w.guess < 0 || +w.guess > 10 ? "" : Math.round(+w.guess * 10) / 10, // predicted score, for wines not yet tried
    times: Number.isInteger(+w.times) && +w.times > 1 && +w.times < 10000 ? +w.times : "", // bottles had, when more than one
    body: pick(w.body, ["light", "medium", "bold"]),
    fruit: pick(w.fruit, ["fruity", "earthy"]),
    feel: pick(w.feel, ["crisp", "smooth"]),
    worth: pick(w.worth, ["steal", "fair", "over"]),
    vibes: Array.isArray(w.vibes) ? w.vibes.slice(0, 10).map((t) => text(t, 30)).filter(Boolean) : [],
  };
  if (["yes", "maybe", "no"].includes(w.tier) && Number.isFinite(+w.rank)) { out.tier = w.tier; out.rank = +w.rank; }
  else if (w.queue === true) out.queue = true; // imported, had before, waiting to be ranked
  // An imported wine can point at the person's own label scan on Vivino until the photo has been copied over.
  if (!out.photo && VIVINO_LABEL.test(w.photoUrl || "")) out.photoUrl = w.photoUrl;
  if (!out.name) throw new Fail(400, "A wine needs a name.");
  return out;
}

// Each person's wines live in one blob. Read, change, write back; retry if another device wrote in between.
async function changeList(store, id, change) {
  const key = "list/" + id;
  for (let i = 0; i < 5; i++) {
    const cur = await store.getWithMetadata(key, { type: "json" });
    const wines = change(Array.isArray(cur?.data?.wines) ? cur.data.wines : []);
    const res = await store.setJSON(key, { wines }, cur?.etag ? { onlyIfMatch: cur.etag } : { onlyIfNew: true });
    if (res?.modified !== false) return wines;
  }
  throw new Fail(409, "Couldn't save just now. Try again.");
}

/* ---------- import ---------- */
// Add many wines at once (from a Vivino export, read in the browser). Wines whose id is already on the list are skipped.
async function importWines(req, me, store) {
  const body = await req.json().catch(() => ({}));
  const incoming = (Array.isArray(body.wines) ? body.wines : []).slice(0, 300);
  let added = 0;
  await changeList(store, me.id, (all) => {
    const ids = new Set(all.map((w) => w.id));
    const fresh = [];
    for (const w of incoming) {
      const id = text(w?.id, 64);
      if (!/^[\w-]{1,64}$/.test(id) || ids.has(id) || all.length + fresh.length >= 3000) continue;
      try { fresh.push(cleanWine({ ...w, tier: undefined, rank: undefined, photo: "" }, id)); ids.add(id); } catch {} // a wine without a name is dropped
    }
    added = fresh.length;
    return [...all, ...fresh];
  });
  return json({ added });
}

// Remove every imported wine that is still waiting to be ranked.
async function importClear(me, store) {
  let removed = 0;
  await changeList(store, me.id, (all) => { const keep = all.filter((w) => !(w.queue && !w.tier)); removed = all.length - keep.length; return keep; });
  return json({ removed });
}

// Copy a few imported label photos from Vivino into this app's own storage, so they don't depend on Vivino later.
async function importPhotos(req, me, store) {
  const body = await req.json().catch(() => ({}));
  const want = new Set((Array.isArray(body.ids) ? body.ids : []).slice(0, 4).map((v) => text(v, 64)));
  const list = (await store.get("list/" + me.id, { type: "json" }))?.wines || [];
  const todo = list.filter((w) => want.has(w.id) && !w.photo && VIVINO_LABEL.test(w.photoUrl || ""));
  const done = {}, gone = [], failed = [];
  await Promise.all(
    todo.map(async (w) => {
      try {
        const res = await fetch(w.photoUrl, { signal: AbortSignal.timeout(8000) });
        if (res.status === 403 || res.status === 404 || res.status === 410) return gone.push(w.id);
        if (!res.ok) return failed.push(w.id);
        const data = await res.arrayBuffer();
        const head = new Uint8Array(data.slice(0, 2));
        if (data.byteLength < 4 || data.byteLength > 3e6 || head[0] !== 0xff || head[1] !== 0xd8) return gone.push(w.id);
        const id = randomUUID();
        await store.set("photo/" + id, data, { metadata: { by: me.id } });
        done[w.id] = id;
      } catch { failed.push(w.id); }
    })
  );
  if (Object.keys(done).length || gone.length) {
    await changeList(store, me.id, (all) =>
      all.map((w) => {
        if (done[w.id] && !w.photo) { const { photoUrl, ...rest } = w; return { ...rest, photo: done[w.id] }; }
        if (gone.includes(w.id)) { const { photoUrl, ...rest } = w; return rest; }
        return w;
      })
    );
  }
  return json({ done, gone, failed });
}

// Wines a person has dismissed from "Favorites you haven't tried".
async function hide(req, me, store) {
  const body = await req.json().catch(() => ({}));
  const k = text(body.key, 200).trim();
  if (!k) throw new Fail(400, "Nothing to hide.");
  const cur = (await store.get("prefs/" + me.id, { type: "json" })) || {};
  const hidden = (Array.isArray(cur.hidden) ? cur.hidden : []).filter((x) => x !== k);
  if (!body.undo) hidden.push(k);
  await store.setJSON("prefs/" + me.id, { ...cur, hidden: hidden.slice(-500) });
  return json({ ok: true });
}

// Notes from testers. Anyone signed in can send one; only the owner can read or delete them.
async function sendFeedback(req, me, store) {
  const note = text((await req.json().catch(() => ({}))).text, 2000).trim();
  if (!note) throw new Fail(400, "Write a note first.");
  const meter = `fb/${me.id}/${new Date().toISOString().slice(0, 10)}`;
  const sent = (await store.get(meter, { type: "json" }))?.n || 0;
  if (sent >= 20) throw new Fail(429, "That's a lot of notes for one day. Try again tomorrow.");
  await store.setJSON(meter, { n: sent + 1 });
  await store.setJSON(`feedback/${String(Date.now()).padStart(14, "0")}-${randomBytes(4).toString("hex")}`, { by: me.id, name: me.name, text: note, at: Date.now() });
  return json({ ok: true });
}
// Each note's key starts with the time it was sent, so unread ones can be counted without opening them.
async function feedbackCount(prefs, store) {
  const { blobs } = await store.list({ prefix: "feedback/" });
  const seen = +prefs?.fbSeen || 0;
  return { total: blobs.length, unread: blobs.filter(({ key }) => +key.slice(9, 23) > seen).length };
}
async function readFeedback(me, store) {
  if (!me.owner) throw new Fail(403, "Only the owner can read feedback.");
  const { blobs } = await store.list({ prefix: "feedback/" });
  const items = await Promise.all(blobs.slice(-200).map(async ({ key }) => ({ id: key.slice(9), ...((await store.get(key, { type: "json" })) || {}) })));
  // Opening the inbox marks everything as read; notes that arrived since the last visit come back flagged as new.
  const prefs = (await store.get("prefs/" + me.id, { type: "json" })) || {};
  const seen = +prefs.fbSeen || 0;
  await store.setJSON("prefs/" + me.id, { ...prefs, fbSeen: Date.now() });
  return json({ items: items.filter((f) => f.text).reverse().map(({ id, name, text: t, at }) => ({ id, name, text: t, at, fresh: at > seen })) });
}
async function deleteFeedback(id, me, store) {
  if (!me.owner) throw new Fail(403, "Only the owner can delete feedback.");
  if (!/^\d{14}-[a-f0-9]{8}$/.test(id)) throw new Fail(404, "Not found.");
  await store.delete("feedback/" + id);
  return json({ ok: true });
}
async function welcomed(me, store) {
  const cur = (await store.get("prefs/" + me.id, { type: "json" })) || {};
  await store.setJSON("prefs/" + me.id, { ...cur, welcomed: true });
  return json({ ok: true });
}

async function state(me, store) {
  const owner = await ownerId(store);
  // Who may see whom: the owner sees everyone; a private person and the owner see each other and nobody else
  // sees the private person; everyone else sees the whole group. Hidden people's wines never leave the server.
  const visible = (id, user) => me.owner || id === me.id || (me.private ? id === owner : !user?.private || id === owner);
  const { blobs } = await store.list({ prefix: "user/" });
  const people = (
    await Promise.all(
      blobs.slice(0, 200).map(async ({ key }) => {
        const id = key.slice(5);
        const user = await store.get(key, { type: "json" });
        if (!user || !visible(id, user)) return null;
        const list = await store.get("list/" + id, { type: "json" });
        const wines = Array.isArray(list?.wines) ? list.wines : [];
        return { id, name: user.name || "", wines: id === me.id ? wines : wines.filter((w) => !w.queue), private: me.owner && user.private && id !== owner ? true : undefined };
      })
    )
  ).filter(Boolean);
  const prefs = await store.get("prefs/" + me.id, { type: "json" });
  return json({
    me: { id: me.id, name: me.name, owner: me.owner, private: me.private || undefined },
    token: me.fresh || undefined,
    people,
    hidden: Array.isArray(prefs?.hidden) ? prefs.hidden : [],
    welcome: !prefs?.welcomed, // show the one-time welcome
    owner: people.find((p) => p.id === owner)?.name || "",
    feedback: me.owner ? await feedbackCount(prefs, store) : undefined,
    ai: !!env("ANTHROPIC_API_KEY"),
  });
}

/* ---------- photos ---------- */
async function savePhoto(req, me, store) {
  const data = await req.arrayBuffer();
  const head = new Uint8Array(data.slice(0, 2));
  if (data.byteLength < 4 || data.byteLength > 3e6 || head[0] !== 0xff || head[1] !== 0xd8) throw new Fail(400, "That photo couldn't be saved.");
  const id = randomUUID();
  await store.set("photo/" + id, data, { metadata: { by: me.id } });
  return json({ id });
}
async function getPhoto(id, store) {
  if (!/^[a-f0-9-]{36}$/.test(id)) throw new Fail(404, "Not found.");
  const data = await store.get("photo/" + id, { type: "arrayBuffer" });
  if (!data) throw new Fail(404, "Not found.");
  return new Response(data, { headers: { "content-type": "image/jpeg", "cache-control": "private, max-age=31536000, immutable", "x-content-type-options": "nosniff" } });
}

/* ---------- Claude ---------- */
const SHAPE = '{"name":"cuvée or wine name without producer or year","producer":"","vintage":"4-digit year or empty","style":"red|white|rose|sparkling|orange|sweet","grape":"","region":"Region, Country","body":"light|medium|bold","fruit":"fruity|earthy","feel":"crisp|smooth"}';
const STYLE_NOTE = " body, fruit and feel say how this wine typically tastes; use an empty string for any you are unsure of.";
const PROMPTS = {
  label: () => ({
    prompt: `Read this wine label. Reply with JSON only: ${SHAPE}. Use an empty string for anything the label does not show and you cannot be sure of.${STYLE_NOTE}`,
  }),
  fill: (b) => ({
    prompt: `Identify this wine: ${JSON.stringify([text(b.name, 140), text(b.producer, 140), text(b.vintage, 4)])}. Reply with JSON only: ${SHAPE}. Use an empty string for anything you are not sure of. Never guess a vintage.${STYLE_NOTE}`,
  }),
  predict: (b) => ({
    max: 300,
    prompt: `Predict how this person would score a wine they have not tried.\nTheir rankings, out of 10:\n${text(b.list, 8000) || "none yet"}\nThe wine (producer, name, vintage, grape, region, colour): ${JSON.stringify((Array.isArray(b.wine) ? b.wine : []).slice(0, 6).map((v) => text(v, 140)))}.\nReply with JSON only: {"guess":8.1,"why":"one plain sentence tied to their rankings"}. guess is your predicted score out of 10 for them, to one decimal. If they have fewer than three rankings, go by the wine's general reputation and say so.`,
  }),
  style: (b) => ({
    max: 100,
    prompt: `How does this wine typically taste? Wine (producer, name, vintage, grape, region, colour): ${JSON.stringify([text(b.producer, 140), text(b.name, 140), text(b.vintage, 4), text(b.grape, 140), text(b.region, 140), text(b.style, 20)])}. Reply with JSON only: {"body":"light|medium|bold","fruit":"fruity|earthy","feel":"crisp|smooth"}. Use an empty string for any you are unsure of.`,
  }),
  price: (b) => ({
    search: true,
    max: 1500,
    prompt: `Find the typical retail price in US dollars of one 750 ml bottle of this wine (producer, name, vintage, region): ${JSON.stringify([text(b.producer, 140), text(b.name, 140), text(b.vintage, 4), text(b.region, 140)])}. Use Vivino's price if your search finds this wine there; otherwise use another retailer or wine price site. Reply with JSON only: {"price":number or null,"site":"name of the site the price is from","url":"https address of the page the price is from","rating":number or null,"ratingSite":"name of the site the rating is from"}. rating is the average community rating out of 5 for this wine, from Vivino if your search finds it there. Do not convert critic scores out of 100. Use null for price or rating if you cannot find one for this wine. Never estimate.`,
  }),
  suggest: (b) => ({
    max: 1200,
    prompt: `You are a knowledgeable, down-to-earth sommelier. Suggest three wines.\nTheir rankings, out of 10:\n${text(b.list, 8000) || "none yet"}\nMeal, occasion or budget: ${JSON.stringify(text(b.occasion, 300) || "none given")}.\n${b.image ? "The photo is a wine list. Choose only wines printed on it." : "Choose real, reasonably available wines they have not ranked."}\nReply with JSON only: {"picks":[{"name":"","producer":"","vintage":"","style":"red|white|rose|sparkling|orange|sweet","grape":"","region":"Region, Country","guess":8.4,"why":"one plain sentence tied to their rankings or meal"}]}. guess is your predicted score for them. Leave vintage empty unless it is printed on the list.`,
  }),
};

async function ask(kind, req, me, store) {
  const key = env("ANTHROPIC_API_KEY");
  if (!key) throw new Fail(503, "Claude isn't connected to this app.");
  if (!PROMPTS[kind]) throw new Fail(404, "Not found.");
  const body = await req.json().catch(() => ({}));
  const image = typeof body.image === "string" && /^[A-Za-z0-9+/=]+$/.test(body.image) && body.image.length < 4.5e6 ? body.image : "";
  if (kind === "label" && !image) throw new Fail(400, "Add a photo first.");

  // A daily cap per person, so a stuck button or a careless friend can't run up the bill.
  const day = new Date().toISOString().slice(0, 10);
  const meter = `ai/${me.id}/${day}`;
  const used = (await store.get(meter, { type: "json" }))?.n || 0;
  if (used >= (parseInt(env("AI_DAILY_LIMIT"), 10) || 60)) throw new Fail(429, "You've used today's Claude requests. Try again tomorrow.");
  await store.setJSON(meter, { n: used + 1 });

  const p = PROMPTS[kind]({ ...body, image });
  const content = [];
  if (image && (kind === "label" || kind === "suggest")) content.push({ type: "image", source: { type: "base64", media_type: "image/jpeg", data: image } });
  content.push({ type: "text", text: p.prompt });
  const messages = [{ role: "user", content }];
  const request = { model: env("CLAUDE_MODEL") || "claude-sonnet-5-6", max_tokens: p.max || 700, messages };
  if (p.search) request.tools = [{ type: "web_search_20250305", name: "web_search", max_uses: 3 }];

  let data;
  for (let turn = 0; turn < 3; turn++) {
    const res = await fetch("https://api.anthropic.com/v1/messages", {
      method: "POST",
      headers: { "x-api-key": key, "anthropic-version": "2023-06-01", "content-type": "application/json" },
      body: JSON.stringify(request),
      signal: AbortSignal.timeout(50000),
    });
    data = await res.json().catch(() => null);
    if (!res.ok) {
      console.error("Claude API error", res.status, data?.error?.type, data?.error?.message);
      if (res.status === 429 || res.status === 529) throw new Fail(429, "Claude is busy. Try again in a minute.");
      if (res.status === 401 || res.status === 403) throw new Fail(503, "The Claude API key isn't working. Check ANTHROPIC_API_KEY in Netlify.");
      throw new Fail(502, "Claude couldn't answer that. Try again.");
    }
    if (data?.stop_reason !== "pause_turn") break; // a web search still in progress: hand the turn back to continue
    messages.push({ role: "assistant", content: data.content });
  }

  // The answer is the text after the last search step.
  const blocks = Array.isArray(data?.content) ? data.content : [];
  let from = 0;
  blocks.forEach((b, i) => { if (b.type !== "text") from = i + 1; });
  const answer = blocks.slice(from).map((b) => b.text || "").join("");
  const a = answer.indexOf("{"), z = answer.lastIndexOf("}");
  try { return json(JSON.parse(answer.slice(a, z + 1))); }
  catch { throw new Fail(502, "Claude couldn't answer that. Try again."); }
}

/* ---------- router ---------- */
export default async (req, ctx) => {
  try {
    const [area, arg] = new URL(req.url).pathname.replace(/^\/api\/?/, "").split("/");
    const route = req.method + " " + area;
    const store = db();
    if (route === "GET hello") return await hello(store);
    if (route === "POST claim") return await claim(req, store);
    if (route === "POST join") return await legacyJoin(req, ctx, store);
    if (route === "POST accept") return await accept(req, ctx, store);
    if (route === "GET photo") return await getPhoto(arg || "", store); // photo addresses are unguessable, so images load without a sign-in header
    const me = await whoIs(req, store);
    if (route === "GET state") return await state(me, store);
    if (route === "POST photo") return await savePhoto(req, me, store);
    if (route === "POST ai") return await ask(arg, req, me, store);
    if (route === "POST import") return arg === "photos" ? await importPhotos(req, me, store) : arg === "clear" ? await importClear(me, store) : await importWines(req, me, store);
    if (route === "POST hide") return await hide(req, me, store);
    if (route === "POST welcomed") return await welcomed(me, store);
    if (route === "POST feedback") return await sendFeedback(req, me, store);
    if (route === "GET feedback") return await readFeedback(me, store);
    if (route === "DELETE feedback") return await deleteFeedback(arg || "", me, store);
    if (route === "POST invites") return await makeInvite(req, me, store);
    if (route === "DELETE people") return await removePerson(arg || "", me, store);
    if (route === "POST people") return await setPrivate(arg || "", req, me, store);
    if (area === "wines" && /^[\w-]{1,64}$/.test(arg || "")) {
      if (req.method === "PUT") {
        const wine = cleanWine(await req.json().catch(() => ({})), arg);
        await changeList(store, me.id, (all) => {
          const rest = all.filter((w) => w.id !== arg);
          if (rest.length >= 3000) throw new Fail(400, "Your list is full.");
          return [...rest, wine];
        });
        return json({ wine });
      }
      if (req.method === "DELETE") {
        await changeList(store, me.id, (all) => all.filter((w) => w.id !== arg));
        return json({ ok: true });
      }
    }
    throw new Fail(404, "Not found.");
  } catch (e) {
    if (e instanceof Fail) return json({ error: e.message, why: e.why }, e.status);
    console.error(e);
    return json({ error: "Something went wrong on the server. Try again." }, 500);
  }
};
