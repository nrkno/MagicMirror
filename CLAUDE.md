# MagicMirror — Oslo Edition

Custom MagicMirror setup for a display behind a physical mirror. Oslo-focused: local time, Ruter public transport departures, Norwegian holidays, and weather.

Upstream: [MagicMirrorOrg/MagicMirror](https://github.com/MagicMirrorOrg/MagicMirror). Fork lives at `nrkno/MagicMirror`.

## Project goals

- Display Ruter departures for a specific stop (coordinates-based)
- Oslo clock, Norwegian holidays calendar, later: Yr weather
- Keep the UI minimal — no clutter, dark mirror aesthetic

## Running the app

### First time setup

```sh
npm run install-mm
```

Use `install-mm` instead of plain `npm install` — it omits dev dependencies and avoids engine version conflicts with ESLint plugins that require a newer Node patch than what's installed.

### On macOS (local dev)

```sh
npm run server
```

Then open http://localhost:8080 in any browser. No Electron needed.

If port 8080 is in use, find and kill the occupying process first:
```sh
lsof -ti :8080 | xargs kill
npm run server
```

To open a native Electron window instead of the browser:
```sh
./node_modules/.bin/electron js/electron.js
```

### The mirror machine

The mirror runs on a **Lenovo ThinkStation P3 Tiny Gen 2** (x86-64, Ubuntu 26.04), not a Raspberry Pi. The repo lives at `~/Desktop/MagicMirror`.

From a terminal in the desktop session (not over SSH):
```sh
npm start
```

This runs `start:wayland` (Ubuntu's default). If the desktop runs X11, use `npm run start:x11`.

### Headless, for testing (e.g. over SSH)

`npm start` fails without a display. Use Xvfb:
```sh
xvfb-run -a env DISPLAY=:99 ELECTRON_OZONE_PLATFORM_HINT=x11 ./node_modules/.bin/electron . --no-sandbox
```
Requires `apt install xvfb`. Xvfb is a virtual screen, so nothing appears on a monitor. To see the page from your Mac, tunnel the port and open http://localhost:8080:
```sh
ssh -L 8080:localhost:8080 <user>@<mirror-host>
```
If the old layout shows up, a local MagicMirror server on the Mac is probably answering instead of the tunnel. Stop it (`lsof -ti :8080`) or open http://127.0.0.1:8080.

### Autostart (survives power loss)

1. **BIOS:** press F1 at boot, set **Power → After Power Loss → Power On**. Without this the PC stays off after a power cut.
2. **Ubuntu:** turn on automatic login (Settings → System → Users), and turn off screen lock and screen blanking (Settings → Power).
3. **Service:** from a terminal in the desktop session:
   ```sh
   mkdir -p ~/.config/systemd/user
   cp scripts/magicmirror.service ~/.config/systemd/user/
   systemctl --user daemon-reload
   systemctl --user enable --now magicmirror.service
   ```
   The service file assumes the repo is at `~/Desktop/MagicMirror`. Adjust the paths in it if not.

Useful commands:
```sh
systemctl --user status magicmirror     # is it running?
journalctl --user -u magicmirror -f     # live logs
systemctl --user restart magicmirror    # after git pull or config changes
```

After changing `scripts/magicmirror.service`, copy it to `~/.config/systemd/user/` again and run `systemctl --user daemon-reload`. The service file in the repo is only a template; systemd reads the copy.

The service waits up to 60 s for DNS (`ExecStartPre`) before starting. User services cannot order after `network-online.target`, and without the wait the first Yr/Ruter fetches fail at boot and data only shows after the modules' 1-minute retry.

### Display: portrait on the 4K TV

The TV is a Samsung 43" 4K, used in portrait, at 3840x2160@30 Hz (the TV's preferred mode). The session is GNOME on Wayland, so `xrandr` does not work. Settings are saved in `~/.config/monitors.xml` on the mirror (a copy of the working file is below).

Gotchas learned the hard way:
- **Rotation names differ.** `monitors.xml` and the live D-Bus API (`org.gnome.Mutter.DisplayConfig`) use opposite names for the same turn. The upright portrait setting is `<rotation>left</rotation>` in the file and transform `1` in `ApplyMonitorsConfig`.
- **Match the monitor serial.** The file only applies if the connector, vendor, product and serial match the connected TV. Get them from `GetCurrentState`. A config for a previous monitor is silently ignored.
- **Over SSH, apply changes with method `1` (temporary).** Method `2` (persistent) makes GNOME show a "Keep changes?" dialog on the screen and revert after about 20 s if nobody clicks it. Write `monitors.xml` yourself to make a change survive reboots.
- Over SSH, set `DBUS_SESSION_BUS_ADDRESS=unix:path=/run/user/1000/bus` before using `gdbus`. Get the current serial from `GetCurrentState` (first value) for `ApplyMonitorsConfig`.

```xml
<monitors version="2">
  <configuration>
    <layoutmode>logical</layoutmode>
    <logicalmonitor>
      <x>0</x>
      <y>0</y>
      <scale>1</scale>
      <primary>yes</primary>
      <transform>
        <rotation>left</rotation>
        <flipped>no</flipped>
      </transform>
      <monitor>
        <monitorspec>
          <connector>HDMI-1</connector>
          <vendor>SAM</vendor>
          <product>SAMSUNG</product>
          <serial>0x01000e00</serial>
        </monitorspec>
        <mode>
          <width>3840</width>
          <height>2160</height>
          <rate>30.000</rate>
        </mode>
      </monitor>
    </logicalmonitor>
  </configuration>
</monitors>
```

The portrait layout is a 9:16 column that fills the screen height, so it scales to 4K without changes.

## Config

Config lives at `config/config.js`. Create it from the sample if it doesn't exist:
```
cp config/config.js.sample config/config.js
```

Key settings for this setup:
- Timezone: `Europe/Oslo`
- Language: `nb` (Norwegian Bokmål) or `en`
- Norwegian holiday calendar:
  `https://calendar.google.com/calendar/ical/nb.norwegian%23holiday%40group.v.calendar.google.com/public/basic.ics`

## Custom modules

Custom modules go in `modules/`. Each module is a directory:
```
modules/
  MMM-RuterDepartures/
    MMM-RuterDepartures.js   # module definition (browser-side)
    node_helper.js           # server-side helper (optional, for API calls)
    MMM-RuterDepartures.css  # styles
```

### Ruter departures module (in progress)

Target stop: coordinates `59.932267, 10.724083` (configurable in `config/config.js`).

Ruter's public API endpoint for stop discovery and departures:
- Stop by coordinates: `https://api.ruter.no/v2/travel/getStopsByCoordinates/?X=<lat>&Y=<lon>&proposals=1`
- Departures: `https://api.ruter.no/v2/travel/getdepartures/<stopId>`

The module should fetch from `node_helper.js` (server side) and pass results to the frontend module for rendering — do not embed the Ruter monitor website (`mon.ruter.no`) in an iframe.

## Node / npm

Node 24 via nvm is required. The system Node on Linux was too old — install nvm and `nvm use 24` before running `npm install`.

## Repo hygiene

- `config/config.js` is safe to commit as long as it contains no secrets (API keys, tokens). The current Oslo config has none, so commit it freely.
- If you add a private API key later, use `config/config.js.template` instead — put `${MY_SECRET}` placeholders in it and MagicMirror will compile it to `config.js` at startup using environment variables. Commit the template, not the compiled file.
- `modules/` third-party modules should each be gitignored or tracked separately
- Keep `node_modules/` out of commits (already in `.gitignore`)
- Never open pull requests against upstream (MagicMirrorOrg). GitHub defaults to upstream for forks, so always pass `--repo nrkno/MagicMirror` to `gh pr create`, or choose the fork as base on the website.
