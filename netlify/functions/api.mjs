// Second Glass backend: one Netlify Function that serves everything under /api/.
// Storage is Netlify Blobs (no setup needed). Settings come from environment variables:
//   INVITE_CODE        required. The code friends type to get in. Changing it signs everyone out.
//   ANTHROPIC_API_KEY  optional. Turns on label reading, suggestions and price lookup.
//   CLAUDE_MODEL       optional. Defaults to claude-sonnet-5-6.
//   AI_DAILY_LIMIT     optional. Claude requests allowed per person per day. Defaults to 60.
import { getStore } from "@netlify/blobs";
import { createHash, createHmac, randomUUID, timingSafeEqual } from "node:crypto";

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
const userId = (name) => sha("name:" + name.toLowerCase()).toString("hex").slice(0, 24);
const sign = (id) => createHmac("sha256", "second-glass:" + env("INVITE_CODE")).update(id).digest("hex");
const same = (a, b) => timingSafeEqual(sha(String(a)), sha(String(b)));

async function whoIs(req, store) {
  const [id, sig] = (req.headers.get("authorization") || "").replace(/^Bearer\s+/i, "").split(".");
  if (!id || !sig || !env("INVITE_CODE") || !/^[a-f0-9]{24}$/.test(id) || !same(sig, sign(id))) throw new Fail(401, "Sign in again.");
  const user = await store.get("user/" + id, { type: "json" });
  if (!user) throw new Fail(401, "Sign in again.");
  return { id, name: user.name };
}

async function join(req, ctx, store) {
  if (!env("INVITE_CODE")) throw new Fail(503, "This app isn't set up yet: add INVITE_CODE in Netlify, then redeploy.");
  const body = await req.json().catch(() => ({}));
  const name = cleanName(body.name);
  if (!name) throw new Fail(400, "Type your name.");

  // Slow down guessing of the invite code: 10 wrong tries per address per 15 minutes.
  const gate = "tries/" + sha("ip:" + (ctx?.ip || "unknown")).toString("hex").slice(0, 24);
  const tries = (await store.get(gate, { type: "json" })) || { n: 0, at: 0 };
  const fresh = Date.now() - tries.at > 15 * 60e3;
  if (!fresh && tries.n >= 10) throw new Fail(429, "Too many wrong codes. Wait 15 minutes and try again.");
  if (!same(String(body.code ?? "").trim(), env("INVITE_CODE"))) {
    await store.setJSON(gate, { n: fresh ? 1 : tries.n + 1, at: fresh ? Date.now() : tries.at });
    await sleep(500);
    throw new Fail(403, "That invite code isn't right.");
  }

  const id = userId(name);
  const user = await store.get("user/" + id, { type: "json" });
  if (user && !body.confirm) return json({ exists: true, name: user.name });
  if (!user) await store.setJSON("user/" + id, { name, joined: Date.now() });
  return json({ id, name: user?.name || name, token: id + "." + sign(id) });
}

/* ---------- wines ---------- */
const STYLES = ["red", "white", "rose", "sparkling", "orange", "sweet"];
const text = (v, max) => (typeof v === "string" || typeof v === "number" ? String(v).slice(0, max) : "");
const number = (v, max) => { const n = Number(v); return Number.isFinite(n) && n > 0 && n <= max ? n : ""; };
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
  };
  if (["yes", "maybe", "no"].includes(w.tier) && Number.isFinite(+w.rank)) { out.tier = w.tier; out.rank = +w.rank; }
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

async function state(me, store) {
  const { blobs } = await store.list({ prefix: "user/" });
  const people = await Promise.all(
    blobs.slice(0, 200).map(async ({ key }) => {
      const id = key.slice(5);
      const [user, list] = await Promise.all([store.get(key, { type: "json" }), store.get("list/" + id, { type: "json" })]);
      return { id, name: user?.name || "", wines: Array.isArray(list?.wines) ? list.wines : [] };
    })
  );
  return json({ me, people, ai: !!env("ANTHROPIC_API_KEY") });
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
const SHAPE = '{"name":"cuvée or wine name without producer or year","producer":"","vintage":"4-digit year or empty","style":"red|white|rose|sparkling|orange|sweet","grape":"","region":"Region, Country"}';
const PROMPTS = {
  label: () => ({
    prompt: `Read this wine label. Reply with JSON only: ${SHAPE}. Use an empty string for anything the label does not show and you cannot be sure of.`,
  }),
  fill: (b) => ({
    prompt: `Identify this wine: ${JSON.stringify([text(b.name, 140), text(b.producer, 140), text(b.vintage, 4)])}. Reply with JSON only: ${SHAPE}. Use an empty string for anything you are not sure of. Never guess a vintage.`,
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
    if (route === "POST join") return await join(req, ctx, store);
    if (route === "GET photo") return await getPhoto(arg || "", store); // photo addresses are unguessable, so images load without a sign-in header
    const me = await whoIs(req, store);
    if (route === "GET state") return await state(me, store);
    if (route === "POST photo") return await savePhoto(req, me, store);
    if (route === "POST ai") return await ask(arg, req, me, store);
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
    if (e instanceof Fail) return json({ error: e.message }, e.status);
    console.error(e);
    return json({ error: "Something went wrong on the server. Try again." }, 500);
  }
};
