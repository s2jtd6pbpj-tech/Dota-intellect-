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


FONTS = os.path.join(HERE, "fonts")


def vfont(name, size, weight):
    """Шрифты лежат в репозитории (fonts/, лицензия OFL): Montserrat и Lora Italic."""
    try:
        f = ImageFont.truetype(os.path.join(FONTS, name), size)
        try:
            f.set_variation_by_axes([weight])
        except Exception:
            pass
        return f
    except Exception:
        return font(size, weight >= 600)


def spaced(d, xy, text, f, fill, track, anchor="l"):
    """Текст с разрядкой; anchor: l — от левого края, m — по центру."""
    w = sum(d.textlength(c, font=f) for c in text) + track * (len(text) - 1)
    x, y = xy
    if anchor == "m":
        x -= w / 2
    for c in text:
        d.text((x, y), c, font=f, fill=fill, anchor="ls")
        x += d.textlength(c, font=f) + track
    return w


def dominant(im):
    """Приглушённый главный цвет арта — для тонких акцентов."""
    q = im.convert("RGB").resize((64, 64)).quantize(6)
    pal = q.getpalette()
    cnt = sorted(q.getcolors(), reverse=True)
    best = None
    for n, i in cnt:
        r, g, b = pal[i * 3:i * 3 + 3]
        sat = max(r, g, b) - min(r, g, b)
        if sat > 40 and max(r, g, b) > 70:
            best = (r, g, b)
            break
    r, g, b = best or (200, 200, 210)
    m = (r + g + b) / 3
    return tuple(int(min(255, (c * 0.55 + m * 0.45) * 1.25)) for c in (r, g, b))


