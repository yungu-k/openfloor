// design2 — 관제판(§5-7·§5-8) 실측 검수기.
// 불변식 23: 빨강을 낼 수 있는지 확인 안 한 검사의 초록은 무정보다.
// --selftest 는 각 검사를 반대로 몰아(통과는 깨고, 실패는 고쳐) 뒤집히는지 본다.
const { chromium } = require("playwright");
const { saveShot } = require("./shotkit.cjs");
const URL = "http://localhost:8788/office.html";

function installAudit(){
  // 오너 블록 변이 공용 — ownerHtml() 산출물을 DOM 으로 고쳐 다시 문자열로 돌린다.
  // 변이는 페이지 문맥에서 돌기 때문에 여기(addInitScript)에 심어야 보인다.
  window.__patchOwner = function(fn){
    const o = ownerHtml;
    ownerHtml = () => {
      const d = new DOMParser().parseFromString('<div id=w>' + o() + '</div>', 'text/html').getElementById('w');
      fn(d); return d.innerHTML;
    };
  };
  // 변이가 **검사와 같은 보드**를 찾게 한다 — 경로가 갈리면 변이가 무효가 된다(C9 원형)
  window.__teamBoard = function(){
    const aside = document.querySelector('aside');
    let H; try { H = t('ui.teamNow'); } catch (e) { H = '지금 팀 활동'; }
    let b = null;
    for (const h of aside.querySelectorAll('h3')) if (h.textContent.includes(H)) b = h.nextElementSibling;
    return b;
  };
  window.__audit = function(){
    const cs = el => el ? getComputedStyle(el) : null;
    const r = el => { const b = el.getBoundingClientRect(); return {x:+b.x.toFixed(1), y:+b.y.toFixed(1), w:+b.width.toFixed(1), h:+b.height.toFixed(1)}; };
    const rgb = h => { h = h.replace('#',''); return 'rgb(' + [0,2,4].map(i => parseInt(h.substr(i,2),16)).join(', ') + ')'; };
    const tok = n => { const v = cs(document.documentElement).getPropertyValue(n).trim();
      // 🔴 riverview(2026-11-06) 판엔 옛 토큰(--text·--sub·--ink…)이 없다 — 빈 값끼리 비교하면 조용히 틀린 판정이 난다(QA N5). 멈춘다
      if (!v) throw new Error("audit-board: 토큰 " + n + " 이 없다 — 옛 2비트 판 전용 검수기(riverview 에선 대상 잃음, ui-v1 §8)");
      return v; };
    const aside = document.querySelector('aside');
    const out = [];
    // ⚠ ok 를 **boolean 으로 강제**한다. `a || (b && c)` 꼴은 실패 때 `false` 가 아니라
    //   `''`·`undefined` 를 낸다. 그러면 자기시험의 `now.ok === want` 가 거짓이 되어
    //   **뒤집혔는데도 「고착」으로 찍힌다**(C17 이 실제로 그랬다).
    const add = (id, spec, measured, ok) => out.push({id, spec, measured, ok: !!ok});

    // 화면 언어가 바뀌면 한글 리터럴 검출은 조용히 0건이 된다(planner i18n §3-b). 사전을 쓴다.
    const T = (k, fb) => { try { return t(k); } catch (e) { return fb; } };
    const TF = (k, v, fb) => { try { return tf(k, v); } catch (e) { return fb; } };
    let board = null;
    const H_ACT = T('ui.teamNow', '지금 팀 활동');
    for (const h of aside.querySelectorAll('h3')) if (h.textContent.includes(H_ACT)) board = h.nextElementSibling;
    if (!board){ add('C0','「지금 팀 활동」 보드 존재','없음',false); return out; }

    const rows = [...board.querySelectorAll('.brow')].map(el => {
      const bk = el.querySelector('.bk'), bn = el.querySelector('.bn');
      const whos = [...el.querySelectorAll('.who')];
      return {el, bk, bn, whos, more: el.querySelector('.more'),
              label: bk ? bk.textContent.trim() : '', n: whos.length, bkR: bk ? r(bk) : null};
    });
    const row0 = rows[0];

    if (row0){
      const cols = cs(row0.el).gridTemplateColumns.split(' ').map(parseFloat);
      const w = r(board).w;
      add('C1', '라벨 열 minmax(92px, 34%)',
          '라벨열 ' + cols[0] + 'px = 보드폭 ' + w + 'px 의 ' + (cols[0]/w*100).toFixed(1) + '%',
          cols.length === 2 && cols[0] >= 91.5 && cols[0] <= w * 0.34 + 0.5);
      add('C2', '.brow column-gap 12px', cs(row0.el).columnGap, cs(row0.el).columnGap === '12px');
      add('C3', '.brow row-gap 8px', cs(row0.el).rowGap, cs(row0.el).rowGap === '8px');
      const b = cs(row0.bn);
      add('C4', '이름 사이 12px / 줄 사이 4px / wrap', b.columnGap + ' / ' + b.rowGap + ' / ' + b.flexWrap,
          b.columnGap === '12px' && b.rowGap === '4px' && b.flexWrap === 'wrap');
      const k = cs(row0.bk);
      add('C5', '라벨 12px/700 --text', k.fontSize + ' ' + k.fontWeight + ' ' + k.color,
          k.fontSize === '12px' && k.fontWeight === '700' && k.color === rgb(tok('--text')));
      add('C6', '이름 12px --sub', b.fontSize + ' ' + b.color,
          b.fontSize === '12px' && b.color === rgb(tok('--sub')));
      const i = row0.el.querySelector('.bn i');
      if (i){ const ir = r(i);
        add('C7', '색점 7px + 이름 간격 4px', ir.w + 'x' + ir.h + ', mr ' + cs(i).marginRight,
            ir.w === 7 && ir.h === 7 && cs(i).marginRight === '4px'); }
    }

    const intr = [];
    for (const row of rows) for (const q of row.whos)
      if (row.bkR && r(q).x < row.bkR.x + row.bkR.w - 0.5) intr.push(row.label + '/' + q.textContent.trim());
    add('C8', '이름 줄바꿈은 이름 열 안에서만 (라벨 열 침범 금지)',
        intr.length ? intr.join(', ') : '침범 0 (검사한 이름 ' + rows.reduce((a,x)=>a+x.n,0) + '개)', intr.length === 0);

    const over = rows.filter(x => x.n > 5);
    add('C9', '행당 표시 5명 상한 + 초과분 +n 칩',
        rows.map(x => x.label + ':' + x.n + (x.more ? x.more.textContent.trim() : '')).join(' | '),
        over.length === 0);

    // 사전에서 뽑는다 — 라벨을 ko 리터럴로 박으면 en 화면에서 조용히 틀린 판정이 난다
    const REST = [T('status.idle', '쉬는 중'), T('status.offline', '퇴근'), '쉬는 중', '퇴근'];
    let ordOk = true, lastAct = 1e9, seenRest = false;
    for (const x of rows){
      if (REST.includes(x.label)) seenRest = true;
      else { if (seenRest) ordOk = false; if (x.n > lastAct) ordOk = false; lastAct = x.n; }
    }
    add('C10', '활동 행 인원 내림차순 → 쉬는 중·퇴근 맨 아래',
        rows.map(x => x.label + '(' + x.n + ')').join(' > '), ordOk);

    // 「그 외 n명」은 접힘 행이라 이름이 0인 게 정상이다 — 여기서 빼지 않으면 검사가 거짓 빨강을 낸다
    // 🔴 옛 판은 `TF(…,{n:7}).split('7')[0]` 로 접두사를 뽑았다. 화면이 en 이면
    //    「7 more」→ split 결과가 **빈 문자열**이라 `^(…|)` 가 **모든 라벨과 일치**해서
    //    C11 이 **어떤 행도 못 보게** 됐다. 자기시험에서 「변이 무효」로 잡혔다.
    //    ⇒ 사전 **템플릿**에서 만든다. `{n}` 자리만 `\d+` 로 바꾸고 나머지는 이스케이프한다.
    const esc_ = x => x.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const FOLD_TPL = T('ui.restPeople', '그 외 {n}명');
    const FOLD = new RegExp('^' + esc_(FOLD_TPL).replace(/\\\{n\\\}|\{n\}/g, '\\d+') + '$');
    const zero = rows.filter(x => x.n === 0 && !FOLD.test(x.label)).map(x => x.label || '(빈 라벨)');
    add('C11', '활동 0명 행은 렌더하지 않는다', zero.length ? zero.join(', ') : '0명 행 0개', zero.length === 0);

    const asideTxt = aside.innerText;   // 페이지의 사전 함수 t() 를 가리면 안 된다
    // 폴백 어휘가 「참인 최소치」인지 사전에서 직접 본다 — 표시 문자열 검색은 언어를 타고,
    // 표본에 폴백 항목이 없으면 조용히 통과한다
    const fbWord = T('act.other', '?');
    // ⚠ 이 판정은 **어휘 목록**이라 언어에 묶인다. 사전에 언어가 하나 더 붙으면
    //   그 언어에서는 **아무것도 안 걸러 놓고 초록**이 된다(C11 이 그 실물이었다).
    //   ⇒ **미루는 동안 조용히 멀지 않게** 못 쟀음을 박는다(design §13 의 lang 가드와 같은 자리).
    const LANG_OK = ['ko', 'en'];
    const curLang = (typeof LANG === 'string' ? LANG : (document.documentElement.lang || '?'));
    add('C12', '폴백 어휘가 범주·행위를 주장하지 않는다',
        LANG_OK.includes(curLang) ? 'act.other = ' + fbWord
          : '🔴 못 쟀다 — 「' + curLang + '」 어휘 목록이 없다(ko·en 만 있다)',
        LANG_OK.includes(curLang) && !/기타|관찰|other work|observ/i.test(fbWord));

    const tl = [...aside.querySelectorAll('.tl')].pop();
    const es = tl ? [...tl.querySelectorAll('.e')] : [];
    add('C13', '활동 흐름 최근 6건', es.length + '건', es.length <= 6);
    if (es.length){
      const ts = cs(es[0].querySelector('time'));
      add('C14', '시각 11px tabular-nums --sub + 이름 굵게',
          ts.fontSize + ' ' + ts.fontVariantNumeric + ' ' + ts.color + ', bold ' + es.every(e => e.querySelector('p b')),
          ts.fontSize === '11px' && ts.fontVariantNumeric === 'tabular-nums' && ts.color === rgb(tok('--sub')) && es.every(e => e.querySelector('p b')));
      // 색점은 「누구」를 나르는 정체성 채널이다(불변식 2). 보드 행과 같은 역할색이어야 한다.
      const probe = document.createElement('span');
      probe.style.display = 'none'; document.body.appendChild(probe);
      const expect = name => { try { probe.style.background = colorOf(name); } catch(e) { return null; }
                               return cs(probe).backgroundColor; };
      const mism = [];
      for (const e of es){
        const nm = e.querySelector('p b') ? e.querySelector('p b').textContent.trim() : null;
        const got = e.querySelector('.n') ? cs(e.querySelector('.n')).backgroundColor : null;
        const want = nm ? expect(nm) : null;
        if (want && got !== want) mism.push(nm + ' ' + got + '≠' + want);
      }
      probe.remove();
      add('C15', '피드 색점 = 그 사람의 역할색 (정체성 채널)',
          mism.length ? mism.length + '/' + es.length + '건 불일치: ' + mism[0] : es.length + '건 전부 일치',
          mism.length === 0);
    }

    // 🔴 C34 표본 가드 — 재는 대상이 **실제로 있었나.** 보드가 비면 C8·C9·C10·C11 이
    //   전부 「위반 0」으로 초록을 낸다. **빈 집합의 집계가 통과 방향**이라 그렇다.
    //   C0 은 보드 **존재**만 본다 — 있는데 비어 있는 경우를 못 막는다.
    const pop = { 행: rows.length, 이름: rows.reduce((a,x)=>a+x.n,0), 피드: es.length };
    const empty = Object.entries(pop).filter(([, v]) => v === 0).map(([k]) => k);
    add('C34', '표본 — 잰 대상이 0이 아니다',
        Object.entries(pop).map(([k,v]) => k+' '+v).join(' · ') +
        (empty.length ? '  🔴 ' + empty.join('·') + ' 가 0 — 이 판의 초록은 무정보다' : ''),
        empty.length === 0);

    const hints = [...aside.querySelectorAll('.hint')].map(e => e.textContent.trim());
    add('C16', '빈 상태 문구 하나만', hints.length ? hints.join(' / ') : '빈 문구 0 (표본에 데이터 있음)', hints.length <= 1);

    const FOLD_TXT = TF('ui.restPeople', { n: 7 }, '그 외 7명').split('7');
    add('C17', '행 8개 상한 + 초과분 접힘 행', rows.length + '행',
        rows.length <= 8 || (FOLD_TXT[0] && asideTxt.includes(FOLD_TXT[0].trim())));

    const OWN_T = T('ui.owner.title', '내가 볼 것');
    add('C18', '오너 확인 블록 상주(§5-9)', asideTxt.includes(OWN_T) ? '있음' : '없음', asideTxt.includes(OWN_T));

    // ── 오너 확인 보드 (panel-spec §2) ──────────────────────────────
    // 표본이 안 밟는 조항은 ownerHtml() 에 직접 입력을 먹여 본다(라이브 2건으로는 상한·낡음이 안 걸린다)
    const parse = html => new DOMParser().parseFromString('<div id=w>' + html + '</div>', 'text/html').getElementById('w');
    const iso = h => new Date(Date.now() - h * 3600000).toISOString();
    let render = null;
    try {
      render = (items, kind) => { const save = ownerState;
        ownerState = { kind: kind || (items.length ? 'items' : 'empty'), items };
        const h = ownerHtml(); ownerState = save; return parse(h); };
      render([], 'empty');
    } catch (e) { render = null; add('C19', 'ownerHtml() 접근', '실패: ' + e.message, false); }

    if (render){
      // 🔴 C35 겨냥 가드 — **재는 상자가 정확히 하나인가** (dev `aacc5b7` 방식).
      //   선택자를 좁히는 것만으론 부족하다: 같은 꼴의 상자가 하나 더 생기면
      //   `querySelector` 는 **첫 번째를 조용히** 읽고 검사는 초록인 채로 엉뚱한 곳을 본다.
      //   실제로 `.owner` 가 확인 보드와 인테이크 둘을 잡고 있었다(C33 이 인테이크 행까지 셌다).
      //   ⇒ 좁힌 뒤 **수를 단언한다.** 둘이 되면 **시끄럽게 깨진다.**
      const owns = aside.querySelectorAll('.owner:not(.intake)');
      add('C35', '확인 보드 상자가 정확히 1개 (겨냥 가드)',
          owns.length + '개' + (owns.length === 1 ? '' : ' 🔴 아래 오너 검사들이 어느 상자를 본 것인지 알 수 없다'),
          owns.length === 1);
      const own = owns[0] || null;
      add('C19', '블록 상주 — 관제판 최상단 sticky', own ? cs(own).position + ' top ' + cs(own).top : '블록 없음',
          !!own && cs(own).position === 'sticky' && cs(own).top === '0px');

      // C20 정렬 — planner 확정: updated 오래된 순(at 아니다). at 은 「N일째 대기」로 병기
      const items = [
        {id:'a', kind:'decision', title:'가', by:'PM', at: iso(72), updated: iso(1)},
        {id:'b', kind:'decision', title:'나', by:'PM', at: iso(2),  updated: iso(48)},
      ];
      const d = render(items);
      const order = [...d.querySelectorAll('.otitle')].map(e => e.textContent.trim()[0]);
      add('C20', '정렬 = updated 오래된 순', '입력 가(updated 1h)·나(updated 48h) → 표시 ' + order.join(','),
          order[0] === '나');

      // C21 at 은 「N일째 대기」로 병기 — 오너가 볼 숫자는 답을 안 한 기간이다
      const d2 = render([{id:'c', kind:'decision', title:'다', by:'PM', at: iso(72), updated: iso(1)}]);
      const WAIT3 = TF('ui.owner.waitDays', { n: 3 }, '3일째 대기');
      add('C21', '대기 기간(at 기준) 병기', d2.textContent.replace(/\s+/g,' ').trim().slice(0, 60),
          d2.textContent.includes(WAIT3));

      // C22 낡음 강조는 updated 기준 — at 만 오래된 것은 「정당하게 오래된 것」이라 안 띄운다
      const d3 = render([
        {id:'d', kind:'decision', title:'라', by:'PM', at: iso(72), updated: iso(1)},   // 팀이 방금 확인
        {id:'e', kind:'decision', title:'마', by:'PM', at: iso(72), updated: iso(72)},  // 아무도 안 만졌다
      ]);
      const olds = [...d3.querySelectorAll('.oage.old, .old')].length;
      add('C22', '낡음 강조 = updated 24h 초과만', '강조 ' + olds + '개 (기대 1 — updated 72h 항목만)', olds === 1);

      // 🔴 C23 [반전 2026-09-15] — **접히면 안 된다.** 「그 외 n건」은 「여기 더 있다」는
      //   약속인데 이 보드는 §2-5 로 hover·클릭이 없어 **펼칠 수단이 없다** ⇒ 거짓말이다.
      //   그리고 여기 실린 건 **오너가 아직 답 안 한 일**이라 「끝난 일은 접되 약속을 안 한다」도
      //   해당 없다. (QA L10 · design 905cb57 — 인테이크에만 걸고 내 보드엔 안 걸었던 것)
      //   ⚠ 규칙을 지우지 않고 **뒤집어 둔다** — 지우면 접힘이 돌아와도 못 잡는다.
      const many = []; for (let i = 0; i < 20; i++) many.push({id:'m'+i, kind:'decision', title:'항목'+i, by:'PM', at: iso(i+1), updated: iso(i+1)});
      const d4 = render(many);
      add('C23', '접지 않는다 — 20건이면 20행, 「그 외 n건」 없음',
          d4.querySelectorAll('.oitem').length + '행, 접힘줄 ' + (d4.querySelector('.omore') ? '있음 🔴' : '없음'),
          d4.querySelectorAll('.oitem').length === 20 && !d4.querySelector('.omore'));

      // 🔴 C32·C33 [반전 2026-09-15] — 접힘이 없어져 옛 주어(「남기는 5행」·「6건」)가 사라졌다.
      //   **지우지 않고 뒤집는다**(design D17 교훈) — 지우면 접힘이 돌아와도 못 잡는다.
      //   C32 는 정렬을 **접힘 한도와 무관하게 전수로** 잰다. C33 은 **전량 표시**의 파수꾼이다.
      const twenty = []; for (let i = 0; i < 20; i++)
        twenty.push({id:'s'+i, kind:'decision', title:'항'+i, by:'PM', at: iso(20-i), updated: iso(20-i)});
      const d7 = render(twenty);
      const shown7 = [...d7.querySelectorAll('.otitle')].map(e => e.textContent.trim());
      const wantOld = twenty.map((_, i) => '항' + i);   // updated 오래된 순 = 항0(20h) … 항19(1h)
      const ordBad = wantOld.findIndex((w, i) => shown7[i] !== w);
      add('C32', '정렬 = updated 오래된 순 (전수, 20건)',
          shown7.length + '행' + (ordBad < 0 ? ' 순서 일치' : ' 🔴 ' + (ordBad+1) + '번째부터 어긋남: ' +
            shown7.slice(ordBad, ordBad+3).join(',') + ' (기대 ' + wantOld.slice(ordBad, ordBad+3).join(',') + ')'),
          shown7.length === 20 && ordBad < 0);

      // C33 라이브 전량 — 정본에 있는 건수가 화면에 다 떠 있나. 🔴 이게 실측 결함이었다:
      //   정본 9건인데 화면 5건이라 **오너가 답해야 할 4건이 도달 불가능**했다.
      // ⚠ 인테이크 블록이 `class="intake owner"` 라 `.owner .oitem` 은 **둘 다 잡는다.**
      //   재는 자리를 확인 보드로 좁힌다(오늘 ③ 「변이·검사가 다른 자리를 본다」의 검사 판).
      const liveN = (ownerState && ownerState.items) ? ownerState.items.length : -1;
      const liveShown = aside.querySelectorAll('.owner:not(.intake) .oitem').length;
      add('C33', '라이브 전량 표시 — 정본 건수 = 화면 행수',
          liveN < 0 ? 'ownerState 없음(BROKEN)' : '정본 ' + liveN + '건 / 화면 ' + liveShown + '행' +
            (liveN !== liveShown ? ' 🔴 ' + (liveN - liveShown) + '건이 화면에 없다' : ''),
          liveN >= 0 && liveN === liveShown);

      // C25 긴 제목 — 자르되 「잘림」이 보여야 한다(불변식 26·28). 46자까지 두 줄, 69자 초과는 잘림 표시 + id
      const longTitle = '가'.repeat(80);
      const d5 = render([{id:'long-1', kind:'decision', title: longTitle, by:'PM', at: iso(2), updated: iso(2)}]);
      const shown = (d5.querySelector('.otitle') || {textContent:''}).textContent;
      // ⚠ 판정문도 한글 리터럴을 쓰면 안 된다(변이만의 문제가 아니다 — design 지적).
      //   화면이 en 이면 「잘림」이 아니라 「truncated」라 **판정이 먼저 깨진다.** 사전을 쓴다.
      const TRUNC = T('ui.owner.trunc', '… 잘림');
      const hasTrunc = d5.textContent.includes(TRUNC) || /…|\.\.\./.test(d5.textContent);
      add('C25', '80자 제목 — 잘림 표식 또는 id 노출', '표시 ' + shown.length + '자, 잘림표식 ' +
          (hasTrunc ? '있음' : '없음') + ', id ' + (d5.textContent.includes('long-1') ? '있음' : '없음'),
          hasTrunc || d5.textContent.includes('long-1'));

      // C26 0건은 블록이 사라지고 하단 한 줄로 — 0→1 은 정도가 아니라 종류다
      const d6 = render([], 'empty');
      add('C26', '0건이면 블록 자체가 없다', d6.textContent.trim() ? '블록 남음: ' + d6.textContent.trim().slice(0,30) : '블록 없음',
          d6.textContent.trim() === '' && asideTxt.includes(T('ui.owner.empty', '확인 대기 없음')) === (aside.querySelector('.owner') === null));

      // 🔴 C27 [재정의 2026-09-15] — **「첫 화면 안」은 달성 불가능한 기준이었다.**
      //   실측: 확인 보드 718px + 인테이크 417px = **1135px > 화면 1000px**. 다른 블록이
      //   0px 이어도 둘이 안 들어간다. **순서를 바꿔도 안 된다** — 누군가는 반드시 아래다.
      //   ⇒ 기준을 둘로 가른다:
      //     ① **순서** — 「사람이 해야 할 일」이 「지금 벌어지는 일」보다 위다
      //     ② **잘림 단서**(C36) — 아래에 더 있다는 것이 첫 화면에서 보이나
      //   접힘과 스크롤은 다르다: **스크롤에는 손잡이가 있다**(페이지 스크롤바). 실측
      //   `overflow-y: visible` · `scrollHeight 1968 > 1000` — 도달 가능하다.
      const ORD = ['.owner:not(.intake)', '.intake', '.board'];
      const pos = ORD.map(sel => { const el = aside.querySelector(sel);
        return el ? +el.getBoundingClientRect().y.toFixed(0) : null; });
      const ordOK = pos.every(v => v !== null) && pos[0] < pos[1] && pos[1] < pos[2];
      add('C27', '순서 — 확인 보드 → 인테이크 → 보는 블록',
          ORD.map((k, i) => k + ' y=' + pos[i]).join(' · ') +
          (ordOK ? '' : ' 🔴 순서가 규격과 다르다'),
          ordOK);

      // 🔴 C36 잘림 단서 — 첫 화면 **경계에 걸친 블록**이 있어야 「아래에 더 있다」가 보인다.
      //   블록이 경계에서 딱 끝나면 화면이 **완결로 보여** 사람이 안 내린다.
      //   넘치지 않으면 해당 없음(N/A 는 초록으로 세지 않는다 — 측정에 그대로 적는다).
      const vh = window.innerHeight, docH = document.documentElement.scrollHeight;
      if (docH <= vh + 1){
        add('C36', '잘림 단서 — 경계에 걸친 블록이 있다', '넘치지 않는다(해당 없음) ' + docH + '/' + vh, true);
      } else {
        const cut = [...aside.querySelectorAll('.owner, .board, .tl')].filter(el => {
          const r = el.getBoundingClientRect(); return r.y < vh && r.y + r.height > vh; });
        add('C36', '잘림 단서 — 경계에 걸친 블록이 있다',
            '문서 ' + docH + 'px / 화면 ' + vh + 'px · 경계에 걸친 블록 ' + cut.length + '개' +
            (cut.length ? ' (' + cut[0].className + ')' : ' 🔴 경계에서 딱 끝난다 — 완결로 보인다'),
            cut.length > 0);
      }

      // C24 읽기 전용 — 누를 수 있어 보이면 안 된다(쓰기 경로가 없다)
      if (own){
        const clickable = [...own.querySelectorAll('*')].filter(e =>
          cs(e).cursor === 'pointer' || e.tagName === 'BUTTON' || e.tagName === 'A' || e.tagName === 'INPUT' || e.onclick);
        add('C24', '읽기 전용 — 클릭 가능 요소 0', clickable.length ? clickable.length + '개: ' + clickable[0].tagName : '0개', clickable.length === 0);
      }
    }
    // ── 폴백 표식 (panel-spec §4-1) ────────────────────────────────
    // 지금 라이브는 en·ko 둘 다 누락 0 이라 표식이 없는 게 정상이다.
    // 그래서 상태를 주입해 판정한다 — 「0이라 통과」는 통과가 아니다(불변식 23).
    const head = document.querySelector('header');
    const fbEl = () => head ? head.querySelector('.namefb') : null;
    const st = window.__state;
    if (st && st.room_names){
      const need = (typeof LANG !== 'undefined' ? LANG : (document.documentElement.lang || 'ko'));
      const missNow = Object.entries(st.room_names)
        .filter(([, r]) => r.form === 'object' && !(r.names || {})[need]).map(([k]) => k);
      // 규격이 요구하는 것은 「자리를 안 차지한다」이지 DOM 부재가 아니다 — hidden 도 만족한다.
      // 다만 「비어 있는데 자리만 차지한다」는 잡아야 하므로 실제 렌더 여부로 잰다.
      const fbVis = () => { const e = fbEl();
        return !!e && cs(e).display !== 'none' && e.offsetParent !== null && e.textContent.trim() !== ''; };
      add('C29', '누락 0 이면 표식이 자리를 차지하지 않는다',
          '누락 ' + missNow.length + '개, 요소 ' + (fbEl() ? (fbVis() ? '보임' : '숨김(hidden)') : '없음'),
          missNow.length > 0 || !fbVis());

      // 주입 — 객체 2개(현재 언어 없음) + 문자열 1개. 문자열은 세면 안 된다
      const save = JSON.parse(JSON.stringify(st.room_names));
      const other = need === 'ko' ? 'en' : 'ko';
      const inject = n => { const o = {};
        for (let i = 0; i < n; i++) o['주입방' + i] = { form:'object', name_lang: other, names: { [other]: 'X' + i } };
        o["문자열방"] = { form:"string" };
        st.room_names = o; window.render(st); };
      try {
        inject(2);
        const txt2 = (fbEl() || {textContent:''}).textContent;
        add('C30', '주입 2개 — 이름 나열, 문자열 방 제외',
            fbEl() ? txt2 : '요소 없음',
            !!fbEl() && txt2.includes('주입방0') && txt2.includes('주입방1') && !txt2.includes('문자열방'));
        inject(5);
        const txt5 = (fbEl() || {textContent:''}).textContent;
        add('C31', '주입 5개 — 개수만, 이름 나열 없음',
            fbEl() ? txt5 : '요소 없음',
            !!fbEl() && /5/.test(txt5) && !txt5.includes('주입방0'));
      } finally { st.room_names = save; window.render(st); }
    }

    return out;
  };
}

