"""Картинка-итог для уведомления после игры (рисуется в GitHub Actions).

Источник арта: art/<герой>.jpg → большой рендер героя Valve → портрет из h/.

Герой с арканой — всегда арт арканы (неважно, есть ли она у игрока и выиграл ли он) (картинка предмета с Торговой площадки Steam).
Иначе — большой рендер героя с сайта Dota 2, а если и он не скачался — портрет из папки h/.
"""
import io, json, math, os, random, urllib.parse, urllib.request
from PIL import Image, ImageDraw, ImageFilter, ImageFont

UA = {"User-Agent": "Mozilla/5.0 dota-intellect"}
HERE = os.path.dirname(os.path.abspath(__file__))
CDN = "https://cdn.cloudflare.steamstatic.com/apps/dota2"
W, H = 1080, 1200

# Короткое имя героя → название арканы на Торговой площадке Steam.
# Если название не найдено точно — берём обычный рендер героя (никаких случайных предметов).
ARCANA = {
    "lina": "Fiery Soul of the Slayer",
    "legion_commander": "Blades of Voth Domosh",
    "terrorblade": "Fractal Horns of Inner Abysm",
    "techies": "Swine of the Sunken Galley",
    "phantom_assassin": "Manifold Paradox",
    "zuus": "Tempest Helm of the Thundergod",
    "juggernaut": "Bladeform Legacy",
    "nevermore": "Demon Eater",
    "earthshaker": "Planetfall",
    "crystal_maiden": "Frost Avalanche",
    "rubick": "The Magus Cypher",
    "pudge": "Feast of Abscession",
    "windrunner": "Compass of the Rising Gale",
    "queenofpain": "Eminence of Ristul",
    "faceless_void": "Claszureme Hourglass",
    "ogre_magi": "Flockheart's Gamble",
    "monkey_king": "Great Sage's Reckoning",
    "wisp": "Benevolent Companion",
    "tidehunter": "Maw of the Megalodon",
}
_cache = {}


def get(url, tries=2):
    for _ in range(tries):
        try:
            return urllib.request.urlopen(urllib.request.Request(url, headers=UA), timeout=20).read()
        except Exception:
            pass
    return None


def img(data):
    try:
        return Image.open(io.BytesIO(data)).convert("RGBA") if data else None
    except Exception:
        return None


def arcana_art(short):
    name = ARCANA.get(short)
    if not name:
        return None, None
    if name in _cache:
        return _cache[name]
    res = (None, None)
    q = urllib.parse.urlencode({"query": name, "appid": 570, "norender": 1, "count": 10})
    raw = get("https://steamcommunity.com/market/search/render/?" + q)
    try:
        for r in json.loads(raw or b"{}").get("results", []):
            n = r.get("hash_name") or r.get("name") or ""
            icon = (r.get("asset_description") or {}).get("icon_url")
            if icon and n.lower().endswith(name.lower()):  # точное совпадение (допускаем Inscribed/Exalted)
                im = img(get(f"https://community.cloudflare.steamstatic.com/economy/image/{icon}/512fx512f"))
                if im:
                    res = (im, name)
                break
    except Exception:
        pass
    _cache[name] = res
    return res


def hero_art(short):
    for u in (f"{CDN}/videos/dota_react/heroes/renders/{short}.png", f"{CDN}/images/dota_react/heroes/{short}.png"):
        im = img(get(u))
        if im and im.width >= 200:
            return im
    p = os.path.join(HERE, "h", short + ".webp")
    return Image.open(p).convert("RGBA") if os.path.exists(p) else None


def font(size, bold=True):
    for f in ("DejaVuSans-Bold.ttf" if bold else "DejaVuSans.ttf", "LiberationSans-Bold.ttf"):
        for d in ("/usr/share/fonts/truetype/dejavu/", "/usr/share/fonts/truetype/liberation/", ""):
            try:
                return ImageFont.truetype(d + f, size)
            except Exception:
                pass
    return ImageFont.load_default(size)


def cover(im, w, h):
    s = max(w / im.width, h / im.height)
    im = im.resize((max(1, round(im.width * s)), max(1, round(im.height * s))), Image.LANCZOS)
    x, y = (im.width - w) // 2, max(0, (im.height - h) // 3)
    return im.crop((x, y, x + w, y + h))


def star(d, cx, cy, r, fill):
    pts = []
    for i in range(10):
        a = -math.pi / 2 + i * math.pi / 5
        rr = r if i % 2 == 0 else r * 0.45
        pts.append((cx + rr * math.cos(a), cy + rr * math.sin(a)))
    d.polygon(pts, fill=fill)


def fit(d, text, size, maxw, bold=True):
    while size > 20:
        f = font(size, bold)
        if d.textlength(text, font=f) <= maxw:
            return f
        size -= 4
    return font(size, bold)


