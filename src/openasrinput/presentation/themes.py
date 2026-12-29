"""Canonical palettes shared by the settings preview and native IPC consumer."""

import re
import unicodedata

COLOR_FIELDS = (
    "background",
    "surface",
    "border",
    "text",
    "muted",
    "keyText",
    "waveStart",
    "accent",
    "accentBackground",
    "successBackground",
    "successText",
)

THEMES = {
    "github": {
        "title": "GitHub",
        "description": "清晰克制的中性色与蓝色强调。",
        "light": (
            "ffffff",
            "f6f8fa",
            "d0d7de",
            "1f2328",
            "656d76",
            "57606a",
            "2da9a0",
            "0969da",
            "ddf4ff",
            "dafbe1",
            "1a7f37",
        ),
        "dark": (
            "0d1117",
            "161b22",
            "30363d",
            "e6edf3",
            "8b949e",
            "b1bac4",
            "3fb9a8",
            "58a6ff",
            "172d45",
            "163325",
            "3fb950",
        ),
    },
    "material": {
        "title": "Material",
        "description": "柔和圆角、浅色表面与青绿到靛蓝的操作色。",
        "light": (
            "ffffff",
            "f8fafc",
            "dbe4ee",
            "1e293b",
            "64748b",
            "475569",
            "38b8ab",
            "6366f1",
            "eef2ff",
            "ecfdf5",
            "15803d",
        ),
        "dark": (
            "171923",
            "222533",
            "363b50",
            "edf0f9",
            "a1a8bd",
            "c3c9dc",
            "5dd6c1",
            "a5a6ff",
            "30314f",
            "193b32",
            "6ee7b7",
        ),
    },
    "nord": {
        "title": "Nord · 冰川蓝",
        "description": "雾蓝与冰川青，安静清爽的北欧配色。",
        "light": (
            "eceff4",
            "e5e9f0",
            "c2cbd9",
            "2e3440",
            "596579",
            "4c566a",
            "8fbcbb",
            "405f87",
            "d8e4ef",
            "dce9dd",
            "4d7151",
        ),
        "dark": (
            "2e3440",
            "3b4252",
            "4c566a",
            "eceff4",
            "b9c6da",
            "d8dee9",
            "8fbcbb",
            "91cedf",
            "434c5e",
            "3e554c",
            "a3be8c",
        ),
    },
    "rose-pine": {
        "title": "Rosé Pine · 松木玫瑰",
        "description": "奶油纸色与柔和玫瑰，暗色模式呈现深紫夜色。",
        "light": (
            "faf4ed",
            "fffaf3",
            "e5dacf",
            "575279",
            "645f7d",
            "6e6a86",
            "56949f",
            "93425c",
            "f2dfdf",
            "e2ebe1",
            "4b7462",
        ),
        "dark": (
            "191724",
            "26233a",
            "403d52",
            "e0def4",
            "a09bb7",
            "bcb8d1",
            "9ccfd8",
            "ebbcba",
            "403040",
            "2d4545",
            "9ccfd8",
        ),
    },
}


V1_FIELDS = ("bg", "subtle", "line", "text", "muted", "accent", "active")


def expand(values):
    bg, surface, border, text, muted, accent, active = values
    return bg, surface, border, text, muted, text, muted, accent, active, active, accent


for key, title, light, dark in (
    ("evergreen", "Evergreen · 常青", "ffffff f6f6f4 dedfdb 2e302e 646862 286558 e4ede9",
     "222423 1c1e1d 424642 edece8 b4b8b3 93d1bb 2b403a"),
    ("localasr-blue", "LocalASR Blue · 经典蓝", "ffffff f3f5fa dbe2ed 202b42 596981 575bce eeefff",
     "1b2030 131824 343d53 e7ecf6 a4b0c6 a5adff 303955"),
    ("rice-paper", "Rice Paper · 宣纸", "fffdf5 f5f0e4 dcd4c4 392f29 756353 92502f f5e5d7",
     "29231f 211d1a 50453c f6ebdd c6b7a6 efb58e 503728"),
    ("tidal-ink", "Tidal Ink · 潮墨", "fafcfe eef4fa cddce8 183450 526d82 155e96 dcecf9",
     "142334 0e1b2b 344960 e1efff a2bad2 88caff 1f405c"),
    ("bamboo", "Bamboo · 竹影", "fbfdf8 eff4eb cddac9 253829 536b57 356644 e0eedc",
     "18261e 111e18 394e40 e5f3e9 acc5b2 95d3a6 2a4935"),
    ("wisteria", "Wisteria · 紫藤", "fdfaff f4eff8 e0d5e9 392d47 705e80 744594 eedff8",
     "271e32 1e1827 4d3c5e f4eafa c4adcf d5a9f7 48315d"),
):
    THEMES[key] = {
        "title": title, "description": "", "light": expand(light.split()), "dark": expand(dark.split())
    }


def validate_custom(custom):
    if not isinstance(custom, dict) or len(custom) > 32:
        raise ValueError("最多保存 32 个自定义主题")
    names = set(THEMES)
    for theme in THEMES.values():
        names.update(part.strip().casefold() for part in theme["title"].split("·"))
        names.add(theme["title"].casefold())
    for key, theme in custom.items():
        if (
            not re.fullmatch(r"custom-[a-f0-9-]{32,36}", key)
            or not isinstance(theme, dict)
            or theme.keys() != {"version", "name", "light", "dark"}
            or type(theme["version"]) is not int or theme["version"] != 1
            or not isinstance(theme["name"], str)
            or not re.fullmatch(r"[\w ·.-]{1,48}", theme["name"])
        ):
            raise ValueError("自定义主题无效")
        name = unicodedata.normalize("NFKC", theme["name"]).strip().casefold()
        if not name or name in names:
            raise ValueError("主题名称已使用")
        names.add(name)
        for mode in ("light", "dark"):
            colors = theme[mode]
            if (not isinstance(colors, dict) or colors.keys() != set(V1_FIELDS)
                    or not all(isinstance(c, str) and re.fullmatch("#[a-fA-F0-9]{6}", c)
                               for c in colors.values())):
                raise ValueError("自定义主题无效")


def palette(theme, mode, custom=None):
    if custom and theme in custom:
        return dict(zip(COLOR_FIELDS, expand(custom[theme][mode][key] for key in V1_FIELDS)))
    return dict(zip(COLOR_FIELDS, ("#" + value for value in THEMES[theme][mode])))


def public_themes():
    return [
        {
            "id": key,
            "title": value["title"],
            "description": value["description"],
            "light": palette(key, "light"),
            "dark": palette(key, "dark"),
        }
        for key, value in THEMES.items()
    ]
