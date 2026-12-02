"""Картинка-итог для уведомления после игры (рисуется в GitHub Actions).

Победа на герое с арканой — арт арканы (картинка предмета с Торговой площадки Steam).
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


def render(short, hero_name, win, kda, duration, verdict_kind, verdict_label, seed=0):
    """verdict_kind: 'top' | 'bot' | 'mid'. Возвращает JPEG (bytes)."""
    rnd = random.Random(seed)
    ice, ice2, red = (127, 212, 255), (200, 238, 255), (255, 110, 110)
    acc = ice if win else red
    bg = Image.new("RGB", (W, H), (8, 16, 26))
    g = ImageDraw.Draw(bg)
    for y in range(H):  # ледяной градиент
        t = y / H
        g.line([(0, y), (W, y)], fill=(int(8 + 10 * t), int(16 + 30 * t), int(26 + 46 * t)))
    arc, arc_name = arcana_art(short) if win else (None, None)
    art = arc or hero_art(short)
    ah = 760
    if art is not None:
        if arc is not None:  # аркана: размытый фон из того же арта + крупная картинка в золотой рамке
            back = cover(art.convert("RGB"), W, ah).filter(ImageFilter.GaussianBlur(28))
            back = Image.blend(back, Image.new("RGB", back.size, (8, 16, 26)), 0.45)
            bg.paste(back, (0, 0))
            transparent = art.getchannel("A").getextrema()[0] < 250
            a = art.copy()
            sc = min(900 / a.width, 430 / a.height)
            a = a.resize((round(a.width * sc), round(a.height * sc)), Image.LANCZOS)
            x, y0 = (W - a.width) // 2, 112 + (430 - a.height) // 2
            glow = Image.new("RGBA", (W, ah), (0, 0, 0, 0))
            ImageDraw.Draw(glow).rounded_rectangle((x - 30, y0 - 30, x + a.width + 30, y0 + a.height + 30), 60, fill=(255, 205, 90, 120))
            glow = glow.filter(ImageFilter.GaussianBlur(40))
            bg.paste(glow, (0, 0), glow)
            if transparent:
                bg.paste(a, (x, y0), a)
            else:
                m = Image.new("L", a.size, 0)
                ImageDraw.Draw(m).rounded_rectangle((0, 0, a.width - 1, a.height - 1), 34, fill=255)
                bg.paste(a.convert("RGB"), (x, y0), m)
                ImageDraw.Draw(bg).rounded_rectangle((x - 3, y0 - 3, x + a.width + 2, y0 + a.height + 2), 36, outline=(255, 205, 90), width=5)
        else:
            a = cover(art, W, ah)
            if a.mode == "RGBA" and a.getchannel("A").getextrema()[0] < 250:  # прозрачный рендер
                glow = Image.new("RGBA", (W, ah), (0, 0, 0, 0))
                ImageDraw.Draw(glow).ellipse((140, 80, W - 140, ah - 20), fill=acc + (70,))
                bg.paste(glow.filter(ImageFilter.GaussianBlur(100)), (0, 0), glow.filter(ImageFilter.GaussianBlur(100)))
            if not win:
                a = Image.blend(a, Image.new("RGBA", a.size, (20, 20, 28, 255)).convert(a.mode), 0.25) if a.mode == "RGBA" else a
            bg.paste(a, (0, 0), a if a.mode == "RGBA" else None)
    # затемнение снизу картинки, чтобы текст читался
    fade = Image.new("L", (1, H))
    for y in range(H):
        fade.putpixel((0, y), 0 if y < ah - 320 else min(255, int((y - (ah - 320)) / 320 * 255)))
    fade = fade.resize((W, H))
    base = Image.new("RGB", (W, H), (10, 24, 40))
    for y in range(H):
        t = y / H
        ImageDraw.Draw(base).line([(0, y), (W, y)], fill=(int(8 + 10 * t), int(16 + 30 * t), int(26 + 46 * t)))
    bg = Image.composite(base, bg, fade)
    d = ImageDraw.Draw(bg, "RGBA")
    for _ in range(70):  # снежинки
        x, y, r = rnd.uniform(0, W), rnd.uniform(0, H), rnd.uniform(1.5, 4.5)
        d.ellipse((x - r, y - r, x + r, y + r), fill=(230, 245, 255, rnd.randint(60, 170)))
    # плашка арканы
    if arc_name:
        t = "АРКАНА · " + arc_name.upper()
        f = fit(d, t, 30, W - 160)
        tw = d.textlength(t, font=f)
        d.rounded_rectangle((W / 2 - tw / 2 - 26, 36, W / 2 + tw / 2 + 26, 92), 28, fill=(255, 205, 90, 235))
        d.text((W / 2, 64), t, font=f, fill=(40, 24, 0), anchor="mm")
    y = 650
    d.text((70, y), "ПОБЕДА" if win else "ПОРАЖЕНИЕ", font=font(104), fill=acc, anchor="ls")
    d.text((72, y + 62), f"{hero_name.upper()}  ·  {duration}", font=fit(d, f"{hero_name.upper()}  ·  {duration}", 44, W - 150), fill=ice2, anchor="ls")
    d.text((72, y + 150), kda, font=font(84), fill=(255, 255, 255), anchor="ls")
    d.text((76 + d.textlength(kda, font=font(84)) + 18, y + 150), "У / С / П", font=font(30, False), fill=(150, 190, 215), anchor="ls")
    # вердикт
    vy = y + 210
    d.rounded_rectangle((60, vy, W - 60, vy + 190), 36, fill=(255, 255, 255, 22), outline=acc + (160,), width=3)
    if verdict_kind == "top":
        star(d, 130, vy + 105, 50, (255, 205, 90))
        lab = verdict_label.upper()
        d.text((200, vy + 70), "ЛУЧШИЙ В КОМАНДЕ", font=font(30, False), fill=(200, 225, 240), anchor="ls")
        d.text((200, vy + 145), lab, font=fit(d, lab, 72, W - 300), fill=(255, 225, 140), anchor="ls")
    elif verdict_kind == "bot":
        lab = verdict_label.upper()
        d.text((110, vy + 70), "ХУДШИЙ В КОМАНДЕ", font=font(30, False), fill=(200, 225, 240), anchor="ls")
        d.text((110, vy + 145), lab, font=fit(d, lab, 72, W - 220), fill=(255, 150, 150), anchor="ls")
    else:
        d.text((110, vy + 70), "МЕСТО В КОМАНДЕ", font=font(30, False), fill=(200, 225, 240), anchor="ls")
        d.text((110, vy + 145), verdict_label.upper(), font=fit(d, verdict_label.upper(), 72, W - 220), fill=ice2, anchor="ls")
    d.text((W / 2, H - 40), "@DotaIntellectBot", font=font(34), fill=(150, 200, 230), anchor="ms")
    out = io.BytesIO()
    bg.convert("RGB").save(out, "JPEG", quality=86, optimize=True, progressive=True)
    return out.getvalue()


if __name__ == "__main__":  # пробный рендер без сети
    open("/tmp/c1.jpg", "wb").write(render("juggernaut", "Juggernaut", True, "17/2/13", "44:06", "top", "соло", 1))
    open("/tmp/c2.jpg", "wb").write(render("pudge", "Pudge", False, "3/11/6", "38:12", "bot", "удали игру пж", 2))
    open("/tmp/c3.jpg", "wb").write(render("lion", "Lion", True, "4/6/21", "31:40", "mid", "3-й из 5", 3))