// 자기시험 변형의 **출처**를 적는다 — 대조군이 「실제로 밟은 결함」인지 「내가 구성한 것」인지
// 보이지 않으면, 다음 사람이 구성물을 실측으로 읽는다. 상상한 결함으로 만든 대조군은
// 고의 결함에서도 통과하는 일이 생긴다(2026-09-10 축약 규칙 자기시험에서 8/8 통과가 났다).
//   (실측) C2·C4 간격 · C12 폴백 「기타 작업」 잠복 · C15 피드 색점 회색 고정 ·
//          C16 빈 문구 둘 나란히 · C18 오너 블록 미구현 · C9 검사가 다른 보드를 보고 있었다
//   (구성) C1·C3·C5·C6·C7·C8·C10·C11·C13·C14·C17·C19~C32 — 조건이 바뀌면 날 수 있는 형태를
//          내가 만든 것이다. 실제로 밟으면 그때 (실측) 으로 옮긴다
//   (실측) C11 접힘 라벨 정규식이 en 에서 **모든 라벨과 일치**해 검사가 눈을 잃었다 ·
//          C17 판정이 boolean 이 아니라 `''` 를 내서 자기시험이 뒤집힘을 못 봤다 ·
//          C28 정본 경로를 검사에 한 번 더 적어 둬서 정본이 움직이자 조용히 빨강 ·
//          C33 6건 접힘 — 라이브 ownerHtml() 이 slice(0,5) 라 6건에서 5행 + 「그 외 1건」을
//          낸다. 접힘줄이 자기도 한 줄을 먹어 **높이는 같고 정보만 준다**(panel-spec §7-3-7)
//
// 🔴 변이가 고착하는 두 원인 — 둘 다 실제로 밟았다:
//   ① 한글 리터럴 치환: 화면 언어가 en 이면 아무것도 안 바뀐다. C23 이 그래서
//      **PASS → PASS 로 고착**해 있었다(검사 자체는 사전을 쓰는데 변이만 리터럴이었다).
//      ⇒ 오너 블록 변이는 전부 `__patchOwner` 로 **DOM 을 고친다**
//   ② want:true(고치는 변이): 결함이 고쳐지면 기준선이 PASS 가 되어 **영영 못 뒤집는다**
//      (`before.ok !== want` 가 거짓). ⇒ 고쳐진 검사는 **깨는 변이로 바꾼다**
//      — C20·C21·C22·C25 를 그렇게 옮겼다. **C33 도 dev 가 고치자마자(6c945a8) 같이 죽었다**
//      — 예고한 지 한 시간 만에 실제로 났다. ⇒ **want:true 는 남기지 않는다.**
//   ③ 변이가 **재는 자리와 다른 자리**를 친다: C11 이 `.board` 마지막을 쳤는데 검사는
//      「지금 팀 활동」 보드를 본다(C9 원형). ⇒ 변이도 **검사와 같은 경로로** 보드를 찾는다
//   ④ 검사가 **DOM 이 아니라 사전을 읽는다**: C12 는 `t('act.other')` 를 본다.
//      DOM 을 아무리 고쳐도 안 바뀐다 ⇒ **사전을 덮는 변이**를 쓴다
//
// 🔴 `--selftest` 는 「변이 무효」를 따로 세고 **exitCode 2** 를 낸다.
//    무효는 고착과 다르다 — 고착은 「변이는 먹혔는데 검사가 못 본다」, 무효는
//    **「변이가 아예 안 먹혔다」**라 고칠 곳이 다르다. `--prove-guard` 로 그 감시가
//    빨강을 내는지 증명한다(C23 변이를 no-op 으로 바꿔 무효 1건이 나와야 한다).
const MUT = {
  C2: {want:false, f:()=>document.querySelectorAll('.brow').forEach(e=>e.style.columnGap='4px')},
  C4: {want:false, f:()=>document.querySelectorAll('.bn').forEach(e=>e.style.columnGap='0px')},
  C15:{want:false, f:()=>document.querySelectorAll('aside .tl .e .n').forEach(e=>e.style.background='#9aa0aa')},
  C18:{want:false, f:()=>document.querySelectorAll('aside .owner:not(.intake)').forEach(e=>e.remove())},
  C1: {want:false, f:()=>document.querySelectorAll('.brow').forEach(e=>e.style.gridTemplateColumns='60px 1fr')},
  C3: {want:false, f:()=>document.querySelectorAll('.brow').forEach(e=>e.style.rowGap='20px')},
  C5: {want:false, f:()=>document.querySelectorAll('.bk').forEach(e=>e.style.fontWeight='400')},
  C6: {want:false, f:()=>document.querySelectorAll('.bn').forEach(e=>e.style.fontSize='14px')},
  C7: {want:false, f:()=>document.querySelectorAll('.bn i').forEach(e=>{e.style.width='11px';e.style.height='11px';})},
  C8: {want:false, f:()=>document.querySelectorAll('.brow').forEach(e=>e.style.display='block')},
  C9: {want:false, f:()=>{const bn=[...document.querySelectorAll('aside .board')].pop().querySelector('.brow .bn');
        for(let i=0;i<6;i++){const s=document.createElement('span');s.className='who';s.textContent='pad'+i;bn.appendChild(s);}}},
  C10:{want:false, f:()=>{const b=[...document.querySelectorAll('aside .board')].pop();
        b.prepend(b.querySelector('.brow:last-child'));}},
  // ⚠ 검사와 **같은 경로**로 보드를 찾는다. `.board` 마지막을 치면 검사가 보는 보드가 아니라
  //   다른 보드를 쳐서 변이가 무효가 된다(C9 원형 — 실제로 그 상태였다).
  C11:{want:false, f:()=>{const b=window.__teamBoard();
        const d=document.createElement('div');d.className='brow';
        d.innerHTML='<span class="bk">빈행</span><span class="bn"></span>';b.appendChild(d);}},
  // ⚠ C12 는 DOM 이 아니라 **사전**을 읽는다(`t('act.other')`). DOM 을 고치면 무효다.
  //   그리고 `t` 는 `const` 라 `window.t = …` 로도 못 덮는다(전역 렉시컬 바인딩이 가린다).
  //   ⇒ **사전 객체 `LEX` 를 직접 고친다.**
  C12:{want:false, f:()=>{ LEX[LANG]['act.other'] = '기타 작업'; }},
  C13:{want:false, f:()=>{const tl=[...document.querySelectorAll('aside .tl')].pop();
        for(let i=0;i<3;i++) tl.appendChild(tl.firstElementChild.cloneNode(true));}},
  C14:{want:false, f:()=>document.querySelectorAll('.tl .e time').forEach(e=>e.style.fontSize='13px')},
  // C34 는 보드를 비워 본다 — 비면 다른 검사들이 초록인 채로 이것만 빨강이어야 한다
  C34:{want:false, f:()=>{ const b=window.__teamBoard(); if(b) b.innerHTML=''; }},
  // C35 같은 꼴 상자를 하나 더 만든다 — 좁힌 선택자로도 둘이 되면 겨냥이 깨진다
  C35:{want:false, f:()=>{ const o=document.querySelector('aside .owner:not(.intake)');
        if(o) o.parentNode.insertBefore(o.cloneNode(true), o); }},
  C16:{want:false, f:()=>{const a=document.querySelector('aside');
        for(let i=0;i<2;i++){const d=document.createElement('div');d.className='hint';d.textContent='빈 문구'+i;a.appendChild(d);}}},
  C17:{want:false, f:()=>{const b=[...document.querySelectorAll('aside .board')].pop();
        for(let i=0;i<6;i++) b.appendChild(b.firstElementChild.cloneNode(true));}},
  C29:{want:false, f:()=>{ const h=document.querySelector('header'); let e=h.querySelector('.namefb');
        if(!e){ e=document.createElement('span'); e.className='namefb'; h.appendChild(e); }
        e.hidden=false; e.textContent='표식이 남았다'; }},
  C19:{want:false, f:()=>document.querySelectorAll('.owner:not(.intake)').forEach(e=>e.style.position='static')},
  // ⚠ 오너 블록 변이는 **DOM 으로** 건다. 한글 리터럴로 치환하면 화면 언어가 en 일 때
  //   조용히 아무것도 안 바뀌어 **검사가 초록으로 고착**한다(C23 이 실제로 그랬다).
  //   그리고 **want:true(고치는 변이)는 결함이 고쳐지는 순간 영영 못 뒤집힌다** —
  //   기준선이 이미 PASS 라 `before.ok !== want` 가 거짓이다. 전부 **깨는 변이**로 바꾼다.
  C20:{want:false, f:()=>{ __patchOwner(d => { const w=d.querySelector('.owner');
        [...d.querySelectorAll('.oitem')].reverse().forEach(e => w.appendChild(e)); }); }},
  C21:{want:false, f:()=>{ __patchOwner(d => d.querySelectorAll('.oage').forEach(e => e.remove())); }},
  C22:{want:false, f:()=>{ __patchOwner(d => d.querySelectorAll('.oage').forEach(e => e.classList.add('old'))); }},
  C23:{want:false, f:()=>{ __patchOwner(d => d.querySelectorAll('.omore').forEach(e => e.remove())); }},
  // C32 정렬을 전수로 잰다 — localeCompare 를 뒤집어 최신 순이 되게 한다
  C32:{want:false, f:()=>{ const lc = String.prototype.localeCompare;
        String.prototype.localeCompare = function(o){ return -lc.call(this, o); }; }},
  // dev 가 6c945a8 로 고쳤다 ⇒ 고치는 변이는 죽었다. **깨는 변이로 옮긴다** —
  // 6건짜리 마지막 행을 떼고 「그 외 1건」을 붙여 옛 동작(무익한 접힘)을 재현한다.
  // C33 라이브 전량 — 행 하나를 지워 「정본 = 화면」이 깨지는지 본다
  C33:{want:false, f:()=>{ const it = document.querySelector('.owner:not(.intake) .oitem'); if (it) it.remove(); }},
  C25:{want:false, f:()=>{ __patchOwner(d => d.querySelectorAll('.otitle').forEach(e => {
        e.textContent = e.textContent.slice(0, 69); })); }},
  C24:{want:false, f:()=>document.querySelectorAll('.owner:not(.intake) .oitem').forEach(e=>e.style.cursor='pointer')},
  C26:{want:false, f:()=>{ ownerHtml = () => '<div class="owner">비었는데 남았다</div>'; }},
  // C27 순서를 뒤집는다 — 인테이크를 확인 보드 앞으로
  C27:{want:false, f:()=>{ const i=document.querySelector('aside .intake'),
        o=document.querySelector('aside .owner:not(.intake)');
        if(i&&o) o.parentNode.insertBefore(i, o); }},
  // C36 경계에 딱 맞춰 끊는다 — 걸친 블록이 없으면 화면이 완결로 보인다
  C36:{want:false, f:()=>{ const vh=window.innerHeight;
        for (const el of document.querySelectorAll('aside .owner, aside .board, aside .tl')){
          const r=el.getBoundingClientRect();
          if (r.y < vh && r.y + r.height > vh) el.style.height = Math.max(0, vh - r.y - 20) + 'px';
          else if (r.y >= vh) el.style.display = 'none'; } }},
};

