"use strict";
// 영환위키: 문서 보기 + 제보(사진·TMI). letter/ 에서는 롤링페이퍼(편지만 받고 끝). 서버는 Supabase Edge Function 하나(API).
const PAGE = document.body.dataset.page === "letter" ? "letter" : "wiki";
const API = "https://mjnvpbcztpdgttwhfhya.supabase.co/functions/v1/wiki";
const MAX_PER_ENTRY = 100, MAX_PER_PERSON = 100, MAX_RAW = 25 * 1024 * 1024;
const CATS = {
  추억: { sec: "그와의 추억", ph: "언제, 어디서, 무슨 일이 있었는지 적어 주세요. 사진만 올려도 괜찮아요." },
  TMI: { sec: "TMI", ph: "예) 한겨울에도 아이스 아메리카노만 드신다. 사소할수록 좋아요!" },
  어록: { sec: "어록집", ph: "예) 이것만 말하고 진짜 끝낼게요. 목사님이 하신 말 중 기억나는 한마디" },
};
const LS = localStorage, $ = (s, r = document) => r.querySelector(s);
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const st = { key: null, cid: null, data: null };

(function init() {
  const m = location.hash.match(/k=([A-Za-z0-9]+)/);
  if (m) LS.setItem("mw_key", m[1]);
  st.key = LS.getItem("mw_key");
  if (!m && st.key) history.replaceState(null, "", location.pathname + location.search + "#k=" + st.key);
  st.cid = LS.getItem("mw_cid");
  if (!st.cid) { st.cid = (crypto.randomUUID ? crypto.randomUUID() : Date.now() + "-" + Math.random().toString(36).slice(2)); LS.setItem("mw_cid", st.cid); }
})();

async function api(action, body = {}) {
  const send = () => fetch(API, { method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ action, key: st.key, client_id: st.cid, ...body }) });
  let r;
  // 보기만 하는 요청(list·ping)은 휴대폰 연결이 잠깐 끊겨 실패하면 1초 뒤 한 번 더 (올리기는 두 번 들어갈 수 있어 다시 안 보냄)
  try { r = await send(); } catch (e) {
    if (action !== "list" && action !== "ping") throw e;
    await new Promise((res) => setTimeout(res, 1000));
    r = await send();
  }
  let d = {};
  try { d = await r.json(); } catch (_) { /* 빈 응답 */ }
  if (!r.ok) { const e = new Error(d.error || "HTTP " + r.status); e.status = r.status; throw e; }
  return d;
}
function logErr(msg, ctx = {}) {
  try {
    fetch(API, { method: "POST", headers: { "content-type": "application/json" }, keepalive: true,
      body: JSON.stringify({ action: "log", msg: String(msg).slice(0, 900),
        ctx: { ...ctx, cid: st.cid, w: innerWidth, at: new Date().toISOString() } }) });
  } catch (_) { /* 기록 실패는 무시 */ }
}
addEventListener("error", (e) => logErr("window.error: " + e.message, { src: e.filename, line: e.lineno }));
addEventListener("unhandledrejection", (e) => logErr("unhandled: " + (e.reason && e.reason.message || e.reason)));

function toast(t, ms = 2600) { const el = $("#toast"); el.textContent = t; el.hidden = false; clearTimeout(toast.t); toast.t = setTimeout(() => (el.hidden = true), ms); }
const pad = (n) => String(n).padStart(2, "0");
const fmtTs = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
// timestamptz(올린 때)는 한국 시각으로, timestamp(촬영 시각)는 그대로
const hasTz = (s) => /[zZ]|[+-]\d\d:?\d\d$/.test(String(s));
const dotDate = (s) => {
  if (!s) return "";
  if (hasTz(s)) { const d = new Date(s); return `${d.getFullYear()}.${pad(d.getMonth() + 1)}.${pad(d.getDate())}`; }
  return String(s).slice(0, 10).replace(/-/g, ".");
};

// ---------- 불러오기 ----------
async function load(scrollTo) {
  if (!st.key) return gate();
  try {
    st.data = await api("list");
    render();
    if (scrollTo) { const el = document.getElementById(scrollTo); if (el) el.scrollIntoView({ block: "center" }); }
  } catch (e) {
    if (e.status === 401) { LS.removeItem("mw_key"); st.key = null; return gate("코드가 맞지 않아요. 받은 링크를 다시 눌러 주세요."); }
    $("#main").innerHTML = `<div class="box"><p class="err">불러오지 못했어요 (${esc(e.message)})</p><button class="btn" id="re">다시 시도</button></div>`;
    $("#re").onclick = () => load();
    logErr("list: " + e.message);
  }
}
const boot = () => (PAGE === "letter" ? letterPage() : load());
function gate(msg = "") {
  $("#main").innerHTML = `<div class="gate"><h2 style="margin:0">${PAGE === "letter" ? "롤링페이퍼" : "영환위키"}</h2><p>단톡방에 올라온 링크를 눌러서 들어오면 자동으로 열려요.<br>입장 코드를 받았다면 아래에 적어 주세요.</p>
    <form id="gf"><input id="gk" autocomplete="off" placeholder="입장 코드"><button class="btn" style="width:100%">들어가기</button></form>
    <p class="err">${esc(msg)}</p></div>`;
  $("#gf").onsubmit = (ev) => { ev.preventDefault(); const k = $("#gk").value.trim(); if (!k) return; st.key = k; LS.setItem("mw_key", k); boot(); };
}

