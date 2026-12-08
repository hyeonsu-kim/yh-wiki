// memory-wiki API. 모든 DB·저장소 접근은 이 함수(service role)로만 한다. 표에는 anon 정책이 없다.
import { createClient } from "npm:@supabase/supabase-js@2";

const sb = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, {
  auth: { persistSession: false },
});
const DEADLINE = Date.parse("2026-12-16T00:00:00+09:00"); // 12/15 23:59 KST 까지
const BUCKET = "photos";
const CATS = ["추억", "TMI", "어록", "여담"];
const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const json = (d: unknown, s = 200) =>
  new Response(JSON.stringify(d), { status: s, headers: { ...CORS, "Content-Type": "application/json" } });
const clean = (s: unknown, n: number) => String(s ?? "").replace(/\u0000/g, "").trim().slice(0, n);
const TS = /^\d{4}-\d\d-\d\d \d\d:\d\d:\d\d$/;
const EXT = ["jpg", "png", "webp", "heic", "heif", "gif"];

async function secretOk(kind: string, val: unknown) {
  if (!val) return false;
  const { data, error } = await sb.rpc("check_secret", { p_key: kind, p_val: String(val) });
  return !error && data === true;
}

type Photo = { id: string; entry_id: string; ext: string; has_preview: boolean };
const pathsOf = (p: Photo) => ({
  o: `e/${p.entry_id}/${p.id}_o.${p.ext}`,
  ...(p.has_preview ? { v: `e/${p.entry_id}/${p.id}_v.jpg`, t: `e/${p.entry_id}/${p.id}_t.jpg` } : {}),
});

async function signMany(paths: string[]) {
  const out: Record<string, string> = {};
  for (let i = 0; i < paths.length; i += 500) {
    const { data, error } = await sb.storage.from(BUCKET).createSignedUrls(paths.slice(i, i + 500), 3600);
    if (error) throw error;
    for (const d of data ?? []) if (d.signedUrl && d.path) out[d.path] = d.signedUrl;
  }
  return out;
}

async function removeEntry(id: string) {
  const { data: files } = await sb.storage.from(BUCKET).list(`e/${id}`, { limit: 1000 });
  if (files?.length) await sb.storage.from(BUCKET).remove(files.map((f) => `e/${id}/${f.name}`));
  await sb.from("entries").delete().eq("id", id);
}

