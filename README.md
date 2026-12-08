# memory-wiki

링크를 받은 사람끼리 사진·TMI·편지를 모으는 위키 모양 페이지.

- 화면: `index.html` + `app.js` + `style.css` (GitHub Pages), 관리: `admin.html`
- 서버: Supabase Edge Function `supabase/functions/wiki` (모든 DB·저장소 접근은 이 함수만, 표에는 공개 정책 없음)
- 입장 코드·관리자 비밀번호는 DB 에 bcrypt 로만 저장. 원문은 저장소 밖(`.secrets.local.txt`, git 제외)
- 점검: `python3 tools/test_api.py`