// ---------- 문서 그리기 ----------
function render() {
  const d = st.data, P = d.profile || { title: "문서", categories: [], infobox: [], overview: "" };
  document.title = `${P.title} - 영환위키`;
  const es = d.entries.slice();
  // 주석은 올린 사람이 '주석' 칸에 적었을 때만 단다 (정보 상자 행의 주석도 같은 방식)
  const fns = [];
  const fn = (note) => { fns.push(note); const n = fns.length; return `<sup class="fn"><a href="#fn-${n}" id="r-${n}">[${n}]</a></sup>`; };
  const tail = (e) => `${e.note ? fn(e.note) + ((e._fn = fns.length), "") : ""}${e.mine && d.open ? `<a class="del" data-del="${e.id}">[삭제]</a>` : ""}`;
  // 글은 '{이름}: {내용}'. 관리자가 넣은 글은 이름 없이
  const line = (e) => (e.body ? `${e.author === "관리자" ? "" : `<b>${esc(e.author)}</b>: `}${body(e)}` : `<span class="who">${esc(e.author)}님의 사진</span>`);
  // 정보 상자는 문서 위쪽이라 주석 번호를 먼저 받는다. 행은 [항목, 값, 주석(없어도 됨)]
  const ibox = (P.infobox || []).map(([k, v, note]) => `<tr><th class="k">${esc(k)}</th><td>${esc(v).replace(/\n/g, "<br>")}${note ? fn(note) : ""}</td></tr>`).join("");
  const yearOf = (e) => e.year || (e.taken_at ? +String(e.taken_at).slice(0, 4) : null);
  const sortKey = (e) => (e.taken_at || (yearOf(e) ? yearOf(e) + "-99" : "9999")) + e.created_at;
  // 사진은 한 줄로 두고 옆으로 넘긴다. 휴대폰에서 크게 보이도록 보기용(1200px)도 srcset 으로 준다
  const gal = (e) => {
    const n = e.photos.length;
    if (!n) return "";
    return `<div class="galw"><div class="gal">${e.photos.map((p, i) => {
      const cap = p.taken_at ? dotDate(p.taken_at) : "", k = n > 1 ? `<span class="k">${i + 1}/${n}</span>` : "";
      return p.t ? `<figure><img loading="lazy" draggable="false" src="${esc(p.t)}" srcset="${esc(p.t)} 400w, ${esc(p.v || p.t)} 1200w" sizes="(max-width: 760px) 80vw, 240px" data-v="${esc(p.v || p.t)}" data-cap="${esc(e.author + (cap ? " · " + cap : ""))}" data-body="${esc(e.body || "")}" data-note="${esc(e.note || "")}" data-fn="${e._fn || ""}" alt="">${k}<figcaption>${cap}</figcaption></figure>`
        : `<figure><a class="noprev" href="${esc(p.o)}" target="_blank">미리보기 없음<br>(눌러서 원본)</a>${k}</figure>`;
    }).join("")}</div>${n > 1 ? `<button type="button" class="gb l" aria-label="이전 사진">‹</button><button type="button" class="gb r" aria-label="다음 사진">›</button>` : ""}</div>`;
  };
  const body = (e) => esc(e.body).replace(/\n/g, "<br>");
  const by = (c) => es.filter((e) => e.category === c).sort((a, b) => (sortKey(a) < sortKey(b) ? -1 : 1));
  const empty = (c) => `<p class="empty">아직 아무도 쓰지 않았어요.${d.open ? `<a data-edit="${c}">첫 번째로 쓰기</a>` : ""}</p>`;
  const edit = (c) => (d.open ? `<a class="ed" data-edit="${c}">[편집]</a>` : "");

  // 1. 그와의 추억
  const mem = by("추억"), years = {};
  for (const e of mem) (years[yearOf(e) || "연도 미상"] ??= []).push(e);
  const ykeys = Object.keys(years).sort((a, b) => (a === "연도 미상" ? 1 : b === "연도 미상" ? -1 : a - b));
  const toc = [["s1", "1.", "개요"], ["s2", "2.", "그와의 추억"]];
  ykeys.forEach((y, i) => toc.push([`s2-${i + 1}`, `2.${i + 1}.`, /^\d+$/.test(y) ? `${y}년` : y, 1]));
  toc.push(["s3", "3.", "TMI"], ["s4", "4.", "어록집"]);

  const memHTML = ykeys.length ? ykeys.map((y, i) => `<h3 class="sec" id="s2-${i + 1}"><span class="no">2.${i + 1}.</span> ${/^\d+$/.test(y) ? y + "년" : y}${edit("추억")}</h3>`
    + years[y].map((e) => `<div class="memo" id="e-${e.id}"><p class="wb">${line(e)}${tail(e)}</p>${gal(e)}</div>`).join("")).join("")
    : empty("추억");
  const quoteHTML = () => { const xs = by("어록"); return xs.length ? xs.map((e) => `<blockquote class="wq" id="e-${e.id}">${line(e)}${tail(e)}${gal(e)}</blockquote>`).join("") : empty("어록"); };
  const listHTML = (c) => { const xs = by(c); return xs.length ? `<ul class="wl">${xs.map((e) => `<li id="e-${e.id}">${line(e)}${yearOf(e) ? ` <span class="who">(${yearOf(e)})</span>` : ""}${tail(e)}${gal(e)}</li>`).join("")}</ul>` : empty(c); };

  const last = es.length ? new Date(Math.max(...es.map((e) => +new Date(e.created_at)))) : null;
  // D-day 는 날짜끼리 뺀다 (일요일 12/13 → 목요일 12/17 = D-4)
  const dl = new Date(d.deadline - 1), now = new Date(d.now);
  const left = Math.round((new Date(dl.getFullYear(), dl.getMonth(), dl.getDate()) - new Date(now.getFullYear(), now.getMonth(), now.getDate())) / 864e5);
  const pic = d.profile_photo ? `<img src="${esc(d.profile_photo)}" data-v="${esc(d.profile_photo)}" data-cap="${esc(P.title)}" alt="">` : `<div class="ph0">대표 사진 자리</div>`;
  $("#main").innerHTML = `<article>
    <h1 class="title">${esc(P.title)}${P.subtitle ? `<small>(${esc(P.subtitle)})</small>` : ""}</h1>
    <div class="meta">최근 수정 시각: ${last ? fmtTs(last) : "-"} · 제보 ${es.length}건 · 사진 ${es.reduce((a, e) => a + e.photos.length, 0)}장</div>
    <div class="cat">분류: ${(P.categories || []).map((c) => `<a>${esc(c)}</a>`).join('<span class="sep">|</span>')}</div>
    <div class="notice ${d.open ? "" : "closed"}">${d.open ? `${esc(P.notice || "")} <b>마감 ${dl.getMonth() + 1}/${dl.getDate()} (D-${Math.max(left, 0)})</b>` : "제보가 마감되었습니다. 함께해 주셔서 고맙습니다!"}</div>
    ${d.open ? `<div class="cta"><button class="btn" data-edit="추억">📷 사진 올리기</button><button class="btn" data-edit="TMI">✏️ TMI 쓰기</button><button class="btn" data-edit="어록">💬 어록 쓰기</button></div>
      <p class="hint cta-h">사진은 한 번에 ${MAX_PER_ENTRY}장까지, 찍은 날짜를 읽어서 시간순으로 정리돼요.</p>` : ""}
    <table class="infobox"><tr><th class="h" colspan="2">${esc(P.title)}</th></tr><tr><td class="pic" colspan="2">${pic}</td></tr>
      ${ibox}</table>
    <div class="toc"><div class="tt">목차</div>${toc.map(([id, n, t, sub]) => `<a href="#${id}" class="${sub ? "sub" : ""}"><span class="n">${n}</span>${esc(t)}</a>`).join("")}</div>
    <h2 class="sec" id="s1"><span class="no">1.</span> 개요</h2>${String(P.overview || "").split(/\n\n+/).map((p) => `<p class="wb">${esc(p)}</p>`).join("")}
    <h2 class="sec" id="s2"><span class="no">2.</span> 그와의 추억${edit("추억")}</h2>${memHTML}
    <h2 class="sec" id="s3"><span class="no">3.</span> TMI${edit("TMI")}</h2>${listHTML("TMI")}
    <h2 class="sec" id="s4"><span class="no">4.</span> 어록집${edit("어록")}</h2>${quoteHTML()}
    ${fns.length ? `<div class="fns">${fns.map((note, i) => `<div id="fn-${i + 1}"><a href="#r-${i + 1}">[${i + 1}]</a> ${esc(note)}</div>`).join("")}</div>` : ""}
  </article><div class="foot">이 문서는 링크를 받은 사람만 볼 수 있어요.</div>`;
  document.querySelectorAll(".gal").forEach(galEdge);
}