(async () => {
  const selftest = process.argv.includes("--selftest");
  const br = await chromium.launch({ channel: "msedge", headless: true }).catch(() => chromium.launch({ headless: true }));
  const p = await br.newPage({ viewport: { width: 1440, height: 1000 }, deviceScaleFactor: 2 });
  await p.addInitScript(installAudit);
  await p.goto(URL, { waitUntil: "networkidle" });
  await p.waitForTimeout(3000);

  // C28 — 화면이 읽는 파일이 정본과 같은가. 복사본이면 「지웠는데 안 사라진 항목」이 그대로 산다
  const fs = require("fs");
  let c28 = { ok:false, measured:"확인 실패" };
  try {
    // ⚠ 정본 경로를 **여기에 한 번 더 적으면** 정본이 움직일 때 검사가 조용히 빨강이 된다.
    //   실제로 났다 — `docs/pending-owner.json` → `config/pending-owner.local.json` (dev 가 알려 줌).
    //   collector.py:2003 의 결정 규칙을 그대로 따른다: env 우선, 없으면 config/.
    //   ⚠ env 가 걸려 있으면 이 검사는 **그 경로를 못 본다** — 그때는 BROKEN 으로 말한다.
    const envSrc = process.env.OPENFLOOR_OWNER_FILE;
    const canonPath = envSrc || "C:/dev/ai-team-office/config/pending-owner.local.json";
    if (!fs.existsSync(canonPath)) throw new Error("정본 없음: " + canonPath + " — 경로가 움직였다(BROKEN)");
    const canon = JSON.parse(fs.readFileSync(canonPath, "utf8")).items || [];
    const servedTxt = await (await p.request.get("http://localhost:8788/out/pending-owner.json")).text();
    const served = JSON.parse(servedTxt).items || [];
    const ids = x => x.map(i => i.id).sort().join(",");
    const same = ids(canon) === ids(served) &&
      canon.every(c => { const v = served.find(x => x.id === c.id); return v && v.title === c.title && v.updated === c.updated; });
    c28 = { ok: same, measured: "정본(" + canonPath + ") " + canon.length + "건 [" + ids(canon) +
            "] / 화면 " + served.length + "건 [" + ids(served) + "]" };
  } catch (e) { c28.measured = "확인 실패: " + e.message; }

  const base = await p.evaluate(() => window.__audit());
  base.push({ id:"C28", spec:"화면이 읽는 파일 = 정본(collector.py 와 같은 규칙으로 찾는다)", measured:c28.measured, ok:c28.ok });
  // 🔴 **무엇으로 쟀는지 찍는다.** 2026-09-11: 저장소 루트에 playwright 1.63.0 이 깔리자
  //    `NODE_PATH` 보다 **cwd 위쪽의 node_modules 가 먼저 잡혀** 같은 명령이 조용히 다른
  //    엔진으로 돌았다(dev 가 짚었다). 렌더·타이밍 실측값은 엔진 판에 묶인다 ⇒
  //    **수에는 HEAD 뿐 아니라 엔진 판도 붙인다.**
  const { execSync } = require("child_process");
  let head = "?"; try { head = execSync("git -C C:/dev/ai-team-office rev-parse --short HEAD").toString().trim(); } catch (e) {}
  let dirty = ""; try { dirty = execSync("git -C C:/dev/ai-team-office status --porcelain").toString().trim() ? " +더티" : ""; } catch (e) {}
  console.log("판: playwright " + require("playwright/package.json").version +
              " (" + require.resolve("playwright") + ")  ·  HEAD " + head + dirty +
              "  ·  " + new Date().toISOString());
  console.log("=== 기준선 (라이브 표본) ===");
  for (const c of base) console.log((c.ok ? "PASS " : "FAIL ") + c.id + "  " + c.spec + "\n        측정: " + c.measured);

  const dead = [];
  if (selftest){
    console.log("\n=== 자기시험 — 검사가 뒤집히는가 (불변식 23) ===");
    // --prove-guard: C23 변이를 **아무 일도 안 하는 것**으로 바꿔 「무효」 감시가 빨강을 내는지 본다.
    // 감시 자체가 빨강을 못 내면 이 단계가 또 하나의 침묵이 된다(design).
    if (process.argv.includes("--prove-guard")) MUT.C23 = { want:false, f:()=>{ /* no-op */ } };
    for (const [id, m] of Object.entries(MUT)){
      await p.goto(URL, { waitUntil: "networkidle" });
      await p.waitForTimeout(2200);
      await p.evaluate(m.f);
      const now = (await p.evaluate(() => window.__audit())).find(c => c.id === id);
      const before = base.find(c => c.id === id);
      const flipped = now && before && now.ok === m.want && before.ok !== m.want;
      // 🔴 변이가 **재는 값을 안 바꿨으면** 그 결과는 초록이든 빨강이든 무정보다 (design 제안).
      //   C23 이 정확히 그랬다 — 한글 리터럴 치환이 en 화면에서 아무 일도 안 했다.
      //   「고착」과 갈라서 찍는다: 고착은 「변이는 먹혔는데 검사가 못 본다」이고
      //   무효는 **「변이가 아예 안 먹혔다」**라 고칠 곳이 다르다.
      const inert = now && before && now.ok === before.ok && now.measured === before.measured;
      if (inert) dead.push(id);
      const mark = flipped ? "뒤집힘 " : (inert ? "🔴무효  " : "고착?  ");
      console.log(mark + id + ": " + (before ? (before.ok?"PASS":"FAIL") : "?") +
                  " → " + (now ? (now.ok?"PASS":"FAIL") : "검사없음") + " (기대 " + (m.want?"PASS":"FAIL") + ")  측정: " + (now ? now.measured : "-"));
    }
    // 무효는 **세어서 말한다.** 줄로만 찍으면 「n/n 뒤집힘」을 말할 때 조용히 빠진다.
    console.log("\n변이 무효 " + dead.length + "건" + (dead.length ? ": " + dead.join(", ") +
      "  🔴 이 검사들은 빨강 확인이 안 된 것이다 — 초록으로 세지 마라" : ""));
    if (dead.length) process.exitCode = 2;
  }
  await p.goto(URL, { waitUntil: "networkidle" });
  await p.waitForTimeout(2500);
  const a = await p.$("aside");
  /* 이 png 는 .gitignore 라 덮어쓰면 git 으로도 못 되살린다 — shotkit 이 한 세대를 남긴다 */
  if (a) await saveShot(f => a.screenshot({ path: f }),
                        "C:\\dev\\ai-team-office\\docs\\design\\audit-board-aside.png");
  await br.close();
})();
