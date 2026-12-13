"use strict";
// 관리 화면: 전체 제보(숨김 포함)·편지 본문과 사진·오류 기록 보기, 숨기기·삭제·대표 사진, 전체 내려받기(ZIP)
const API = "https://mjnvpbcztpdgttwhfhya.supabase.co/functions/v1/wiki";
const $ = (s, r = document) => r.querySelector(s);
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
let PW = sessionStorage.getItem("mw_admin") || "", D = null;

async function api(action, body = {}) {
  const r = await fetch(API, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ action, admin: PW, ...body }) });
  const d = await r.json().catch(() => ({}));
  if (!r.ok) { const e = new Error(d.error || "HTTP " + r.status); e.status = r.status; throw e; }
  return d;
}
function toast(t) { const el = $("#toast"); el.textContent = t; el.hidden = false; setTimeout(() => (el.hidden = true), 2500); }
function login(msg = "") {
  $("#main").innerHTML = `<div class="gate"><h2 style="margin:0">관리자</h2><form id="lf"><input id="pw" type="password" placeholder="관리자 비밀번호"><button class="btn" style="width:100%">들어가기</button></form><p class="err">${esc(msg)}</p></div>`;
  $("#lf").onsubmit = (e) => { e.preventDefault(); PW = $("#pw").value; sessionStorage.setItem("mw_admin", PW); load(); };
}
async function load() {
  if (!PW) return login();
  try { D = await api("list"); render(); } catch (e) {
    if (e.status === 401) { sessionStorage.removeItem("mw_admin"); PW = ""; return login("비밀번호가 맞지 않아요"); }
    $("#main").innerHTML = `<div class="box err">불러오지 못했어요: ${esc(e.message)}</div>`;
  }
}
const p2 = (n) => String(n).padStart(2, "0");
// timestamptz(올린 때)는 한국 시각으로, timestamp(촬영 시각)는 그대로
const day = (s) => {
  if (!s) return "";
  if (/[zZ]|[+-]\d\d:?\d\d$/.test(String(s))) { const d = new Date(s); return `${d.getFullYear()}-${p2(d.getMonth() + 1)}-${p2(d.getDate())} ${p2(d.getHours())}:${p2(d.getMinutes())}`; }
  return String(s).slice(0, 16).replace("T", " ");
};
function render() {
  const es = D.entries, ph = es.flatMap((e) => e.photos), mb = ph.reduce((a, p) => a + (p.bytes || 0), 0) / 1e6;
  $("#main").innerHTML = `
  <div class="adm"><h2>요약</h2><div class="kpi"><div>제보 <b>${es.length}</b></div><div>사진 <b>${ph.length}</b></div><div>원본 합계 <b>${mb.toFixed(0)}</b>MB</div>
    <div>편지 <b>${D.letters.length}</b></div><div>오류 기록 <b>${(D.errors || []).length}</b></div><div>${D.open ? "제보 받는 중" : "마감됨"}</div></div>
    <p><button class="btn" id="zip">전체 내려받기 (ZIP)</button> <button class="btn gray" id="rf">새로고침</button> <span id="zs" class="hint"></span></p></div>
  <div class="adm"><h2>제보</h2><table class="t"><tr><th>올린 때</th><th>이름</th><th>분류</th><th>연도·촬영</th><th>내용</th><th>사진</th><th></th></tr>
    ${es.slice().reverse().map((e) => `<tr class="${e.hidden ? "hid" : ""}"><td>${day(e.created_at)}</td><td>${esc(e.author)}</td><td>${e.category}${e.status === "pending" ? "<br><span class=err>업로드 미완</span>" : ""}</td>
      <td>${e.year || ""}${e.taken_at ? "<br>" + day(e.taken_at) : ""}</td><td style="max-width:320px;white-space:pre-wrap">${esc(e.body)}${e.note ? `\n<span class="hint">주석: ${esc(e.note)}</span>` : ""}</td>
      <td><div class="mini">${e.photos.map((p) => `<div>${p.t ? `<img src="${esc(p.t)}" data-v="${esc(p.v)}" class="${p.id === D.profile_photo_id ? "pf" : ""}">` : `<a href="${esc(p.o)}">원본(${esc(p.ext)})</a>`}<a data-pf="${p.id}">대표</a></div>`).join("")}</div></td>
      <td><button class="btn gray sm" data-hide="${e.id}" data-h="${e.hidden ? "" : "1"}">${e.hidden ? "보이기" : "숨기기"}</button><br><button class="btn gray sm" data-del="${e.id}">삭제</button></td></tr>`).join("")}</table></div>
  <div class="adm"><h2>편지 (${D.letters.length})</h2>${D.letters.map((l) => `<div class="lt" style="background:${esc(l.color || "#fff3b0")}"><b>${esc(l.author)}</b> <span class="hint">${day(l.created_at)}</span> <button class="btn gray sm" data-dl="${l.id}">삭제</button>\n${esc(l.body)}${l.photos.length ? `<div class="mini">${l.photos.map((p) => `<div>${p.t ? `<img src="${esc(p.t)}" data-v="${esc(p.v)}">` : `<a href="${esc(p.o)}">원본(${esc(p.ext)})</a>`}</div>`).join("")}</div>` : ""}</div>`).join("") || '<p class="empty">아직 없어요</p>'}</div>
  <div class="adm"><h2>오류 기록 (최근 200)</h2><table class="t"><tr><th>때</th><th>내용</th><th>기기</th></tr>${(D.errors || []).map((x) => `<tr><td>${day(x.created_at)}</td><td>${esc(x.msg)}<br><span class="hint">${esc(JSON.stringify(x.ctx))}</span></td><td class="hint">${esc(x.ua)}</td></tr>`).join("")}</table></div>`;
  $("#rf").onclick = load;
  $("#zip").onclick = zipAll;
}
document.addEventListener("click", async (ev) => {
  const t = ev.target.closest("[data-hide],[data-del],[data-dl],[data-pf],img[data-v]");
  if (!t) return;
  if (t.dataset.v) { $("#lb img").src = t.dataset.v; $("#lb").hidden = false; return; }
  const sure = () => { if (t.dataset.sure) return true; t.dataset.sure = "1"; t.textContent = "정말?"; return false; };
  try {
    if (t.dataset.hide) await api("hide", { id: t.dataset.hide, hidden: !!t.dataset.h });
    else if (t.dataset.del) { if (!sure()) return; await api("delete_entry", { id: t.dataset.del }); }
    else if (t.dataset.dl) { if (!sure()) return; await api("delete_letter", { id: t.dataset.dl }); }
    else if (t.dataset.pf) await api("set_profile_photo", { photo_id: t.dataset.pf });
    toast("반영했어요"); load();
  } catch (e) { toast("실패: " + e.message); }
});
$("#lb").onclick = () => ($("#lb").hidden = true);

async function zipAll() {
  const z = new JSZip(), es = D.entries, safe = (s) => String(s).replace(/[\\/:*?"<>|\s]+/g, "_").slice(0, 30);
  const rows = [["올린때", "이름", "분류", "연도", "촬영", "내용", "주석", "사진파일", "숨김"]];
  let n = 0, tot = es.reduce((a, e) => a + e.photos.length, 0) + D.letters.reduce((a, l) => a + l.photos.length, 0);
  for (const e of es) {
    const files = [];
    for (const [i, p] of e.photos.entries()) {
      const y = (p.taken_at || "").slice(0, 4) || e.year || "연도미상";
      const when = p.taken_at ? p.taken_at.replace(/[-: ]/g, "").slice(0, 14) : "날짜없음";
      const name = `photos/${y}/${when}_${safe(e.author)}_${p.id.slice(0, 8)}_${i + 1}.${p.ext || "jpg"}`;
      $("#zs").textContent = `사진 받는 중 ${++n}/${tot}`;
      const r = await fetch(p.o); z.file(name, await r.blob()); files.push(name);
    }
    rows.push([day(e.created_at), e.author, e.category, e.year || "", day(e.taken_at), e.body, e.note || "", files.join(" "), e.hidden ? "숨김" : ""]);
  }
  const csv = rows.map((r) => r.map((c) => `"${String(c ?? "").replace(/"/g, '""')}"`).join(",")).join("\r\n");
  z.file("제보목록.csv", "﻿" + csv);
  const lfiles = {};
  for (const l of D.letters) for (const [i, p] of l.photos.entries()) {
    const name = `letters/${safe(l.author)}_${l.id.slice(0, 8)}_${i + 1}.${p.ext || "jpg"}`;
    $("#zs").textContent = `사진 받는 중 ${++n}/${tot}`;
    const r = await fetch(p.o); z.file(name, await r.blob()); (lfiles[l.id] ??= []).push(name);
  }
  z.file("편지.txt", D.letters.map((l) => `■ ${l.author} (${day(l.created_at)})\n${l.body}\n${lfiles[l.id] ? `[사진] ${lfiles[l.id].join(" ")}\n` : ""}`).join("\n"));
  $("#zs").textContent = "ZIP 만드는 중…";
  const blob = await z.generateAsync({ type: "blob" });
  const a = document.createElement("a"); a.href = URL.createObjectURL(blob); a.download = `영환위키_${new Date().toISOString().slice(0, 10)}.zip`; a.click();
  $("#zs").textContent = `완료 (${(blob.size / 1e6).toFixed(0)}MB)`;
}
load();
