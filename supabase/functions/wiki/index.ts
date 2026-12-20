// memory-wiki API. 모든 DB·저장소 접근은 이 함수(service role)로만 한다. 표에는 anon 정책이 없다.
import { createClient } from "npm:@supabase/supabase-js@2";

const sb = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, {
  auth: { persistSession: false },
});
const DEADLINE = Date.parse("2026-12-21T00:00:00+09:00"); // 화면에 보이는 마감 12/20(일) 23:59 KST (12-13 15일→17일, 12-18 20일로 미룸)
const CLOSE_AT = Infinity; // 실제로 막는 시각. 12-20 사용자 요청으로 마감은 그렇게 알리되 계속 받음 (닫으려면 Date.parse("…+09:00"))
const BUCKET = "photos";
const CATS = ["추억", "TMI", "어록"];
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

// 사진은 제보(entry) 아니면 편지(letter) 하나에 딸린다. 저장 폴더 e/<제보> 또는 l/<편지>
type Photo = { id: string; entry_id: string | null; letter_id?: string | null; ext: string; has_preview: boolean };
const dirOf = (p: Photo) => (p.letter_id ? `l/${p.letter_id}` : `e/${p.entry_id}`);
const pathsOf = (p: Photo) => ({
  o: `${dirOf(p)}/${p.id}_o.${p.ext}`,
  ...(p.has_preview ? { v: `${dirOf(p)}/${p.id}_v.jpg`, t: `${dirOf(p)}/${p.id}_t.jpg` } : {}),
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

async function removeDir(dir: string) {
  const { data: files } = await sb.storage.from(BUCKET).list(dir, { limit: 1000 });
  if (files?.length) await sb.storage.from(BUCKET).remove(files.map((f) => `${dir}/${f.name}`));
}
async function removeEntry(id: string) {
  await removeDir(`e/${id}`);
  await sb.from("entries").delete().eq("id", id);
}

// 사진 행을 만들고 올릴 주소를 한꺼번에 받는다 (한 장씩 차례로 받으면 30장에 몇 초 걸림)
async function addPhotos(owner: { entry_id: string } | { letter_id: string }, files: any[]) {
  const rows = files.map((f: any, i: number) => ({
    ...owner, idx: i, ext: EXT.includes(f.ext) ? f.ext : "jpg", has_preview: f.preview !== false,
    taken_at: TS.test(String(f.taken_at ?? "")) ? f.taken_at : null,
    width: Number.isInteger(f.w) ? f.w : null, height: Number.isInteger(f.h) ? f.h : null,
    bytes: Number.isFinite(f.bytes) ? Math.round(f.bytes) : null, orig_name: clean(f.name, 200) || null,
  }));
  const { data: ps, error: pe } = await sb.from("photos").insert(rows).select("id,entry_id,letter_id,ext,has_preview,idx");
  if (pe) throw pe;
  return await Promise.all(ps!.sort((x, y) => x.idx - y.idx).map(async (p) => {
    const urls: Record<string, string> = {};
    await Promise.all(Object.entries(pathsOf(p)).map(async ([k, path]) => {
      const { data: s, error: se } = await sb.storage.from(BUCKET).createSignedUploadUrl(path);
      if (se) throw se;
      urls[k] = s.signedUrl;
    }));
    return { photo_id: p.id, idx: p.idx, urls };
  }));
}
// 저장소에 실제로 다 올라간 사진만 uploaded 로 표시
async function markUploaded(col: "entry_id" | "letter_id", id: string, dir: string) {
  const { data: ps } = await sb.from("photos").select("id,entry_id,letter_id,ext,has_preview").eq(col, id);
  const { data: files } = await sb.storage.from(BUCKET).list(dir, { limit: 1000 });
  const have = new Set((files ?? []).map((f) => `${dir}/${f.name}`));
  const okIds = (ps ?? []).filter((p) => Object.values(pathsOf(p)).every((x) => have.has(x))).map((p) => p.id);
  if (okIds.length) await sb.from("photos").update({ uploaded: true }).in("id", okIds);
  return { uploaded: okIds.length, missing: (ps ?? []).length - okIds.length };
}

async function list(admin: boolean, clientId: string) {
  const cfg = Object.fromEntries(((await sb.from("app_config").select("k,v").in("k", ["profile", "profile_photo"])).data ?? [])
    .map((r) => [r.k, r.v]));
  let q = sb.from("entries").select("id,created_at,author,category,body,note,year,taken_at,hidden,status,client_id").order("created_at");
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
  // 편지(롤링페이퍼)는 관리자만 본다. 참여자 화면에는 아무것도 보내지 않음
  const { data: letters } = admin ? await sb.from("letters").select("id,created_at,author,body,color").order("created_at") : { data: [] as any[] };
  const lids = (letters ?? []).map((l) => l.id);
  const { data: lphotos } = lids.length
    ? await sb.from("photos").select("id,letter_id,idx,ext,has_preview,taken_at,width,height,bytes,orig_name")
      .in("letter_id", lids).eq("uploaded", true).order("idx")
    : { data: [] as any[] };
  for (const p of lphotos ?? []) want.push(...Object.values(pathsOf(p)));
  const url = await signMany(want);
  const out1 = (p: any) => {
    const ps = pathsOf(p);
    return {
      id: p.id, taken_at: p.taken_at, w: p.width, h: p.height, preview: p.has_preview,
      t: ps.t ? url[ps.t] : null, v: ps.v ? url[ps.v] : null, o: admin || !ps.t ? url[ps.o] : null,
      ...(admin ? { bytes: p.bytes, name: p.orig_name, ext: p.ext } : {}),
    };
  };
  const byEntry: Record<string, any[]> = {}, byLetter: Record<string, any[]> = {};
  for (const p of photos ?? []) (byEntry[p.entry_id] ??= []).push(out1(p));
  for (const p of lphotos ?? []) (byLetter[p.letter_id] ??= []).push(out1(p));
  const out: any = {
    open: Date.now() < CLOSE_AT, deadline: DEADLINE, now: Date.now(),
    profile: cfg.profile ? JSON.parse(cfg.profile) : null,
    profile_photo: prof ? url[pathsOf(prof).v ?? pathsOf(prof).o] ?? null : null,
    entries: (entries ?? []).map((e) => ({
      id: e.id, created_at: e.created_at, author: e.author, category: e.category, body: e.body, note: e.note, year: e.year,
      taken_at: e.taken_at, mine: !!clientId && e.client_id === clientId,
      ...(admin ? { hidden: e.hidden, status: e.status } : {}),
      photos: byEntry[e.id] ?? [],
    })),
    letters: (letters ?? []).map((l) => ({ ...l, photos: byLetter[l.id] ?? [] })),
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
    const open = Date.now() < CLOSE_AT;
    const clientId = clean(b.client_id, 64);

    if (a === "list") return json(await list(admin, clientId));
    // 롤링페이퍼 화면은 문서 전체가 필요 없다: 마감 여부와 받는 분 이름만
    if (a === "ping") {
      const { data: c } = await sb.from("app_config").select("v").eq("k", "profile").maybeSingle();
      const P = c ? JSON.parse(c.v) : {};
      return json({ open, deadline: DEADLINE, now: Date.now(), name: P.title ?? "", role: P.subtitle ?? "" });
    }

    if (a === "create_entry") {
      if (!open && !admin) return json({ error: "closed" }, 403);
      const author = clean(b.author, 30);
      if (!author) return json({ error: "이름을 적어 주세요" }, 400);
      const category = CATS.includes(b.category) ? b.category : "TMI";
      const body = clean(b.body, 3000), note = clean(b.note, 500) || null; // 주석: 채우면 글 끝에 [n] 으로 달림
      const files = (Array.isArray(b.photos) ? b.photos : []).slice(0, 100);
      if (!body && !files.length) return json({ error: "내용이나 사진을 넣어 주세요" }, 400);
      const year = Number.isInteger(b.year) && b.year >= 1980 && b.year <= 2030 ? b.year : null;
      const taken = TS.test(String(b.taken_at ?? "")) ? b.taken_at : null;
      const { data: e, error } = await sb.from("entries").insert({
        author, category, body, note, year, taken_at: taken, client_id: clientId || null, status: files.length ? "pending" : "done",
      }).select("id").single();
      if (error) throw error;
      const uploads = files.length ? await addPhotos({ entry_id: e.id }, files) : [];
      return json({ entry_id: e.id, uploads });
    }

    if (a === "finish_entry") {
      const id = clean(b.entry_id, 64);
      const { data: e } = await sb.from("entries").select("id,body,client_id").eq("id", id).maybeSingle();
      if (!e) return json({ error: "없는 글" }, 404);
      const { uploaded, missing } = await markUploaded("entry_id", id, `e/${id}`);
      if (uploaded || e.body) await sb.from("entries").update({ status: "done" }).eq("id", id);
      return json({ ok: true, uploaded, missing });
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
      const { data: l, error } = await sb.from("letters").insert({ author, body, color: clean(b.color, 20) || null, client_id: clientId || null })
        .select("id").single();
      if (error) throw error;
      const files = (Array.isArray(b.photos) ? b.photos : []).slice(0, 100);
      const uploads = files.length ? await addPhotos({ letter_id: l.id }, files) : [];
      return json({ ok: true, letter_id: l.id, uploads });
    }

    if (a === "finish_letter") {
      const id = clean(b.letter_id, 64);
      const { data: l } = await sb.from("letters").select("id").eq("id", id).maybeSingle();
      if (!l) return json({ error: "없는 편지" }, 404);
      return json({ ok: true, ...await markUploaded("letter_id", id, `l/${id}`) });
    }

    if (!admin) return json({ error: "unknown action" }, 400);
    // 관리자 전용
    if (a === "hide") {
      await sb.from("entries").update({ hidden: !!b.hidden }).eq("id", clean(b.id, 64));
      return json({ ok: true });
    }
    if (a === "delete_entry") { await removeEntry(clean(b.id, 64)); return json({ ok: true }); }
    if (a === "delete_letter") {
      const id = clean(b.id, 64);
      await removeDir(`l/${id}`);
      await sb.from("letters").delete().eq("id", id);
      return json({ ok: true });
    }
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
