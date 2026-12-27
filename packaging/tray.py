"""Optional session tray. Use system GI, outside the dictation process."""

import subprocess

import gi

gi.require_version("Gtk", "3.0")
from gi.repository import Gtk  # noqa: E402


def launch(_item, mode):
    subprocess.Popen(["/usr/bin/openasrinput", "settings", mode])


menu = Gtk.Menu()
for label, mode in (("设置页面-本地", "--local"), ("设置页面-远程", "--remote")):
    item = Gtk.MenuItem(label=label)
    item.connect("activate", launch, mode)
    menu.append(item)
menu.show_all()
try:
    gi.require_version("AyatanaAppIndicator3", "0.1")
    from gi.repository import AyatanaAppIndicator3 as Indicator
except (ImportError, ValueError):
    icon = Gtk.StatusIcon.new_from_icon_name("openasrinput")
    icon.set_tooltip_text("OpenASRInput")
    icon.connect("activate", launch, "--local")
    icon.connect("popup-menu", lambda *_: menu.popup_at_pointer(None))
else:
    icon = Indicator.Indicator.new(
        "openasrinput", "openasrinput", Indicator.IndicatorCategory.APPLICATION_STATUS
    )
    icon.set_menu(menu)
    icon.set_status(Indicator.IndicatorStatus.ACTIVE)
Gtk.main()