async function list(admin: boolean, clientId: string) {
  const cfg = Object.fromEntries(((await sb.from("app_config").select("k,v").in("k", ["profile", "profile_photo"])).data ?? [])
    .map((r) => [r.k, r.v]));
  let q = sb.from("entries").select("id,created_at,author,category,body,year,taken_at,hidden,status,client_id").order("created_at");
  if (!admin) q = q.eq("status", "done").eq("hidden", false);
  const { data: entries, error } = await q;
  if (error) throw error;
  const ids = (entries ?? []).map((e) => e.id);
  const { data: photos } = ids.length
    ? await sb.from("photos").select("id,entry_id,idx,ext,has_preview,taken_at,width,height,bytes,orig_name,uploaded")
      .in("entry_id", ids).eq("uploaded", true).order("idx")
    : { data: [] as any[] };
  let prof: any = null;
  if (cfg.profile_photo) {
    const { data } = await sb.from("photos").select("id,entry_id,ext,has_preview").eq("id", cfg.profile_photo).maybeSingle();
    prof = data;
  }
  const want: string[] = [];
  for (const p of photos ?? []) {
    const ps = pathsOf(p);
    if (ps.t) want.push(ps.t, ps.v!);
    if (admin || !ps.t) want.push(ps.o);
  }
  if (prof) want.push(pathsOf(prof).v ?? pathsOf(prof).o);
  const url = await signMany(want);
  const byEntry: Record<string, any[]> = {};
  for (const p of photos ?? []) {
    const ps = pathsOf(p);
    (byEntry[p.entry_id] ??= []).push({
      id: p.id, taken_at: p.taken_at, w: p.width, h: p.height, preview: p.has_preview,
      t: ps.t ? url[ps.t] : null, v: ps.v ? url[ps.v] : null, o: admin || !ps.t ? url[ps.o] : null,
      ...(admin ? { bytes: p.bytes, name: p.orig_name, ext: p.ext } : {}),
    });
  }
  const { data: letters } = await sb.from("letters").select(admin ? "id,created_at,author,body,color" : "author,color,created_at")
    .order("created_at");
  const out: any = {
    open: Date.now() < DEADLINE, deadline: DEADLINE, now: Date.now(),
    profile: cfg.profile ? JSON.parse(cfg.profile) : null,
    profile_photo: prof ? url[pathsOf(prof).v ?? pathsOf(prof).o] ?? null : null,
    entries: (entries ?? []).map((e) => ({
      id: e.id, created_at: e.created_at, author: e.author, category: e.category, body: e.body, year: e.year,
      taken_at: e.taken_at, mine: !!clientId && e.client_id === clientId,
      ...(admin ? { hidden: e.hidden, status: e.status } : {}),
      photos: byEntry[e.id] ?? [],
    })),
    letters: letters ?? [],
  };
  if (admin) {
    out.errors = (await sb.from("client_errors").select("*").order("id", { ascending: false }).limit(200)).data;
    out.profile_photo_id = cfg.profile_photo ?? null;
  }
  return out;
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  if (req.method !== "POST") return json({ error: "POST only" }, 405);
  try {
    const b = await req.json();
    const a = String(b.action ?? "");
    if (a === "log") {
      await sb.from("client_errors").insert({
        ua: clean(req.headers.get("user-agent"), 300), msg: clean(b.msg, 1000),
        ctx: (() => { const s = JSON.stringify(b.ctx ?? null); return s.length <= 4000 ? JSON.parse(s) : { truncated: s.slice(0, 4000) }; })(),
      }).then(() => {}, () => {});
      return json({ ok: true });
    }
    const admin = b.admin ? await secretOk("admin", b.admin) : false;
    if (b.admin && !admin) return json({ error: "badadmin" }, 401);
    if (!admin && !(await secretOk("view", b.key))) return json({ error: "badkey" }, 401);
    const open = Date.now() < DEADLINE;
    const clientId = clean(b.client_id, 64);

    if (a === "list") return json(await list(admin, clientId));

    if (a === "create_entry") {
      if (!open && !admin) return json({ error: "closed" }, 403);
      const author = clean(b.author, 30);
      if (!author) return json({ error: "이름을 적어 주세요" }, 400);
      const category = CATS.includes(b.category) ? b.category : "TMI";
      const body = clean(b.body, 3000);
      const files = (Array.isArray(b.photos) ? b.photos : []).slice(0, 30);
      if (!body && !files.length) return json({ error: "내용이나 사진을 넣어 주세요" }, 400);
      const year = Number.isInteger(b.year) && b.year >= 1980 && b.year <= 2030 ? b.year : null;
      const taken = TS.test(String(b.taken_at ?? "")) ? b.taken_at : null;
      const { data: e, error } = await sb.from("entries").insert({
        author, category, body, year, taken_at: taken, client_id: clientId || null, status: files.length ? "pending" : "done",
      }).select("id").single();
      if (error) throw error;
      const uploads = [];
      if (files.length) {
        const rows = files.map((f: any, i: number) => ({
          entry_id: e.id, idx: i, ext: EXT.includes(f.ext) ? f.ext : "jpg", has_preview: f.preview !== false,
          taken_at: TS.test(String(f.taken_at ?? "")) ? f.taken_at : null,
          width: Number.isInteger(f.w) ? f.w : null, height: Number.isInteger(f.h) ? f.h : null,
          bytes: Number.isFinite(f.bytes) ? Math.round(f.bytes) : null, orig_name: clean(f.name, 200) || null,
        }));
        const { data: ps, error: pe } = await sb.from("photos").insert(rows).select("id,entry_id,ext,has_preview,idx");
        if (pe) throw pe;
        // 올릴 주소를 한꺼번에 받는다 (한 장씩 차례로 받으면 30장에 몇 초 걸림)
        uploads.push(...await Promise.all(ps!.sort((x, y) => x.idx - y.idx).map(async (p) => {
          const urls: Record<string, string> = {};
          await Promise.all(Object.entries(pathsOf(p)).map(async ([k, path]) => {
            const { data: s, error: se } = await sb.storage.from(BUCKET).createSignedUploadUrl(path);
            if (se) throw se;
            urls[k] = s.signedUrl;
          }));
          return { photo_id: p.id, idx: p.idx, urls };
        })));
      }
      return json({ entry_id: e.id, uploads });
    }

    if (a === "finish_entry") {
      const id = clean(b.entry_id, 64);
      const { data: e } = await sb.from("entries").select("id,body,client_id").eq("id", id).maybeSingle();
      if (!e) return json({ error: "없는 글" }, 404);
      const { data: ps } = await sb.from("photos").select("id,entry_id,ext,has_preview").eq("entry_id", id);
      const { data: files } = await sb.storage.from(BUCKET).list(`e/${id}`, { limit: 1000 });
      const have = new Set((files ?? []).map((f) => `e/${id}/${f.name}`));
      const okIds = (ps ?? []).filter((p) => Object.values(pathsOf(p)).every((x) => have.has(x))).map((p) => p.id);
      if (okIds.length) await sb.from("photos").update({ uploaded: true }).in("id", okIds);
      const missing = (ps ?? []).length - okIds.length;
      if (okIds.length || e.body) await sb.from("entries").update({ status: "done" }).eq("id", id);
      return json({ ok: true, uploaded: okIds.length, missing });
    }

    if (a === "delete_own") {
      if (!open && !admin) return json({ error: "closed" }, 403);
      const id = clean(b.id, 64);
      const { data: e } = await sb.from("entries").select("client_id").eq("id", id).maybeSingle();
      if (!e || (!admin && (!clientId || e.client_id !== clientId))) return json({ error: "지울 수 없는 글" }, 403);
      await removeEntry(id);
      return json({ ok: true });
    }

    if (a === "create_letter") {
      if (!open && !admin) return json({ error: "closed" }, 403);
      const author = clean(b.author, 30), body = clean(b.body, 5000);
      if (!author || !body) return json({ error: "이름과 편지를 적어 주세요" }, 400);
      const { error } = await sb.from("letters").insert({ author, body, color: clean(b.color, 20) || null, client_id: clientId || null });
      if (error) throw error;
      return json({ ok: true });
    }

    if (!admin) return json({ error: "unknown action" }, 400);
    // 관리자 전용
    if (a === "hide") {
      await sb.from("entries").update({ hidden: !!b.hidden }).eq("id", clean(b.id, 64));
      return json({ ok: true });
    }
    if (a === "delete_entry") { await removeEntry(clean(b.id, 64)); return json({ ok: true }); }
    if (a === "delete_letter") { await sb.from("letters").delete().eq("id", clean(b.id, 64)); return json({ ok: true }); }
    if (a === "set_profile_photo") {
      await sb.from("app_config").upsert({ k: "profile_photo", v: clean(b.photo_id, 64) });
      return json({ ok: true });
    }
    return json({ error: "unknown action" }, 400);
  } catch (err) {
    const msg = err instanceof Error ? err.message : JSON.stringify(err);
    return json({ error: msg }, 500);
  }
});
