"""Итоги после каждой игры.

Запускается в GitHub Actions каждые 20 минут. Берёт у бота список подписок,
проверяет в OpenDota последнюю игру каждого игрока и, если появилась новая,
считает оценку (та же формула, что в приложении) и отправляет боту текст итога.

Ключ не нужен: GitHub сам выдаёт подписанный токен (OIDC), бот проверяет, что он из этого репозитория.
WORKER_KEY (из /ghkey) — запасной вариант.
"""
import base64, json, math, os, sys, time, urllib.request, urllib.error

try:
    import card  # картинка-итог; без Pillow просто шлём текст
except Exception as e:
    card = None
    print("картинки выключены:", e)

WORKER = os.environ.get("WORKER_URL", "https://dota-intellect-bot.y2nhwvnfr5.workers.dev").rstrip("/")
KEY = os.environ.get("WORKER_KEY", "").strip()
API = os.environ.get("OD_API", "https://api.opendota.com/api/")
UA = {"User-Agent": "dota-intellect"}
TOP = ["легенда нахуй", "соло", "короля не убить", "яторогод", "принц прибыл", "zxc гуль", "просто выебал"]
BOT = ["бездарь", "фидер", "удали игру пж", "почти соло", "жопонюх"]
SOFT = {"легенда нахуй": "легенда", "просто выебал": "просто разнёс", "жопонюх": "мимокрокодил"}
MAX_CALLS = 900  # бесплатный лимит OpenDota — 2000 в сутки на адрес; оставляем запас


def req(url, data=None, headers=None, tries=3):
    h = dict(UA)
    h.update(headers or {})
    for k in range(tries):
        try:
            r = urllib.request.Request(url, data=data, headers=h)
            return json.load(urllib.request.urlopen(r, timeout=40))
        except urllib.error.HTTPError as e:
            if e.code in (400, 403, 404):
                return None
            if k == tries - 1:
                print("запрос не удался:", url.split("?")[0][-60:], e.code)
                return None
        except Exception as e:
            if k == tries - 1:
                print("запрос не удался:", url.split("?")[0][-60:], e)
                return None
        time.sleep(5 * (k + 1))


calls = 0


def od(path):
    global calls
    calls += 1
    time.sleep(float(os.environ.get("OD_DELAY", "1.05")))
    return req(API + path)


def num(v):
    try:
        return float(v or 0)
    except Exception:
        return 0.0


def rad(p):
    return p.get("isRadiant") if p.get("isRadiant") is not None else p["player_slot"] < 128


def rate(ps):
    """Та же оценка, что в приложении (rate в index.html)."""
    tk = {}
    for p in ps:
        tk[rad(p)] = tk.get(rad(p), 0) + num(p.get("kills"))

    def wd(p):
        o = len(p["obs_log"]) if p.get("obs_log") is not None else num(p.get("obs_placed"))
        s = len(p["sen_log"]) if p.get("sen_log") is not None else num(p.get("sen_placed"))
        return o + s * 0.5

    F = {"gpm": lambda p: num(p.get("gold_per_min")), "xpm": lambda p: num(p.get("xp_per_min")),
         "dmg": lambda p: num(p.get("hero_damage")), "tow": lambda p: num(p.get("tower_damage")),
         "heal": lambda p: num(p.get("hero_healing")), "wd": wd, "de": lambda p: num(p.get("deaths"))}
    mx = {k: (max(f(p) for p in ps) or 1) for k, f in F.items()}
    for p in ps:
        kp = (num(p.get("kills")) + num(p.get("assists"))) / max(1, tk[rad(p)])
        p["_sc"] = (2.2 * min(1, kp) + F["gpm"](p) / mx["gpm"] + 0.6 * F["xpm"](p) / mx["xpm"]
                    + 1.1 * F["dmg"](p) / mx["dmg"] + 0.5 * F["tow"](p) / mx["tow"]
                    + 0.3 * F["heal"](p) / mx["heal"] + 0.35 * F["wd"](p) / mx["wd"]
                    - 1.4 * F["de"](p) / mx["de"] + 0.4 * num(p.get("kills")) / (num(p.get("deaths")) + 1) / 3)


def pick(arr, seed):
    x = math.sin(seed) * 10000
    return arr[int(math.floor((x - math.floor(x)) * len(arr)))]


def labels(m):
    ps = m["players"]
    rate(ps)
    sd = int(m["match_id"]) % 100000
    ut, ub = set(), set()
    for ti, r in enumerate((True, False)):
        T = sorted([p for p in ps if rad(p) == r], key=lambda p: -p["_sc"])
        if len(T) < 2:
            continue
        t, w = pick(TOP, sd + ti * 7 + 1), pick(BOT, sd + ti * 13 + 3)
        i = 0
        while t in ut and i < 9:
            t = TOP[(TOP.index(t) + 1) % len(TOP)]; i += 1
        i = 0
        while w in ub and i < 9:
            w = BOT[(BOT.index(w) + 1) % len(BOT)]; i += 1
        ut.add(t); ub.add(w)
        T[0]["_top"], T[-1]["_bot"] = t, w