// ---------- 클릭 처리 ----------
document.addEventListener("click", async (ev) => {
  const t = ev.target.closest("[data-edit],[data-del],img[data-v]");
  if (!t) return;
  if (t.dataset.edit) return openEditor(t.dataset.edit);
  if (t.dataset.v) return lbOpen(t);
  if (t.dataset.del) {
    if (!t.dataset.sure) { t.dataset.sure = "1"; t.textContent = "[정말 지울까요? 한 번 더 누르기]"; return; }
    try { await api("delete_own", { id: t.dataset.del }); toast("지웠어요"); load(); } catch (e) { toast("지우지 못했어요: " + e.message); logErr("delete_own: " + e.message); }
  }
});
// 주석: 나무위키처럼 [1] 을 누르면 바로 옆에 작은 창으로 보여 준다. 다시 누르거나 다른 곳을 누르면 닫힘
if (PAGE === "wiki") document.addEventListener("click", (ev) => {
  const a = ev.target.closest("sup.fn a"), pop = $("#fnpop");
  if (!a) { if (!ev.target.closest("#fnpop")) pop.hidden = true; return; }
  ev.preventDefault();
  if (!pop.hidden && pop.dataset.for === a.id) { pop.hidden = true; return; }
  const src = document.getElementById(a.getAttribute("href").slice(1)).cloneNode(true);
  src.querySelector("a")?.remove();
  pop.innerHTML = `<span class="n">${esc(a.textContent)}</span>${src.innerHTML.trim()}`;
  pop.dataset.for = a.id; pop.hidden = false;
  const r = a.getBoundingClientRect(), w = pop.offsetWidth;
  pop.style.left = `${Math.max(8, Math.min(r.left + scrollX, scrollX + innerWidth - w - 8))}px`;
  pop.style.top = `${r.bottom + scrollY + 6}px`;
});
// ---------- 사진 줄: 휴대폰은 손가락으로 바로 밀리고, 데스크탑은 ‹ › 또는 마우스로 끌어서 ----------
function galEdge(g) {
  const w = g.parentElement;
  w.classList.toggle("s0", g.scrollLeft < 4);
  w.classList.toggle("s1", g.scrollLeft + g.clientWidth > g.scrollWidth - 4);
}
let gd = null, gdMoved = false;
if (PAGE === "wiki") {
  document.addEventListener("scroll", (e) => { if (e.target.classList?.contains("gal")) galEdge(e.target); }, true);
  document.addEventListener("click", (ev) => {
    const b = ev.target.closest(".gb");
    if (!b) return;
    const g = b.parentElement.querySelector(".gal");
    g.scrollBy({ left: (b.classList.contains("l") ? -1 : 1) * g.clientWidth * 0.8, behavior: "smooth" });
  });
  document.addEventListener("pointerdown", (e) => {
    gdMoved = false;
    const g = e.pointerType === "mouse" && e.button === 0 && e.target.closest(".gal");
    if (!g || g.scrollWidth <= g.clientWidth + 2) return;
    gd = { g, x: e.clientX, s: g.scrollLeft }; e.preventDefault();
  });
  document.addEventListener("pointermove", (e) => {
    if (!gd) return;
    const dx = e.clientX - gd.x;
    if (!gdMoved && Math.abs(dx) < 6) return;
    gdMoved = true; gd.g.classList.add("drag"); gd.g.scrollLeft = gd.s - dx;
  });
  document.addEventListener("pointerup", (e) => {
    if (!gd) return;
    const { g, x } = gd; gd = null;
    if (!gdMoved) return;
    const w = g.firstElementChild.offsetWidth + 8, k = g.scrollLeft / w; // 8 = 사진 사이 간격
    g.scrollTo({ left: (e.clientX < x ? Math.ceil(k) : Math.floor(k)) * w, behavior: "smooth" });
    setTimeout(() => g.classList.remove("drag"), 450);
  });
  // 끌고 난 뒤의 클릭은 사진 열기로 치지 않는다
  document.addEventListener("click", (e) => { if (gdMoved) { gdMoved = false; e.stopPropagation(); e.preventDefault(); } }, true);
}

