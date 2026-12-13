"""API 점검: python3 tools/test_api.py  (비밀값은 .secrets.local.txt 에서 읽음, 만든 시험 글은 끝에 지움)"""
import json, os, io, urllib.request, urllib.error
from PIL import Image
D = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
S = dict(l.strip().split("=", 1) for l in open(os.path.join(D, ".secrets.local.txt")) if "=" in l)
URL = "https://mjnvpbcztpdgttwhfhya.supabase.co/functions/v1/wiki"
def call(**b):
    r = urllib.request.Request(URL, json.dumps(b).encode(), {"content-type": "application/json"})
    try:
        with urllib.request.urlopen(r, timeout=60) as x: return x.status, json.loads(x.read())
    except urllib.error.HTTPError as e: return e.code, json.loads(e.read() or b"{}")
def put(url, data):
    r = urllib.request.Request(url, data, {"content-type": "image/jpeg", "x-upsert": "false"}, method="PUT")
    with urllib.request.urlopen(r, timeout=60) as x: return x.status
def jpg(w, h, c):
    b = io.BytesIO(); Image.new("RGB", (w, h), c).save(b, "JPEG"); return b.getvalue()
K, A, res = S["VIEW_KEY"], S["ADMIN_PASSWORD"], []
def check(name, cond, extra=""): res.append(bool(cond)); print(("OK  " if cond else "FAIL"), name, extra)
s, d = call(action="list", key="wrong"); check("틀린 키 거절", s == 401, s)
s, d = call(action="list", key=K, client_id="c1"); check("목록", s == 200 and bool(d["profile"]["title"]), (s, d.get("open")))
s, d = call(action="create_entry", key=K, client_id="c1", author="시험", category="TMI", body="시험 TMI", note="시험 주석"); check("글만 올리기", s == 200, s)
e1 = d.get("entry_id")
s, d = call(action="create_entry", key=K, client_id="c1", author="시험", category="추억", body="사진 시험", year=2023,
            taken_at="2023-05-21 10:00:00", photos=[{"ext": "jpg", "w": 2400, "h": 1800, "bytes": 1, "name": "a.jpg", "taken_at": "2023-05-21 10:00:00"}])
check("사진 글 만들기", s == 200 and len(d["uploads"]) == 1 and set(d["uploads"][0]["urls"]) == {"o", "v", "t"}, s)
e2 = d["entry_id"]
st = [put(u, jpg(*{"o": (2400, 1800), "v": (1200, 900), "t": (400, 300)}[k], "teal")) for k, u in d["uploads"][0]["urls"].items()]
check("서명 URL 로 PUT", all(x == 200 for x in st), st)
s, d = call(action="finish_entry", key=K, entry_id=e2); check("마무리", s == 200 and d["uploaded"] == 1 and d["missing"] == 0, d)
s, d = call(action="list", key=K, client_id="c1")
mine = [e for e in d["entries"] if e["id"] in (e1, e2)]
check("목록에 둘 다", len(mine) == 2 and all(e["mine"] for e in mine), len(mine))
check("주석 저장", next(e for e in mine if e["id"] == e1)["note"] == "시험 주석" and next(e for e in mine if e["id"] == e2)["note"] is None)
p = next(e for e in mine if e["id"] == e2)["photos"][0]
check("일반 사용자에겐 원본 URL 없음", p["o"] is None and p["t"] and p["v"])
with urllib.request.urlopen(p["t"], timeout=30) as x: check("미리보기 내려받기", x.status == 200 and len(x.read()) > 500)
s, d = call(action="delete_own", key=K, client_id="other", id=e1); check("남의 글 삭제 거절", s == 403, s)
s, d = call(action="ping", key=K); check("롤링페이퍼 ping", s == 200 and d["name"] and "open" in d, (s, d.get("open")))
s, d = call(action="create_letter", key=K, client_id="c1", author="시험", body="비밀 편지 본문",
            photos=[{"ext": "jpg", "w": 1200, "h": 900, "bytes": 1, "name": "l.jpg"}])
check("사진 편지 만들기", s == 200 and len(d["uploads"]) == 1 and set(d["uploads"][0]["urls"]) == {"o", "v", "t"}, s)
l1 = d["letter_id"]
st = [put(u, jpg(*{"o": (1200, 900), "v": (1200, 900), "t": (400, 300)}[k], "pink")) for k, u in d["uploads"][0]["urls"].items()]
s, d = call(action="finish_letter", key=K, letter_id=l1); check("편지 사진 마무리", s == 200 and d["uploaded"] == 1 and d["missing"] == 0, d)
s, d = call(action="create_letter", key=K, client_id="c1", author="시험", body="비밀 편지 본문"); check("글만 편지", s == 200 and d["uploads"] == [], s)
s, d = call(action="list", key=K); check("편지는 참여자에게 하나도 안 보냄", d["letters"] == [])
s, d = call(action="log", msg="test log", ctx={"a": 1}); check("오류 기록", s == 200)
s, d = call(action="list", admin="wrong"); check("틀린 관리자 거절", s == 401, s)
s, d = call(action="list", admin=A); check("관리자 목록(편지 본문·오류·원본)", s == 200 and any(l.get("body") == "비밀 편지 본문" for l in d["letters"])
      and d["errors"] and next(e for e in d["entries"] if e["id"] == e2)["photos"][0]["o"], s)
lp = next(l for l in d["letters"] if l["id"] == l1)["photos"]
check("관리자에게 편지 사진(원본 포함)", len(lp) == 1 and lp[0]["o"] and lp[0]["t"])
for l in d["letters"]:
    if l["body"] == "비밀 편지 본문": call(action="delete_letter", admin=A, id=l["id"])
for eid in (e1,): s, _ = call(action="delete_own", key=K, client_id="c1", id=eid); check("내 글 삭제", s == 200, s)
call(action="delete_entry", admin=A, id=e2)
s, d = call(action="list", admin=A); check("시험 글·편지 정리됨", not [e for e in d["entries"] if e["id"] in (e1, e2)] and not [l for l in d["letters"] if l.get("body") == "비밀 편지 본문"])
print(f"결과: {sum(res)}/{len(res)} 통과")
