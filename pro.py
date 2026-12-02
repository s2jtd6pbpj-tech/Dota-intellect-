"""Варды про-игроков на текущем патче.

Берёт профессиональные матчи (лиги premium/professional) с начала патча из OpenDota,
у разобранных матчей забирает варды саппортов (4-я и 5-я позиции по богатству в команде)
и сохраняет pro.json для приложения.

Формат игрока: {"n": ник, "t": команда, "r": место, "m4": матчей pos4, "m5": матчей pos5,
"w": [[тип 0=obs 1=sentry, x, y, минута установки в секундах, срок жизни в секундах или -1,
сторона 0=Свет 1=Тьма], ...]}
"""
import calendar, json, sys, time, urllib.request, urllib.error

PATCH = "7.42"
PATCH_START = "2026-11-19"
MAX_MATCHES = 400        # потолок запросов за один запуск
MIN_MATCHES = 3          # минимум матчей на саппорте, чтобы попасть в список
TOP = 30                 # сколько игроков сохранить

UA = {"User-Agent": "dota-intellect"}
API = "https://api.opendota.com/api/"


def get(path, tries=4):
    for k in range(tries):
        try:
            req = urllib.request.Request(API + path, headers=UA)
            return json.load(urllib.request.urlopen(req, timeout=60))
        except urllib.error.HTTPError as e:
            if e.code == 404:
                return None
            if k == tries - 1:
                raise
            time.sleep(10 * (k + 1))
        except Exception:
            if k == tries - 1:
                raise
            time.sleep(10 * (k + 1))


start = calendar.timegm(time.strptime(PATCH_START, "%Y-%m-%d"))

# Лиги нужного уровня
tiers = {}
for lg in get("leagues") or []:
    tiers[lg.get("leagueid")] = lg.get("tier")
ok_tier = {"premium", "professional"}

# Список про-матчей с начала патча
ids, last = [], None
while True:
    page = get("proMatches" + (f"?less_than_match_id={last}" if last else "")) or []
    if not page:
        break
    for m in page:
        if m["start_time"] < start:
            break
        if tiers.get(m.get("leagueid")) in ok_tier:
            ids.append(m["match_id"])
    if page[-1]["start_time"] < start:
        break
    last = page[-1]["match_id"]
    time.sleep(1.1)
print("про-матчей с", PATCH_START, ":", len(ids))
ids = ids[:MAX_MATCHES]

players = {}   # account_id -> данные
parsed = 0
for n, mid in enumerate(ids):
    m = get(f"matches/{mid}")
    time.sleep(1.1)
    if not m or not m.get("players"):
        continue
    ps = m["players"]
    if not any(p.get("obs_log") is not None for p in ps):
        continue  # матч ещё не разобран
    parsed += 1
    for rad in (True, False):
        team = [p for p in ps if (p["player_slot"] < 128) == rad]
        if len(team) != 5:
            continue
        team.sort(key=lambda p: -(p.get("net_worth") or p.get("total_gold") or 0))
        for pos, p in ((4, team[3]), (5, team[4])):
            aid = p.get("account_id")
            if not aid:
                continue
            e = players.setdefault(aid, {"n": p.get("name") or p.get("personaname") or str(aid),
                                         "t": "", "m4": 0, "m5": 0, "w": []})
            if p.get("name"):
                e["n"] = p["name"]
            tm = m.get("radiant_team" if rad else "dire_team") or {}
            if tm.get("name"):
                e["t"] = tm["name"]
            e["m4" if pos == 4 else "m5"] += 1
            side = 0 if rad else 1
            for typ, key, left_key in ((0, "obs_log", "obs_left_log"), (1, "sen_log", "sen_left_log")):
                left = {}
                for w in p.get(left_key) or []:
                    left.setdefault(w.get("ehandle"), w.get("time"))
                for w in p.get(key) or []:
                    x, y = w.get("x"), w.get("y")
                    if x is None or y is None:
                        continue
                    t = int(w.get("time") or 0)
                    lt = left.get(w.get("ehandle"))
                    life = int(lt - t) if lt is not None and lt >= t else -1
                    e["w"].append([typ, int(round((x - 128) * 128)), int(round((y - 128) * 128)), t, life, side])
    if n % 25 == 0:
        print(n, "матчей, разобранных", parsed, "игроков", len(players))

rows = [p for p in players.values() if p["m4"] + p["m5"] >= MIN_MATCHES and p["w"]]
rows.sort(key=lambda p: -(p["m4"] + p["m5"]))
rows = rows[:TOP]
for i, p in enumerate(rows):
    p["r"] = i + 1
total = sum(len(p["w"]) for p in rows)
print("разобранных матчей:", parsed, "игроков:", len(rows), "вардов:", total)

if total < 300:
    print("Слишком мало данных, pro.json не трогаю")
    sys.exit(0)

json.dump({"patch": PATCH, "since": PATCH_START, "date": time.strftime("%Y-%m-%d"),
           "matches": parsed, "wards": total, "players": rows},
          open("pro.json", "w"), ensure_ascii=False, separators=(",", ":"))
print("ok")