// ---------- 크게 보기: 옆으로 밀거나 끌어서, 또는 ‹ › · 사진 왼쪽/오른쪽 · ←/→ 로 넘김. 문서의 사진 전체를 순서대로 ----------
const LB = { list: [], i: 0, moved: false };
function lbOpen(img) {
  const lb = $("#lb");
  if (!$(".lbx", lb)) lb.insertAdjacentHTML("beforeend", `<div class="lbn"></div><button type="button" class="lbx" aria-label="닫기">×</button><button type="button" class="lbp" aria-label="이전 사진">‹</button><button type="button" class="lbq" aria-label="다음 사진">›</button><div class="lbt"></div>`);
  LB.list = [...document.querySelectorAll("#main img[data-v]")];
  lb.hidden = false; document.body.style.overflow = "hidden"; $("#fnpop").hidden = true;
  lbShow(Math.max(0, LB.list.indexOf(img)), 0);
}
function lbShow(i, dir) {
  const lb = $("#lb"), im = $("img", lb), n = LB.list.length, p = LB.list[i];
  LB.i = i; im.src = p.dataset.v; $(".cap", lb).textContent = p.dataset.cap || "";
  // 사진 아래 글 내용, 그 아래 주석 (함께 읽기용, 12-26)
  const t = $(".lbt", lb), note = p.dataset.note || "", has = !!(p.dataset.body || note);
  t.textContent = p.dataset.body || "";
  if (note) { const f = document.createElement("div"); f.className = "lbf"; f.innerHTML = `<span class="n">[${esc(p.dataset.fn || "주")}]</span>`; f.append(note); t.append(f); }
  t.hidden = !has; t.scrollTop = 0; lb.classList.toggle("hast", has);
  $(".lbn", lb).textContent = n > 1 ? `${i + 1} / ${n}` : "";
  $(".lbp", lb).hidden = i === 0; $(".lbq", lb).hidden = i === n - 1;
  for (const j of [i - 1, i + 1]) if (LB.list[j]) new Image().src = LB.list[j].dataset.v; // 옆 사진 미리 받기
  if (dir && im.animate) im.animate([{ transform: `translateX(${dir * 60}px)`, opacity: 0.2 }, { transform: "none", opacity: 1 }], { duration: 200, easing: "ease-out" });
}
const lbGo = (d) => { if (LB.list[LB.i + d]) lbShow(LB.i + d, d); };
function lbClose() { const lb = $("#lb"); lb.hidden = true; $("img", lb).src = ""; document.body.style.overflow = ""; }
if (PAGE === "wiki") {
  const lb = $("#lb"), im = $("img", lb);
  im.draggable = false;
  let g = null; // 지금 누르고 있는 손가락/마우스
  lb.addEventListener("pointerdown", (e) => {
    LB.moved = false;
    if (e.target.closest("button, .lbt")) return; // 글은 위아래로 밀어 읽게 둔다
    if (g) { g = null; im.style.transform = ""; return; } // 두 손가락 = 확대, 넘기지 않음
    if (window.visualViewport && visualViewport.scale > 1.05) return;
    g = { id: e.pointerId, x: e.clientX, y: e.clientY, dx: 0, dy: 0 };
    im.style.transition = "none";
    if (e.pointerType === "mouse") e.preventDefault();
  });
  lb.addEventListener("pointermove", (e) => {
    if (!g || e.pointerId !== g.id) return;
    g.dx = e.clientX - g.x; g.dy = e.clientY - g.y;
    const edge = (g.dx > 0 && LB.i === 0) || (g.dx < 0 && LB.i === LB.list.length - 1); // 처음·끝에서는 조금만 끌림
    im.style.transform = `translateX(${edge ? g.dx / 4 : g.dx}px)`;
  });
  const end = (e) => {
    if (!g || e.pointerId !== g.id) return;
    const { dx, dy } = g; g = null;
    im.style.transition = "transform .18s ease-out"; im.style.transform = "";
    if (Math.abs(dx) > 8 || Math.abs(dy) > 8) LB.moved = true;
    if (e.type === "pointerup" && Math.abs(dx) > 50 && Math.abs(dx) > Math.abs(dy)) lbGo(dx < 0 ? 1 : -1);
  };
  lb.addEventListener("pointerup", end); lb.addEventListener("pointercancel", end);
  // 누르기: ‹ › ×, 사진 왼쪽 반 = 이전 · 오른쪽 반 = 다음, 바깥 = 닫기 (끈 뒤의 클릭은 무시)
  lb.addEventListener("click", (e) => {
    if (LB.moved || e.target.closest(".lbt")) return;
    const b = e.target.closest("button");
    if (b) return b.classList.contains("lbx") ? lbClose() : lbGo(b.classList.contains("lbp") ? -1 : 1);
    if (e.target === im) { const r = im.getBoundingClientRect(); return lbGo(e.clientX < r.left + r.width / 2 ? -1 : 1); }
    lbClose();
  });
  addEventListener("keydown", (e) => {
    if (e.key === "Escape") { if (!lb.hidden) lbClose(); $("#fnpop").hidden = true; }
    if (!lb.hidden && (e.key === "ArrowLeft" || e.key === "ArrowRight")) lbGo(e.key === "ArrowLeft" ? -1 : 1);
  });
}