def custom_art(short):
    """Своя картинка для героя: положите art/<короткое_имя>.jpg (или .png/.webp) в репозиторий."""
    for ext in ("jpg", "jpeg", "png", "webp"):
        p = os.path.join(HERE, "art", f"{short}.{ext}")
        if os.path.exists(p):
            try:
                return Image.open(p).convert("RGBA")
            except Exception:
                pass
    return None


def grade(im, tint, amount):
    """Цветокоррекция: подкрашиваем тени в цвет настроения."""
    gray = im.convert("L")
    col = Image.merge("RGB", [gray.point(lambda v, c=c: int(v * c / 255)) for c in tint])
    return Image.blend(im, col, amount)


def render(short, hero_name, win, kda, duration, verdict_kind, verdict_label, seed=0):
    """verdict_kind: 'top' | 'bot' | 'mid'. Возвращает JPEG (bytes)."""
    rnd = random.Random(seed)
    W, H = 1080, 1350
    ice, ice2, red, gold = (127, 212, 255), (205, 238, 255), (255, 105, 105), (255, 207, 110)
    acc = ice if win else red
    mood = (60, 150, 255) if win else (230, 60, 70)

    # 1) своя картинка из папки art/ (туда кладём арты арканы и любые красивые арты),
    # 2) официальный большой рендер героя Valve, 3) маленький портрет из h/.
    # Иконки аркан с Торговой площадки не берём: они 512 px и на весь экран выходят мыльными.
    arc_name = None
    art = custom_art(short)
    if art is not None and short in ARCANA:
        arc_name = ARCANA[short]
    if art is None:
        art = hero_art(short)

    # 1) фон: глубокий градиент + большое цветное свечение
    bg = Image.new("RGB", (W, H), (5, 9, 16))
    glow = Image.new("RGB", (W, H), (0, 0, 0))
    gd = ImageDraw.Draw(glow)
    gd.ellipse((-200, -150, W + 200, H * 0.75), fill=tuple(int(c * 0.55) for c in mood))
    gd.ellipse((W * 0.45, H * 0.05, W * 1.3, H * 0.55), fill=(int(mood[0] * 0.35 + 60), int(mood[1] * 0.35 + 40), int(mood[2] * 0.35 + 50)))
    bg = Image.blend(bg, glow.filter(ImageFilter.GaussianBlur(160)), 0.9)

    # 2) арт на всю картинку
    if art is not None:
        transparent = art.getchannel("A").getextrema()[0] < 250
        if transparent:  # рендер без фона: крупно, с подсветкой контура
            a = art.copy()
            sc = max(W * 1.05 / a.width, H * 0.78 / a.height)
            a = a.resize((round(a.width * sc), round(a.height * sc)), Image.LANCZOS)
            x, y = (W - a.width) // 2, int(H * 0.04)
            rim = Image.new("RGBA", a.size, mood + (0,))
            rim.putalpha(a.getchannel("A").filter(ImageFilter.GaussianBlur(40)).point(lambda v: int(v * 0.9)))
            bg.paste(rim, (x, y), rim)
            bg.paste(a, (x, y), a)
        else:
            a = cover(art.convert("RGB"), W, int(H * 0.82))
            bg.paste(a, (0, 0))
    bg = grade(bg, mood, 0.22)

    # 3) лучи света сверху
    rays = Image.new("L", (W, H), 0)
    rd = ImageDraw.Draw(rays)
    for _ in range(5):
        x0 = rnd.uniform(-100, W * 0.8)
        w0 = rnd.uniform(40, 120)
        rd.polygon([(x0, -10), (x0 + w0, -10), (x0 + w0 + 520, H * 0.8), (x0 + 340, H * 0.8)], fill=rnd.randint(25, 55))
    rays = rays.filter(ImageFilter.GaussianBlur(45))
    bg = Image.composite(Image.new("RGB", (W, H), (220, 238, 255)), bg, rays)

    # 4) туман и затемнение к низу (под текст)
    fog = Image.new("L", (1, H))
    for y in range(H):
        t = (y - H * 0.42) / (H * 0.40)
        fog.putpixel((0, y), int(255 * max(0.0, min(1.0, t)) ** 1.3))
    fog = fog.resize((W, H))
    bottom = Image.new("RGB", (W, H), (6, 11, 19))
    bg = Image.composite(bottom, bg, fog)
    mist = Image.new("L", (W, H), 0)
    md = ImageDraw.Draw(mist)
    for _ in range(14):
        cx, cy = rnd.uniform(-100, W + 100), rnd.uniform(H * 0.45, H * 0.7)
        rx, ry = rnd.uniform(200, 420), rnd.uniform(40, 90)
        md.ellipse((cx - rx, cy - ry, cx + rx, cy + ry), fill=rnd.randint(20, 45))
    mist = mist.filter(ImageFilter.GaussianBlur(50))
    bg = Image.composite(Image.new("RGB", (W, H), tuple(min(255, c + 90) for c in mood)), bg, mist)

    # 5) виньетка
    vig = Image.new("L", (W, H), 0)
    ImageDraw.Draw(vig).ellipse((-W * 0.25, -H * 0.2, W * 1.25, H * 1.15), fill=255)
    vig = vig.filter(ImageFilter.GaussianBlur(140))
    bg = Image.composite(bg, Image.new("RGB", (W, H), (0, 0, 0)), vig)

    # 6) снег-боке: дальние размытые и ближние чёткие
    for blur, n, rr in ((6, 18, (6, 16)), (0, 60, (1.5, 4))):
        lay = Image.new("RGBA", (W, H), (0, 0, 0, 0))
        ld = ImageDraw.Draw(lay)
        for _ in range(n):
            x, y, r = rnd.uniform(0, W), rnd.uniform(0, H), rnd.uniform(*rr)
            ld.ellipse((x - r, y - r, x + r, y + r), fill=(235, 246, 255, rnd.randint(50, 150)))
        if blur:
            lay = lay.filter(ImageFilter.GaussianBlur(blur))
        bg.paste(lay, (0, 0), lay)

    # 7) зерно
    noise = Image.effect_noise((W, H), 18).convert("RGB")
    bg = Image.blend(bg, noise, 0.035)

    d = ImageDraw.Draw(bg, "RGBA")
    if arc_name:
        t = "АРКАНА · " + arc_name.upper()
        f = fit(d, t, 26, W - 200)
        tw = d.textlength(t, font=f)
        d.rounded_rectangle((48, 48, 48 + tw + 44, 98), 25, fill=(10, 14, 22, 150), outline=gold + (220,), width=2)
        d.text((70, 73), t, font=f, fill=gold, anchor="lm")

    y = int(H * 0.60)
    res = "ПОБЕДА" if win else "ПОРАЖЕНИЕ"
    fr = font(118)
    sh = Image.new("RGBA", (W, H), (0, 0, 0, 0))  # свечение надписи
    ImageDraw.Draw(sh).text((64, y), res, font=fr, fill=acc + (200,), anchor="ls")
    sh = sh.filter(ImageFilter.GaussianBlur(22))
    bg.paste(sh, (0, 0), sh)
    d = ImageDraw.Draw(bg, "RGBA")
    d.text((64, y), res, font=fr, fill=acc, anchor="ls")
    sub = f"{hero_name.upper()}  ·  {duration}"
    d.text((68, y + 64), sub, font=fit(d, sub, 42, W - 140), fill=ice2, anchor="ls")
    d.line((68, y + 96, 68 + 120, y + 96), fill=acc + (220,), width=4)
    fk = font(92)
    d.text((66, y + 196), kda, font=fk, fill=(255, 255, 255), anchor="ls")
    d.text((76 + d.textlength(kda, font=fk) + 14, y + 196), "У / С / П", font=font(28, False), fill=(150, 185, 210), anchor="ls")

    vy = y + 240
    col = gold if verdict_kind == "top" else (255, 140, 140) if verdict_kind == "bot" else ice2
    head = {"top": "ЛУЧШИЙ В КОМАНДЕ", "bot": "ХУДШИЙ В КОМАНДЕ"}.get(verdict_kind, "МЕСТО В КОМАНДЕ")
    d.rounded_rectangle((52, vy, W - 52, vy + 200), 40, fill=(8, 14, 24, 170), outline=col + (150,), width=2)
    lx = 96
    if verdict_kind == "top":
        star(d, 128, vy + 104, 46, gold)
        lx = 200
    lab = verdict_label.upper()
    d.text((lx, vy + 74), head, font=font(28, False), fill=(185, 210, 228), anchor="ls")
    d.text((lx, vy + 152), lab, font=fit(d, lab, 74, W - lx - 90), fill=col, anchor="ls")
    d.text((W / 2, H - 44), "@DotaIntellectBot", font=font(32), fill=(140, 185, 215), anchor="ms")

    out = io.BytesIO()
    bg.convert("RGB").save(out, "JPEG", quality=88, optimize=True, progressive=True)
    return out.getvalue()


if __name__ == "__main__":  # пробный рендер без сети
    open("/tmp/c1.jpg", "wb").write(render("juggernaut", "Juggernaut", True, "17/2/13", "44:06", "top", "соло", 1))
    open("/tmp/c2.jpg", "wb").write(render("pudge", "Pudge", False, "3/11/6", "38:12", "bot", "удали игру пж", 2))
    open("/tmp/c3.jpg", "wb").write(render("lion", "Lion", True, "4/6/21", "31:40", "mid", "3-й из 5", 3))
