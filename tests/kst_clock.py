"""검사용 서울 시계 — 실제 시계를 쓰는 화면 검사가 새벽(KST 0~5시)에 거짓으로 실패하지 않게 한다.

앱은 서울 시각 새벽 0~5시에 만든 계약을 '내일부터 1일차'로 시작한다. 그래서 실제 시계를 쓰는 검사를
새벽에 돌리면 '오늘 인증'이 열리지 않아 실패한다(앱은 정상). 이 도우미는 브라우저의 Date 만
'오늘(서울) 오전 10시'로 옮긴다. 시간은 그 자리에서 계속 흐른다.

    from kst_clock import day_clock_js
    ctx.add_init_script(day_clock_js())
"""
import datetime
import time

KST = datetime.timezone(datetime.timedelta(hours=9))


def day_clock_js(hour=10):
    now = datetime.datetime.now(KST)
    target = now.replace(hour=hour, minute=0, second=0, microsecond=0)
    off = int((target.timestamp() - time.time()) * 1000)
    return """(function(){ var RD = Date; var off = %d;
  function FD(a,b,c,d,e,f,g){ if (!(this instanceof FD)) return new RD(RD.now() + off).toString();
    var n = arguments.length; if (n === 0) return new RD(RD.now() + off);
    return n === 1 ? new RD(a) : new RD(a,b,c===undefined?1:c,d||0,e||0,f||0,g||0); }
  FD.prototype = RD.prototype; FD.now = function(){ return RD.now() + off; };
  FD.UTC = RD.UTC; FD.parse = RD.parse; window.Date = FD; })();""" % off