function modal(title, html) {
  const m = $("#modal");
  m.innerHTML = `<div class="mbox"><div class="mhead">${esc(title)}<button class="x" type="button">×</button></div><div class="mbody">${html}</div></div>`;
  m.hidden = false; document.body.style.overflow = "hidden";
  const close = () => { m.hidden = true; m.innerHTML = ""; document.body.style.overflow = ""; };
  $(".x", m).onclick = close;
  return { m, close };
}

// ---------- 사진 처리 ----------
const isHeic = (f) => /heic|heif/i.test(f.type) || /\.(heic|heif)$/i.test(f.name);
function loadImg(blob) {
  return new Promise((res, rej) => {
    const u = URL.createObjectURL(blob), im = new Image();
    im.onload = () => { URL.revokeObjectURL(u); res(im); };
    im.onerror = () => { URL.revokeObjectURL(u); rej(new Error("decode")); };
    im.src = u;
  });
}
function loadScript(src) {
  return new Promise((res, rej) => { if (document.querySelector(`script[src="${src}"]`)) return res(); const s = document.createElement("script"); s.src = src; s.onload = res; s.onerror = () => rej(new Error("script")); document.head.appendChild(s); });
}
function scaled(src, L) {
  const W = src.naturalWidth || src.width, H = src.naturalHeight || src.height, s = Math.min(1, L / Math.max(W, H));
  const c = document.createElement("canvas"); c.width = Math.round(W * s); c.height = Math.round(H * s);
  const g = c.getContext("2d"); g.imageSmoothingQuality = "high"; g.drawImage(src, 0, 0, c.width, c.height);
  return c;
}
const toBlob = (c, q) => new Promise((res, rej) => c.toBlob((b) => (b ? res(b) : rej(new Error("toBlob"))), "image/jpeg", q));
async function prepare(file) {
  let im;
  try { im = await loadImg(file); } catch (e) {
    if (!isHeic(file)) throw new Error("이미지를 열 수 없어요");
    try {
      await loadScript("https://cdn.jsdelivr.net/npm/heic2any@0.0.4/dist/heic2any.min.js");
      const b = await window.heic2any({ blob: file, toType: "image/jpeg", quality: 0.92 });
      im = await loadImg(Array.isArray(b) ? b[0] : b);
    } catch (e2) {
      logErr("heic fallback: " + e2.message, { name: file.name, size: file.size });
      if (file.size > MAX_RAW) throw new Error("사진이 너무 커요(25MB 넘음)");
      return { o: file, ext: "heic", preview: false };
    }
  }
  const co = scaled(im, 2400), cv = scaled(co, 1200), ct = scaled(cv, 400);
  const [o, v, t] = await Promise.all([toBlob(co, 0.86), toBlob(cv, 0.8), toBlob(ct, 0.75)]);
  return { o, v, t, w: im.naturalWidth, h: im.naturalHeight, ext: "jpg", preview: true };
}
async function readDate(file) {
  try {
    const x = await window.exifr.parse(file, ["DateTimeOriginal", "CreateDate"]);
    const d = x && (x.DateTimeOriginal || x.CreateDate);
    if (d instanceof Date && !isNaN(d) && d.getFullYear() >= 1990 && d <= new Date()) return fmtTs(d);
  } catch (e) { /* 날짜 없음 */ }
  return null;
}
async function putRetry(url, blob, type) {
  let last;
  for (let i = 0; i < 3; i++) {
    try {
      const r = await fetch(url, { method: "PUT", headers: { "content-type": type, "x-upsert": "false" }, body: blob });
      if (r.ok) return;
      const txt = await r.text();
      if (r.status === 400 && /exists|Duplicate/i.test(txt)) return; // 앞 시도에서 이미 올라감
      last = new Error(`HTTP ${r.status} ${txt.slice(0, 120)}`);
    } catch (e) { last = e; }
    await new Promise((r) => setTimeout(r, 1200 * (i + 1)));
  }
  throw last;
}

