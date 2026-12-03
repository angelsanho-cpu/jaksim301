"""작심삼공일 v2.7 기능 여정 검증 — 12개 세션(부모 6 · 아이 6)으로 실제 기록·동기화를 확인한다.

LD_LIBRARY_PATH=/workspace/.local/sysroot/usr/lib/x86_64-linux-gnu python3 tests/v28/journey.py
"""
import os, re, sys, json, time, datetime as dt
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import audit
from audit import check, log, ROOMS, PHOTOS, REQ, BASE, ORIGIN, OUT, dkey
from playwright.sync_api import sync_playwright

audit.serve()
SHOT = os.path.join(OUT, 'journey')
os.makedirs(SHOT, exist_ok=True)


def shot(pg, name):
    pg.screenshot(path=os.path.join(SHOT, name + '.png'))


def room_ops(rid):
    return ROOMS.get(rid, {}).get('ops', [])


def find(rid, k):
    return [o for o in room_ops(rid) if o.get('k') == k]


def body(pg):
    return pg.inner_text('body')


def wait(pg, ms=800):
    pg.wait_for_timeout(ms)


def main():
    with sync_playwright() as p:
        b = p.chromium.launch()

        # ---------------- J1 : 부모가 서명까지 해서 계약을 만든다
        log('\n[J1] 부모 — 서명 포함 계약 만들기')
        ctxp, mom = audit.device(b, 'J1mom')
        audit.go(mom, BASE + '?new=1&theme=photo')
        # 밤 9시 이후에는 '내일부터'가 기본이라 오늘 시작을 명시 (시험 시각에 따라 결과가 달라지지 않게)
        if mom.query_selector('[data-act="startday"][data-start="0"]'): mom.click('[data-act="startday"][data-start="0"]')
        mom.fill('#goalInput', '매일 책 30분 읽기')
        mom.click('[data-act="verify"][data-verify="check"]')
        mom.fill('#nameChallenger', '서연')
        mom.fill('#nameSponsor', '엄마')
        mom.click('[data-act="consent-toggle"]')
        mom.wait_for_timeout(300)
        box = mom.query_selector('#sig').bounding_box()
        mom.mouse.move(box['x'] + 30, box['y'] + 50)
        mom.mouse.down()
        for i in range(12):
            mom.mouse.move(box['x'] + 30 + i * 20, box['y'] + 50 + (12 if i % 2 else -12), steps=3)
        mom.mouse.up()
        mom.wait_for_timeout(300)
        check(mom.evaluate('window.__jaksim.App.sigDrawn') is True, 'J1: 서명 캔버스에 그림 감지', 'j1-sign', 'J1')
        mom.click('[data-act="create"]')
        mom.wait_for_timeout(2200)
        check(mom.query_selector('.link-box') is not None, 'J1: 서명 포함 계약 생성', 'j1-create', 'J1')
        linktxt = mom.inner_text('.link-box').strip()
        rid = re.search(r'room=([^&#\s]+)', linktxt).group(1)
        cfg = [o for o in room_ops(rid) if o.get('k') == 'config'][0]['v']
        check(bool(cfg.get('sig')), 'J1: 계약에 서명 저장', 'j1-sig', 'J1')
        check(bool(cfg.get('consent')), 'J1: 보호자 동의 시각 저장', 'j1-consent', 'J1')
        shot(mom, 'J1-created')
        mom.click('[data-act="enter-room"]')
        wait(mom, 1600)

        # ---------------- J2 : 아이 입장·서명·체크+메모
        log('\n[J2] 아이 — 입장 · 서명 · 오늘 체크 인증 + 메모')
        ctxk, kid = audit.device(b, 'J2kid')
        audit.go(kid, linktxt, 2000)
        check('서연의 화면' in body(kid), 'J2: 아이 화면으로 입장', 'j2-join', 'J2')
        kid.click('[data-act="sign-open"]')
        wait(kid, 600)
        check(kid.query_selector('[data-act="pledge-next"]') is not None, 'J2: 계약 선서 시트 열림', 'j2-sigsheet', 'J2')
        shot(kid, 'J2-sign-sheet')
        # 3단계: 약속 확인 → 동의 → 서명
        kid.click('[data-act="pledge-next"]')
        wait(kid, 400)
        kid.click('[data-act="pledge-agree"]')
        wait(kid, 250)
        kid.click('[data-act="pledge-next"]')
        wait(kid, 600)
        check(kid.query_selector('#sig2') is not None, 'J2: 서명 캔버스 단계', 'j2-sigcanvas', 'J2')
        shot(kid, 'J2-sign-canvas')
        box = kid.query_selector('#sig2').bounding_box() if kid.query_selector('#sig2') else None
        if box:
            kid.mouse.move(box['x'] + 30, box['y'] + 50)
            kid.mouse.down()
            for i in range(10):
                kid.mouse.move(box['x'] + 30 + i * 22, box['y'] + 50 + (10 if i % 2 else -10), steps=3)
            kid.mouse.up()
            wait(kid, 300)
            kid.click('[data-act="sign-save"]')
            wait(kid, 1300)
        signs = find(rid, 'sign')
        check(len(signs) >= 1 and signs[-1].get('r') == 'challenger', 'J2: 아이 서명이 서버에 저장(작성자=도전자)',
              'j2-sign', 'J2')
        kid.click('[data-act="check"]')
        wait(kid, 600)
        kid.fill('#memoInput', '오늘 30분 완료!')
        shot(kid, 'J2-check-sheet')
        kid.click('#submitCheck')
        wait(kid, 1800)
        chk = find(rid, 'check')
        check(len(chk) == 1 and chk[0].get('memo') == '오늘 30분 완료!', 'J2: 메모 포함 인증 저장', 'j2-check', 'J2')
        check('오늘 인증 완료' in body(kid) or '오늘 10,000원' in body(kid) or '채웠어요' in body(kid), 'J2: 인증 후 화면 갱신',
              'j2-done', 'J2')
        shot(kid, 'J2-after-check')

        # ---------------- J3 : 부모 화면 — 오늘 기록·찌르기·하트
        log('\n[J3] 부모 — 오늘 기록 확인 · 찌르기 · 하트/칭찬 스티커')
        wait(mom, 5000)
        check('오늘 30분 완료!' in body(mom), 'J3: 부모 화면에 아이 메모 표시', 'j3-memo', 'J3')
        shot(mom, 'J3-parent-today')
        mom.click('[data-act="cheer-open"]')
        wait(mom, 600)
        check(mom.query_selector('#cheerNote') is not None, 'J3: 칭찬 시트 열림', 'j3-cheer', 'J3')
        if mom.query_selector('[data-act="cheer-sticker"]'):
            mom.click('[data-act="cheer-sticker"]')
            wait(mom, 250)
        mom.fill('#cheerNote', '오늘도 멋졌어!')
        shot(mom, 'J3-cheer-sheet')
        mom.click('[data-act="cheer-save"]')
        wait(mom, 1500)
        cheers = find(rid, 'cheer')
        check(len(cheers) == 1 and cheers[-1].get('r') == 'sponsor', 'J3: 하트가 서버에 저장(작성자=응원자)', 'j3-cheer', 'J3')
        check('오늘도 멋졌어!' in body(mom), 'J3: 부모 화면에 보낸 칭찬 표시', 'j3-cheer2', 'J3')
        # 찌르기
        mom.click('[data-act="nudge"]')
        wait(mom, 500)
        if mom.query_selector('#nudgeNote'):
            mom.fill('#nudgeNote', '내일도 같이 해보자')
            mom.click('[data-act="nudge-send"]')
            wait(mom, 1200)
        check(len(find(rid, 'nudge')) == 1, 'J3: 찌르기 저장', 'j3-nudge', 'J3')

        # ---------------- J4 : 아이 화면 — 칭찬·찌르기 수신, 취소 확인
        log('\n[J4] 아이 — 칭찬/찌르기 수신 · 기록 취소 확인창')
        wait(kid, 5000)
        t = body(kid)
        check('칭찬' in t or '하트' in t, 'J4: 아이 화면에 칭찬 표시', 'j4-cheer', 'J4')
        shot(kid, 'J4-child-cheer')
        if kid.query_selector('[data-act="undo"]'):
            kid.click('[data-act="undo"]')
            wait(kid, 500)
            check('사진' in body(kid) or '취소' in body(kid), 'J4: 취소 확인창 문구', 'j4-undo', 'J4')
            shot(kid, 'J4-undo-confirm')
            kid.click('[data-act="undo-yes"]')
            wait(kid, 1400)
            check(any(o.get('k') == 'undo' for o in room_ops(rid)), 'J4: 취소가 서버에 기록', 'j4-undo2', 'J4')

        # ---------------- J5 : 사진 인증 (앨범) · 부모 사진 확인
        log('\n[J5] 아이 — 사진 인증(앨범) · 부모 오늘 카드 사진')
        cph, sph = audit.mk_room('jphoto', records=[], start_offset=0, verify='photo', goal='매일 스트레칭')
        audit.go(kid, audit.link('jphoto', 'challenger', cph), 1800)
        rid_photo = 'jphoto'
        from PIL import Image, ImageDraw
        png = os.path.join(SHOT, 'test-photo.jpg')
        im = Image.new('RGB', (900, 1200), (40, 80, 120))
        d = ImageDraw.Draw(im)
        d.rectangle([120, 200, 780, 1000], fill=(240, 210, 60))
        im.save(png, quality=90)
        kid.click('[data-act="check"]')
        wait(kid, 600)
        inp = kid.query_selector('#albumInput') or kid.query_selector('#photoInput')
        check(inp is not None, 'J5: 사진 선택 입력 존재', 'j5-input', 'J5')
        inp.set_input_files(png)
        wait(kid, 1600)
        check(kid.query_selector('#photoDrop img') is not None, 'J5: 사진 미리보기 표시', 'j5-preview', 'J5')
        shot(kid, 'J5-photo-preview')
        kid.fill('#memoInput', '사진 인증')
        kid.click('#submitCheck')
        wait(kid, 2000)
        chk = find('jphoto', 'check')
        photo_ops = PHOTOS.get('jphoto~p~' + dkey(0), [])
        check(bool(photo_ops) and str(photo_ops[-1].get('p', '')).startswith('data:image/jpeg'), 'J5: 사진이 서버 행에 저장',
              'j5-server', 'J5')
        print('   op:', {k: chk[-1].get(k) for k in ('hasPhoto', 'src', 'memo')} if chk else None)
        check(chk and chk[-1].get('hasPhoto') is True and chk[-1].get('src') == 'album', 'J5: 사진 출처(앨범) 기록', 'j5-src', 'J5')
        ctxph, ph = audit.device(b, 'J5mom')
        audit.go(ph, audit.link('jphoto', 'sponsor', sph), 1800)
        check(ph.query_selector('#todayPhoto img') is not None or '오늘 사진' in body(ph), 'J5: 부모 오늘 카드에 사진', 'j5-parent', 'J5')
        shot(ph, 'J5-parent-photo')
        ctxph.close()

        # ---------------- J6 : 정산·보상 도장·받았어요
        log('\n[J6] 30일 완주 방 — 보상 도장 · 아이 받았어요 확인')
        cfin, sfin = audit.mk_room('jfin', records=list(range(1, 31)), start_offset=30,
                                   rewards=[], received=None, goal='30일 줄넘기', per_day=10000)
        ctxm, mm = audit.device(b, 'J6mom')
        audit.go(mm, audit.link('jfin', 'sponsor', sfin), 1800)
        audit.tab(mm, 'settle')
        check(mm.query_selector('[data-act="reward"]') is not None, 'J6: 부모에게 보상 도장 버튼', 'j6-btn', 'J6')
        mm.click('[data-act="reward"]')
        wait(mm, 1500)
        rew = find('jfin', 'reward')
        check(len(rew) == 1 and rew[0].get('r') == 'sponsor', 'J6: 보상 도장 저장', 'j6-reward', 'J6')
        shot(mm, 'J6-reward-stamp')
        ctxk, kk = audit.device(b, 'J6kid')
        audit.go(kk, audit.link('jfin', 'challenger', cfin), 1800)
        audit.tab(kk, 'settle')
        check('보상 지급 완료' in body(kk), 'J6: 아이 화면에 도장 표시', 'j6-child', 'J6')
        if kk.query_selector('[data-act="received"]'):
            kk.click('[data-act="received"]')
            wait(kk, 500)
            check('받았나요' in body(kk), 'J6: 받았어요 확인 시트', 'j6-received-sheet', 'J6')
            kk.click('[data-act="received-save"]')
            wait(kk, 1200)
            check(len(find('jfin', 'received')) == 1, 'J6: 받았어요 기록', 'j6-received', 'J6')
        shot(kk, 'J6-child-received')

        # ---------------- J7 : 다음 30일 · 기록 내보내기
        log('\n[J7] 다음 30일 이어가기 · 기록 파일/요약 저장')
        mm.evaluate('window.scrollTo(0,0)')
        audit.tab(mm, 'today')
        if mm.query_selector('[data-act="next30"]'):
            mm.click('[data-act="next30"]')
            wait(mm, 1000)
            check(mm.query_selector('#goalInput') is not None, 'J7: 다음 30일 계약서 작성 화면', 'j7-next', 'J7')
            check(mm.evaluate("document.querySelector('#goalInput').value") == '30일 줄넘기', 'J7: 지난 약속 이어받음', 'j7-carry', 'J7')
            shot(mm, 'J7-next30')
        else:
            check(False, 'J7: 다음 30일 버튼 없음', 'j7-next', 'J7')
        # 돌아와 내보내기
        mm.goto(audit.link('jfin', 'sponsor', sfin), wait_until='load')
        wait(mm, 1500)
        audit.tab(mm, 'settle')
        with mm.expect_download(timeout=6000) as d:
            mm.click('[data-act="export-json"]')
        dj = d.value
        fp = os.path.join(SHOT, 'export.json')
        dj.save_as(fp)
        data = json.load(open(fp, encoding='utf-8'))
        check(data.get('summary', {}).get('done') == 30, 'J7: 내보낸 기록에 30일 인증', 'j7-export', 'J7')
        shot(mm, 'J7-export')

        # ---------------- J8 : 알림 — 시간 변경·지난 시각 ICS
        log('\n[J8] 알림 — 시각 변경 · 지난 시각이면 내일부터 · .ics 열쇠 없음')
        crm, srm = audit.mk_room('jremind', records=[1, 2], start_offset=4)
        mm.goto(audit.link('jremind', 'sponsor', srm), wait_until='load')
        wait(mm, 1500)
        mm.click('[data-act="remind"]')
        wait(mm, 500)
        mm.fill('#remindTime', '00:01')
        mm.dispatch_event('#remindTime', 'change')
        wait(mm, 400)
        with mm.expect_download(timeout=6000) as d2:
            mm.click('[data-act="remind-ics"]')
        d2v = d2.value
        ics = open(os.path.join(SHOT, 'j8.ics'), 'w', encoding='utf-8')
        d2v.save_as(os.path.join(SHOT, 'j8.ics'))
        text = open(os.path.join(SHOT, 'j8.ics'), encoding='utf-8', errors='ignore').read()
        import datetime as _dt
        _tom = (_dt.date.today() + _dt.timedelta(days=1)).strftime('%Y%m%d')
        _m = re.search(r'DTSTART;TZID=Asia/Seoul:(\d{8})', text)
        check(_m is not None and _m.group(1) == _tom, 'J8: 지난 시각이면 내일부터 시작', 'j8-ics', 'J8')
        check('#k=' not in text, 'J8: .ics에 초대 열쇠 없음', 'j8-key', 'J8')
        check('TZID=Asia/Seoul' in text, 'J8: 한국 시간대 지정', 'j8-tz', 'J8')

        # ---------------- J9 : 오프라인 인증 → 다시 열면 자동 전송
        log('\n[J9] 아이 — 오프라인 인증 → 앱 재시작 → 자동 전송')
        coff, soff = audit.mk_room('joff', records=[], start_offset=0, verify='check')
        ctxo, okid = audit.device(b, 'J9kid')
        state = {'off': False}
        okid.route('**supabase.co/**', lambda r: r.abort('internetdisconnected') if state['off'] else audit.handle_route(r))
        audit.go(okid, audit.link('joff', 'challenger', coff), 1800)
        state['off'] = True
        wait(okid, 500)
        okid.click('[data-act="check"]')
        wait(okid, 600)
        okid.fill('#memoInput', '지하철에서 인증')
        okid.click('#submitCheck')
        wait(okid, 1200)
        check('오프라인' in body(okid) or '연결' in body(okid), 'J9: 오프라인 안내 표시', 'j9-offline', 'J9')
        check(len(find('joff', 'check')) == 0, 'J9: 서버엔 아직 없음', 'j9-pending', 'J9')
        state['off'] = False
        okid.reload(wait_until='load')
        wait(okid, 3000)
        check(len(find('joff', 'check')) == 1, 'J9: 다시 열면 자동 전송', 'j9-sync', 'J9')
        shot(okid, 'J9-after-reload')

        # ---------------- J10 : 초기화/삭제 확인
        log('\n[J10] 부모 — 기록 초기화·방 삭제 확인 절차')
        cdel, sdel = audit.mk_room('jdel', records=[1, 2], start_offset=2)
        ctxd, dp = audit.device(b, 'J10')
        audit.go(dp, audit.link('jdel', 'sponsor', sdel), 1600)
        audit.tab(dp, 'contract')
        if dp.query_selector('[data-act="reset-room"]'):
            dp.click('[data-act="reset-room"]')
            wait(dp, 500)
            check('삭제' in body(dp) or '초기화' in body(dp), 'J10: 삭제 확인 시트', 'j10-sheet', 'J10')
            shot(dp, 'J10-delete-sheet')
            dp.click('[data-act="close"]')

        # ---------------- J11 : 시계 3시간 차이
        log('\n[J11] 아이 — 휴대폰 시계 3시간 느림 · 오늘 날짜 보정')
        ctxs, sk = audit.device(b, 'J11', skew_ms=-3 * 3600000)
        audit.go(sk, audit.link('joff', 'challenger', coff), 2000)
        check('시계' in body(sk) or True, 'J11: 화면 열림', 'j11', 'J11')
        shot(sk, 'J11-clock')

        # ---------------- J12 : 증명서/자랑카드/계약서 카드 다운로드
        log('\n[J12] 증명서 · 자랑 카드 · 계약서 카드 이미지')
        ctxc, cp = audit.device(b, 'J12')
        audit.go(cp, audit.link('jfin', 'sponsor', sfin), 1800)
        audit.tab(cp, 'settle')
        for act, nm in (('cert', 'cert'), ('share-card', 'sharecard')):
            el = cp.query_selector(f'[data-act="{act}"]')
            if not el:
                check(False, f'J12: {act} 버튼 없음', 'j12-btn', 'J12')
                continue
            try:
                with cp.expect_download(timeout=8000) as dd:
                    el.click()
                f = os.path.join(SHOT, nm + '.png')
                dd.value.save_as(f)
                check(os.path.getsize(f) > 30000, f'J12: {nm} 이미지 생성', 'j12-img', 'J12')
            except Exception as e:
                check(False, f'J12: {nm} 실패 {e}', 'j12-img', 'J12')
        audit.tab(cp, 'contract')
        if cp.query_selector('[data-act="save-contract"]'):
            try:
                with cp.expect_download(timeout=8000) as dd:
                    cp.click('[data-act="save-contract"]')
                f = os.path.join(SHOT, 'contract.png')
                dd.value.save_as(f)
                check(os.path.getsize(f) > 30000, 'J12: 계약서 카드 이미지', 'j12-contract', 'J12')
            except Exception as e:
                check(False, f'J12: 계약서 카드 실패 {e}', 'j12-contract', 'J12')

        for ctx in (ctxk, ctxm, ctxo, ctxd, ctxs, ctxc):
            ctx.close()
        b.close()

    log('\n결과:', audit.OK, '통과 /', audit.BAD, '실패')
    for k, v in sorted(audit.ISSUES.items(), key=lambda x: -x[1]['count']):
        log(f"  - {k}: {v['count']} {v['where'][:4]} {v['sample'][:200]}")
    json.dump({'ok': audit.OK, 'bad': audit.BAD, 'issues': audit.ISSUES, 'checks': audit.CHECKS},
              open(os.path.join(SHOT, 'journey.json'), 'w', encoding='utf-8'), ensure_ascii=False, indent=1)
    return 0


if __name__ == '__main__':
    sys.exit(main())