def render(short, hero_name, win, kda, duration, verdict_kind, verdict_label, seed=0):
    """Тёмная «аурная» картинка: монохромный текст, арт задаёт настроение.
    verdict_kind: 'top' | 'bot' | 'mid'. Возвращает JPEG (bytes)."""
    rnd = random.Random(seed)
    W, H = 1080, 1350
    white, soft, dim = (244, 240, 234), (200, 196, 190), (150, 146, 142)

    arc_name = None
    art = custom_art(short)
    if art is not None and short in ARCANA:
        arc_name = ARCANA[short]
    if art is None:  # общие картинки для героев без своего арта
        art = custom_art("_win" if win else "_lose")
    if art is None:
        art = hero_art(short)
    tone = dominant(art) if art is not None else (190, 190, 200)

    bg = Image.new("RGB", (W, H), (6, 6, 8))
    if art is not None:
        if art.getchannel("A").getextrema()[0] < 250:  # рендер без фона
            a = art.copy()
            sc = max(W * 1.05 / a.width, H * 0.8 / a.height)
            a = a.resize((round(a.width * sc), round(a.height * sc)), Image.LANCZOS)
            halo = Image.new("RGB", (W, H), (0, 0, 0))
            ImageDraw.Draw(halo).ellipse((W * 0.1, H * 0.05, W * 0.9, H * 0.6), fill=tuple(int(c * 0.35) for c in tone))
            bg = Image.blend(bg, halo.filter(ImageFilter.GaussianBlur(150)), 1.0)
            bg.paste(a, ((W - a.width) // 2, int(H * 0.03)), a)
        else:
            bg.paste(cover(art.convert("RGB"), W, int(H * 0.85)), (0, 0))
    # приглушаем: меньше насыщенности, темнее, контрастнее — «киношный» вид
    gray = bg.convert("L").convert("RGB")
    bg = Image.blend(bg, gray, 0.35)
    bg = bg.point(lambda v: int(255 * ((v / 255) ** 1.25) * 0.92))

    # мягкий свет сверху
    light = Image.new("L", (W, H), 0)
    ImageDraw.Draw(light).ellipse((W * 0.15, -H * 0.35, W * 0.85, H * 0.25), fill=60)
    bg = Image.composite(Image.new("RGB", (W, H), (255, 250, 240)), bg, light.filter(ImageFilter.GaussianBlur(160)))

    # плавный уход в чёрное снизу
    fade = Image.new("L", (1, H))
    for y in range(H):
        t = (y - H * 0.38) / (H * 0.42)
        fade.putpixel((0, y), int(255 * max(0.0, min(1.0, t)) ** 1.15))
    bg = Image.composite(Image.new("RGB", (W, H), (6, 6, 8)), bg, fade.resize((W, H)))

    # затемнение сверху, чтобы подпись арканы читалась
    top = Image.new("L", (1, H))
    for y in range(H):
        top.putpixel((0, y), int(170 * max(0.0, 1 - y / 220) ** 1.5))
    bg = Image.composite(Image.new("RGB", (W, H), (6, 6, 8)), bg, top.resize((W, H)))

    # виньетка
    vig = Image.new("L", (W, H), 0)
    ImageDraw.Draw(vig).ellipse((-W * 0.3, -H * 0.2, W * 1.3, H * 1.2), fill=255)
    bg = Image.composite(bg, Image.new("RGB", (W, H), (0, 0, 0)), vig.filter(ImageFilter.GaussianBlur(160)))

    # пыль в воздухе
    dust = Image.new("RGBA", (W, H), (0, 0, 0, 0))
    dd = ImageDraw.Draw(dust)
    for _ in range(45):
        x, y, r = rnd.uniform(0, W), rnd.uniform(0, H * 0.8), rnd.uniform(0.8, 2.6)
        dd.ellipse((x - r, y - r, x + r, y + r), fill=(255, 250, 240, rnd.randint(40, 130)))
    bg.paste(dust, (0, 0), dust)
    bg = Image.blend(bg, Image.effect_noise((W, H), 22).convert("RGB"), 0.045)  # плёночное зерно

    d = ImageDraw.Draw(bg, "RGBA")
    if arc_name:
        spaced(d, (W / 2, 78), "АРКАНА  ·  " + arc_name.upper(), vfont("Montserrat.ttf", 22, 500), soft + (230,), 5, "m")

    # главное слово — со свечением
    y = int(H * 0.585)
    word = "ПОБЕДА" if win else "ПОРАЖЕНИЕ"
    ft = vfont("Montserrat.ttf", 104 if win else 88, 250)
    glow = Image.new("RGBA", (W, H), (0, 0, 0, 0))
    spaced(ImageDraw.Draw(glow), (W / 2, y), word, ft, tone + (190,), 22, "m")
    glow = glow.filter(ImageFilter.GaussianBlur(26))
    bg.paste(glow, (0, 0), glow)
    d = ImageDraw.Draw(bg, "RGBA")
    spaced(d, (W / 2, y), word, ft, white, 22, "m")

    meta = f"{hero_name.upper()}   ·   {duration}"
    spaced(d, (W / 2, y + 62), meta, vfont("Montserrat.ttf", 26, 500), soft, 7, "m")
    d.line((W / 2 - 40, y + 104, W / 2 + 40, y + 104), fill=tone + (200,), width=2)
    spaced(d, (W / 2, y + 196), kda.replace("/", " / "), vfont("Montserrat.ttf", 70, 300), white, 6, "m")

    head = {"top": "ЛУЧШИЙ В КОМАНДЕ", "bot": "ХУДШИЙ В КОМАНДЕ"}.get(verdict_kind, "МЕСТО В КОМАНДЕ")
    spaced(d, (W / 2, y + 290), head, vfont("Montserrat.ttf", 22, 500), dim, 8, "m")
    lab = verdict_label if verdict_kind != "mid" else verdict_label
    fl = vfont("Lora-Italic.ttf", 92, 500)
    while d.textlength(lab, font=fl) > W - 160 and fl.size > 40:
        fl = vfont("Lora-Italic.ttf", fl.size - 6, 500)
    lg = Image.new("RGBA", (W, H), (0, 0, 0, 0))
    ImageDraw.Draw(lg).text((W / 2, y + 400), lab, font=fl, fill=tone + (170,), anchor="ms")
    lg = lg.filter(ImageFilter.GaussianBlur(20))
    bg.paste(lg, (0, 0), lg)
    d = ImageDraw.Draw(bg, "RGBA")
    d.text((W / 2, y + 400), lab, font=fl, fill=white, anchor="ms")
    if verdict_kind == "top":
        star(d, W / 2, y + 440, 11, tone)

    spaced(d, (W / 2, H - 46), "DOTA INTELLECT", vfont("Montserrat.ttf", 20, 500), dim, 10, "m")
    out = io.BytesIO()
    bg.save(out, "JPEG", quality=90, optimize=True, progressive=True)
    return out.getvalue()


if __name__ == "__main__":  # пробный рендер без сети
    open("/tmp/c1.jpg", "wb").write(render("juggernaut", "Juggernaut", True, "17/2/13", "44:06", "top", "соло", 1))
    open("/tmp/c2.jpg", "wb").write(render("pudge", "Pudge", False, "3/11/6", "38:12", "bot", "удали игру пж", 2))
    open("/tmp/c3.jpg", "wb").write(render("lion", "Lion", True, "4/6/21", "31:40", "mid", "3-й из 5", 3))