// 사진 고르기 칸. 고르자마자 한 장씩 줄여 둔다(저장 누를 때 기다리지 않게). full(n) 이 글을 돌려주면 더 못 넣음
const dropHTML = `<div class="drop" id="drop">📷 사진을 여기로 끌어다 놓거나 <u>눌러서 고르세요</u><br><span class="hint">컴퓨터에서는 붙여넣기(Ctrl/Cmd+V)도 돼요</span><input type="file" id="fi" accept="image/*,.heic,.heif" multiple hidden></div>
    <div class="thumbs" id="ths"></div>`;
function photoPicker(m, msg, full, onChange = () => {}) {
  const items = [];
  let chain = Promise.resolve();
  const drawThumbs = () => {
    $("#ths", m).innerHTML = items.map((it, i) => `<div class="th"><div class="im" style="${it.url ? `background-image:url('${it.url}')` : ""}">${it.url ? "" : esc(it.file.name.split(".").pop().toUpperCase())}</div>
      <button type="button" class="rm" data-i="${i}">×</button><span class="d ${it.taken ? "auto" : ""}">${it.taken === undefined ? "날짜 읽는 중" : it.taken ? "📅 " + dotDate(it.taken) : "날짜 정보 없음"}</span></div>`).join("");
    $("#ths", m).querySelectorAll(".rm").forEach((b) => (b.onclick = () => { const it = items.splice(+b.dataset.i, 1)[0]; if (it.url) URL.revokeObjectURL(it.url); drawThumbs(); onChange(); }));
  };
  const add = async (files) => {
    for (const file of files) {
      if (!/^image\//.test(file.type) && !isHeic(file)) { msg(`${file.name}: 사진 파일만 올릴 수 있어요`, 1); continue; }
      const no = full(items.length); if (no) { msg(no, 1); break; }
      const safari = /^((?!chrome|crios|fxios|android|edg).)*safari/i.test(navigator.userAgent);
      const it = { file, taken: undefined, url: isHeic(file) && !safari ? null : URL.createObjectURL(file) };
      items.push(it); drawThumbs();
      it.ready = chain = chain.then(async () => { if (items.includes(it)) try { it.out = await prepare(file); } catch (e) { it.err = e; } });
      it.taken = await readDate(file); drawThumbs(); onChange();
    }
  };
  const fi = $("#fi", m), drop = $("#drop", m);
  drop.onclick = () => fi.click();
  fi.onchange = () => { add([...fi.files]); fi.value = ""; };
  drop.ondragover = (e) => { e.preventDefault(); drop.classList.add("over"); };
  drop.ondragleave = () => drop.classList.remove("over");
  drop.ondrop = (e) => { e.preventDefault(); drop.classList.remove("over"); add([...e.dataTransfer.files]); };
  m.onpaste = (e) => { const fs = [...(e.clipboardData?.files || [])]; if (fs.length) { e.preventDefault(); add(fs); } };
  return items;
}
// 줄인 사진이 다 준비될 때까지 기다림 (실패한 사진이 있으면 이름을 붙여 멈춤)
async function waitReady(items, msg, tick) {
  for (let i = 0; i < items.length; i++) {
    msg(`사진 준비 중 ${i + 1}/${items.length}`);
    await items[i].ready; const e = items[i].err;
    if (e) { logErr("prepare: " + e.message, { name: items[i].file.name, type: items[i].file.type, size: items[i].file.size }); throw new Error(`${items[i].file.name}: ${e.message}`); }
    tick();
  }
}
const photoMeta = (items) => items.map((x) => ({ ext: x.out.ext, preview: x.out.preview, w: x.out.w, h: x.out.h, bytes: x.file.size, name: x.file.name, taken_at: x.taken }));
// 서버가 준 주소로 세 장씩 동시에 올림. 못 올린 장 수를 돌려줌
async function sendPhotos(items, uploads, msg, tick) {
  let failed = 0, next = 0, sent = 0;
  msg(`올리는 중 0/${items.length} · 끝날 때까지 이 화면을 닫지 마세요`);
  const worker = async () => {
    while (next < uploads.length) {
      const u = uploads[next++], out = items[u.idx].out;
      try {
        await Promise.all(Object.keys(u.urls).map((k) => putRetry(u.urls[k], out[k], k === "o" && !out.preview ? (out.o.type || "image/heic") : "image/jpeg")));
      } catch (e) { failed++; logErr("upload: " + e.message, { idx: u.idx, name: items[u.idx].file.name }); }
      msg(`올리는 중 ${++sent}/${items.length} · 끝날 때까지 이 화면을 닫지 마세요`); tick();
    }
  };
  await Promise.all([worker(), worker(), worker()]);
  return failed;
}

// ---------- 제보 편집기 ----------
function openEditor(cat = "TMI") {
  const used = +(LS.getItem("mw_count") || 0);
  const draft = JSON.parse(LS.getItem("mw_draft") || "{}");
  const yNow = new Date().getFullYear();
  const { m, close } = modal(`${st.data.profile?.title || "문서"} (편집)`, `<form id="ef">
    <label class="f">이름</label><input type="text" name="author" maxlength="30" value="${esc(LS.getItem("mw_name") || "")}" placeholder="실명 또는 다들 아는 이름">
    <label class="f">어디에 넣을까요?</label><div class="cats">${Object.keys(CATS).map((c) => `<label class="${c === cat ? "on" : ""}"><input type="radio" name="cat" value="${c}" ${c === cat ? "checked" : ""}>${c}</label>`).join("")}</div>
    <label class="f">내용</label><textarea name="body" rows="6" maxlength="3000" placeholder="${esc(CATS[cat].ph)}">${esc(draft.body || "")}</textarea><div class="cnt"><span id="bc">0</span>/3000</div>
    <label class="f">주석 <span class="hint">(선택 · 채우면 글 끝에 [1]처럼 주석으로 달려요)</span></label><input type="text" name="note" maxlength="500" placeholder="예) 2024 여름수련회 때 / 덧붙이고 싶은 설명">
    <label class="f">사진 <span class="hint">(한 번에 ${MAX_PER_ENTRY}장, 한 사람 ${MAX_PER_PERSON}장까지 · 지금까지 ${used}장)</span></label>
    ${dropHTML}
    <label class="f">언제 일인가요?</label><select name="year"><option value="">선택</option><option value="0">잘 모르겠어요</option>${Array.from({ length: yNow - 2020 }, (_, i) => yNow - i).map((y) => `<option value="${y}">${y}년</option>`).join("")}</select>
    <div class="hint" id="yh">사진에 촬영 날짜가 있으면 자동으로 채워지고, 시간순으로 정리돼요.</div>
    <div class="prog" hidden><i></i></div>
    <div class="mact"><span class="msg" id="em"></span><button type="button" class="btn gray" id="ec">취소</button><button class="btn" id="es">저장</button></div>
  </form>`);
  const f = $("#ef", m);
  const ta = f.body, bc = $("#bc", m);
  const upd = () => { bc.textContent = ta.value.length; LS.setItem("mw_draft", JSON.stringify({ body: ta.value })); };
  ta.oninput = upd; upd();
  f.querySelectorAll(".cats input").forEach((r) => (r.onchange = () => {
    f.querySelectorAll(".cats label").forEach((l) => l.classList.toggle("on", l.contains(f.querySelector(".cats input:checked"))));
    ta.placeholder = CATS[r.value].ph;
  }));
  $("#ec", m).onclick = close;
  const msg = (t, err) => { const e = $("#em", m); e.textContent = t; e.className = "msg" + (err ? " err" : ""); };
  const autoYear = () => {
    const ds = items.map((x) => x.taken).filter(Boolean).sort();
    if (ds.length && ![...f.year.options].some((o) => o.value === ds[0].slice(0, 4))) f.year.add(new Option(ds[0].slice(0, 4) + "년", ds[0].slice(0, 4)));
    if (ds.length) { f.year.value = ds[0].slice(0, 4); $("#yh", m).textContent = `사진 날짜로 채웠어요 (${dotDate(ds[0])}). 다르면 바꿔 주세요.`; }
  };
  const items = photoPicker(m, msg, (n) => (n >= MAX_PER_ENTRY ? `한 번에 ${MAX_PER_ENTRY}장까지예요. 나머지는 한 번 더 저장해 주세요.`
    : used + n >= MAX_PER_PERSON ? `한 사람 ${MAX_PER_PERSON}장까지예요.` : ""), autoYear);

  f.onsubmit = async (ev) => {
    ev.preventDefault();
    const author = f.author.value.trim(), body = ta.value.trim(), category = f.cat.value;
    if (!author) return msg("이름을 적어 주세요", 1);
    if (!body && !items.length) return msg("내용을 쓰거나 사진을 넣어 주세요", 1);
    if (items.some((x) => x.taken === undefined)) return msg("사진 날짜를 읽는 중이에요. 잠시 뒤 다시 눌러 주세요", 1);
    if (category === "추억" && f.year.value === "") return msg("언제 일인지 연도를 골라 주세요 (모르면 '잘 모르겠어요')", 1);
    LS.setItem("mw_name", author);
    const btns = [$("#es", m), $("#ec", m)]; btns.forEach((b) => (b.disabled = true));
    const stay = (e) => { e.preventDefault(); e.returnValue = ""; }; addEventListener("beforeunload", stay);
    const bar = $(".prog", m), fill = $(".prog i", m); bar.hidden = !items.length;
    const steps = items.length * 2 + 1; let done = 0; const tick = () => (fill.style.width = `${(++done / steps) * 100}%`);
    try {
      await waitReady(items, msg, tick);
      const dates = items.map((x) => x.taken).filter(Boolean).sort();
      const year = f.year.value === "" || f.year.value === "0" ? null : +f.year.value;
      const r = await api("create_entry", { author, category, body, note: f.note.value.trim(), year, taken_at: dates[0] || null,
        photos: photoMeta(items) });
      const failed = await sendPhotos(items, r.uploads, msg, tick);
      const fin = await api("finish_entry", { entry_id: r.entry_id }); tick();
      LS.setItem("mw_count", String(used + fin.uploaded));
      LS.removeItem("mw_draft");
      items.forEach((x) => x.url && URL.revokeObjectURL(x.url));
      removeEventListener("beforeunload", stay);
      close();
      toast(failed || fin.missing ? `저장했어요. 사진 ${fin.missing}장은 올라가지 않았어요. 다시 시도해 주세요.` : "저장했어요. 고마워요!", 4000);
      load("e-" + r.entry_id);
    } catch (e) {
      msg("저장하지 못했어요: " + e.message, 1); logErr("submit: " + e.message, { n: items.length, category });
      btns.forEach((b) => (b.disabled = false)); removeEventListener("beforeunload", stay);
    }
  };
}

// ---------- 롤링페이퍼 (letter/): 편지만 받는다. 다른 사람 편지는 보이지 않고, 보내면 감사 인사로 끝 ----------
async function letterPage() {
  if (!st.key) return gate();
  let d;
  try { d = await api("ping"); } catch (e) {
    if (e.status === 401) { LS.removeItem("mw_key"); st.key = null; return gate("코드가 맞지 않아요. 받은 링크를 다시 눌러 주세요."); }
    $("#main").innerHTML = `<div class="box"><p class="err">불러오지 못했어요 (${esc(e.message)})</p><button class="btn" id="re">다시 시도</button></div>`;
    $("#re").onclick = letterPage; logErr("ping: " + e.message); return;
  }
  const to = `${d.name} ${d.role}님`.trim();
  if (!d.open) { $("#main").innerHTML = `<div class="box lp end"><div class="big">💌</div><h2>롤링페이퍼가 마감되었어요</h2><p>함께해 주셔서 감사합니다!</p></div>`; return; }
  const dl = new Date(d.deadline - 1);
  $("#main").innerHTML = `<form class="box lp mbody" id="lf">
    <h1>✉ ${esc(to)}께 롤링페이퍼</h1>
    <p class="hint">편지는 목사님께만 전달되고, 다른 사람은 볼 수 없어요. 목사님께는 비밀! <b>${dl.getMonth() + 1}/${dl.getDate()}(${"일월화수목금토"[dl.getDay()]})까지</b></p>
    <label class="f">보내는 사람</label><input type="text" name="author" maxlength="30" value="${esc(LS.getItem("mw_name") || "")}" placeholder="이름">
    <label class="f">편지</label><textarea name="body" rows="12" maxlength="5000" placeholder="목사님께 하고 싶은 말을 자유롭게 적어 주세요.">${esc(LS.getItem("mw_letter") || "")}</textarea><div class="cnt"><span id="lc">0</span>/5000</div>
    <label class="f">사진 <span class="hint">(넣고 싶을 때만, ${MAX_PER_ENTRY}장까지)</span></label>
    ${dropHTML}
    <div class="prog" hidden><i></i></div>
    <p class="msg" id="lm"></p><button class="btn go" id="ls">전달하기</button>
  </form>`;
  const m = $("#lf"), f = m, lc = $("#lc", m);
  const upd = () => { lc.textContent = f.body.value.length; LS.setItem("mw_letter", f.body.value); }; f.body.oninput = upd; upd();
  const msg = (t, err) => { const e = $("#lm", m); e.textContent = t; e.className = "msg" + (err ? " err" : ""); };
  const items = photoPicker(m, msg, (n) => (n >= MAX_PER_ENTRY ? `사진은 ${MAX_PER_ENTRY}장까지예요.` : ""));
  f.onsubmit = async (ev) => {
    ev.preventDefault();
    const author = f.author.value.trim(), body = f.body.value.trim();
    if (!author) return msg("보내는 사람 이름을 적어 주세요", 1);
    if (!body) return msg("편지를 적어 주세요", 1);
    if (items.some((x) => x.taken === undefined)) return msg("사진을 읽는 중이에요. 잠시 뒤 다시 눌러 주세요", 1);
    $("#ls", m).disabled = true;
    const stay = (e) => { e.preventDefault(); e.returnValue = ""; }; addEventListener("beforeunload", stay);
    const bar = $(".prog", m), fill = $(".prog i", m); bar.hidden = !items.length;
    const steps = items.length * 2 + 1; let done = 0; const tick = () => (fill.style.width = `${(++done / steps) * 100}%`);
    try {
      await waitReady(items, msg, tick);
      msg("보내는 중…");
      const r = await api("create_letter", { author, body, photos: photoMeta(items) });
      let missing = 0;
      if (items.length) { await sendPhotos(items, r.uploads, msg, tick); missing = (await api("finish_letter", { letter_id: r.letter_id })).missing; }
      LS.setItem("mw_name", author); LS.removeItem("mw_letter");
      items.forEach((x) => x.url && URL.revokeObjectURL(x.url));
      removeEventListener("beforeunload", stay);
      $("#main").innerHTML = `<div class="box lp end"><div class="big">💌</div><h2>감사합니다!</h2>
        <p>${esc(author)}님의 편지가 잘 전달됐어요.<br>목사님께는 끝까지 비밀로 해 주세요 🤫</p>
        ${missing ? `<p class="err">사진 ${missing}장은 올라가지 않았어요. 편지는 전달됐어요.</p>` : ""}</div>`;
      scrollTo(0, 0);
    } catch (e) {
      msg("보내지 못했어요: " + e.message, 1); logErr("letter: " + e.message, { n: items.length });
      $("#ls", m).disabled = false; removeEventListener("beforeunload", stay);
    }
  };
}

boot();