def mmss(s):
    s = int(s or 0)
    return f"{s // 60}:{s % 60:02d}"


def main():
    hdr = {"X-Key": KEY} if KEY else {}
    u, t = os.environ.get("ACTIONS_ID_TOKEN_REQUEST_URL"), os.environ.get("ACTIONS_ID_TOKEN_REQUEST_TOKEN")
    if u and t:
        tok = req(u + "&audience=dota-intellect", headers={"Authorization": "Bearer " + t})
        if tok and tok.get("value"):
            hdr["X-GH-OIDC"] = tok["value"]
    if not hdr:
        print("Нет ни токена GitHub, ни WORKER_KEY — пропускаю")
        return
    data = req(WORKER + "/gh/subs", headers=hdr)
    if not data or not data.get("ok"):
        print("Бот не отдал подписки (неверный ключ или старая версия бота)")
        return
    subs = data["subs"]
    print("подписок:", len(subs))
    hl = od("heroes") or []
    if not hl:
        print("OpenDota сейчас не отвечает — пропускаю, следующая проверка через 20 минут")
        return
    heroes = {h["id"]: h["localized_name"] for h in hl}
    shorts = {h["id"]: h.get("name", "").replace("npc_dota_hero_", "") for h in hl}
    out = []
    for s in subs:
        if calls >= MAX_CALLS:
            print("достигнут лимит запросов за запуск")
            break
        rec = od(f"players/{s['acc']}/recentMatches") or []
        if not rec:
            continue
        g = rec[0]
        mid = int(g["match_id"])
        if mid <= int(s["last"] or 0):
            continue
        if not s["last"]:
            out.append({"uid": s["uid"], "last": mid})  # первая проверка: запоминаем, не пишем
            continue
        m = od(f"matches/{mid}")
        if not m or not m.get("players"):
            continue
        labels(m)
        me = next((p for p in m["players"] if str(p.get("account_id")) == str(s["acc"])), None)
        if not me:
            out.append({"uid": s["uid"], "last": mid})
            continue
        L = (lambda x: SOFT.get(x, x)) if s.get("soft") else (lambda x: x)
        team = sorted([p for p in m["players"] if rad(p) == rad(me)], key=lambda p: -p["_sc"])
        win = bool(m.get("radiant_win")) == rad(me)
        hero = heroes.get(me.get("hero_id"), "герой")
        if me.get("_top"):
            verdict = f"Ты — ⭐ «{L(me['_top'])}»"
        elif me.get("_bot"):
            verdict = f"Ты — 💩 «{L(me['_bot'])}»"
        else:
            verdict = f"Ты — {team.index(me) + 1}-й из {len(team)} в команде"
        best = next((p for p in m["players"] if p.get("_top") and rad(p) == rad(me)), None)
        text = (f"🎮 {'Победа' if win else 'Поражение'} · {hero} · {me.get('kills')}/{me.get('deaths')}/{me.get('assists')} · {mmss(m.get('duration'))}\n\n"
                f"{verdict}\n")
        if best and best is not me:
            text += f"\nЛучший в твоей команде: {best.get('personaname') or 'аноним'} ({heroes.get(best.get('hero_id'), '')})"
        item = {"uid": s["uid"], "last": mid, "text": text}
        if card:
            try:
                if me.get("_top"):
                    kind, lab = "top", L(me["_top"])
                elif me.get("_bot"):
                    kind, lab = "bot", L(me["_bot"])
                else:
                    kind, lab = "mid", f"{team.index(me) + 1}-й из {len(team)}"
                jpg = card.render(shorts.get(me.get("hero_id"), ""), hero, win,
                                  f"{me.get('kills')}/{me.get('deaths')}/{me.get('assists')}",
                                  mmss(m.get("duration")), kind, lab, mid)
                item["photo"] = base64.b64encode(jpg).decode()
            except Exception as e:
                print("картинка не получилась:", e)
        out.append(item)
    sent = 0
    for i in range(0, len(out), 8):
        r = req(WORKER + "/gh/notify", data=json.dumps({"items": out[i:i + 8]}).encode(),
                headers={**hdr, "Content-Type": "application/json"})
        sent += (r or {}).get("sent", 0)
    print("итогов отправлено:", sent, "обновлено записей:", len(out), "запросов к OpenDota:", calls)


if __name__ == "__main__":
    main()
