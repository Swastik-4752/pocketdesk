# PocketDesk

Use your Windows laptop from your own phone: Claude Code, files, a live screen, and the **Jarvis** voice assistant.
Only your own paired devices can get in, over your private Tailscale network. It uses **no** claude.ai Remote Control.

```
Phone (PocketDesk app) ──Tailscale, your private network──► Laptop: PocketDesk (127.0.0.1:8765)
                                                              ├─ Claude Code on the account you pick per session
                                                              ├─ your files (key and login files are blocked)
                                                              ├─ the live screen
                                                              └─ Jarvis, over a private Windows pipe
```

| Read this | For |
|---|---|
| **[SETUP.md](SETUP.md)** | Installing everything, step by step |
| [HOW-IT-WORKS.md](HOW-IT-WORKS.md) | How the parts fit together, with diagrams, and what they cost in memory |
| [CHANGES.md](CHANGES.md) | What is new |
| [jarvis/README.md](jarvis/README.md) | Jarvis itself |

| Folder | What is in it |
|---|---|
| `pocketdesk/` | The server (`server.js`, `lib/`), the phone page (`public/`), the live screen helper (`live/`) and tests |
| `jarvis/` | The Jarvis voice assistant (Electron) |
| `scripts/` | Start, automatic start, Tailscale and lid settings |

## Home and everyday things

- **Home** opens first: battery, memory, Claude and Jarvis at a glance, chats that wait for you, your favourite buttons (**Edit** picks them) and your routines.
- **Search** looks through file names, chats, projects, saved prompts, routines and actions at once. Words can be parts of names or folders. Windows' own folders and blocked files are left out. The list of names stays in memory for 3 minutes after the last search and is never saved.
- **Routines** run several steps with one tap or at a set time: ask Jarvis, open a link, run a command, start Claude, notify you, wait, lock or sleep. A routine stops at the first step that fails and tells you. Set times need the laptop on and awake; more than 10 minutes late is skipped. The panic button switches all set times off.
- **Today** shows Claude's chats, changed files and commits in your git projects, and alerts. The same goes out as one notification each evening (21:00; change it or turn it off on that page).
- **Photo backup** copies the phone's photos to `Pictures\Phone photos\<phone>\<year-month>`. Nothing is replaced or deleted. Pick the camera folder once; new photos are then copied each time you open PocketDesk, while it is on the screen. The phone may ask for permission again, and Home then shows a **Copy** button. Browsers that cannot open folders (all iPhones) pick the photos by hand; ones already copied are skipped.
- **Talk to Claude**: the microphone in a chat keeps listening, and a pause of about two seconds sends what you said. Say "stop listening" to end it. **⋯ → Read answers aloud** reads the replies, without the code. Permissions are always answered by tapping, never by voice.
- **Shortcuts**: hold the PocketDesk icon on the home screen for Live screen, Jarvis, New chat and Search. Icons added before this version may need to be removed and added again.
- **Look** (Laptop → Look): light, dark or like the phone, six colours, and the order of the tabs. The first tab opens first. Kept per phone.

## Using it

- **Start long work from PocketDesk, not from the desktop app**, so your phone can follow it. Use the **Claude** tab → **New chat**, pick a folder, and type the task. This works on the laptop too.
- When Claude needs permission, asks a question, or has a plan for you, you get a notification. Answer it on the phone.
- A session pauses after 20 idle minutes to save memory. Send a message and it continues where it left off.
- **New session:** pick the folder, the **account**, the **model** (the same list as the desktop app: Default, Opus, Fable, Sonnet, Haiku) and the **effort** (Low → Max).
- **Claude → Usage**: each account's 5-hour and weekly limits, with reset times. Checking sends no message, so it uses none of your limit.
- **Claude → From PC**: every Claude Code chat on the laptop (desktop app and terminal, all accounts), newest first. Open one to read the whole chat, then press **Continue on this phone**. Pick the account it continues on: the accounts share one chat history, so PocketDesk can only guess which one ran it.
  - **"switch to phone"**: once it's turned on (laptop → Setup → card 4 → **Turn on for all accounts**), typing `switch to phone` (or `move to mobile`, `continue on phone`…) in any laptop chat moves that chat to PocketDesk and buzzes the phone. That message is not sent to Claude. It works in chats started after turning it on. To come back to the laptop, run `/resume` there (or `claude --resume <id>`). Don't type in both places at once.
  - A paused phone session has a **👤 Account** button to continue it on another account.
- **Files** tab: view, edit, upload and download in the folders set in `config.json`. Private keys and Claude login files stay blocked.
  - **Files → Photos**: shortcuts (Pictures, Screenshots, Camera Roll, Videos, Downloads, Desktop), and **Add → Show as photos** opens any folder as a grid, newest first. Tap a photo for full screen; swipe or use ‹ › to move between them. Videos play and seek in the page. Formats the phone can't play (HEIC, AVI, WMV…) show a preview with a download button. Thumbnails are made with ffmpeg and kept in `pocketdesk/data/thumbs` (deleted after 30 days).
- **Files → Projects** (or **Add → Open as a project** in a folder): pick a project, then:
  - **Type a command**: any one-line command, run in that folder in `cmd` or PowerShell (pick at the right). Recent ones are kept as chips. If the command asks something ("Proceed? (y/N)"), type the answer in the box at the bottom of its screen. Each typed command is written to the activity log. To turn typing off, set `"allowCustomCommands": false` in the config.
  - **Run**: buttons for the folder's own `package.json` scripts (`dev`, `test`, `build`…), `npm install`, and any `quickCommands` from the config. The output shows live, and you get a notification when a long command finishes or one fails. **Stop** ends the command and everything it started.
  - **Open a dev server on the phone**: once `npm run dev` prints its port, press **📱 Open port … on phone**. Tailscale shares it at `https://<your laptop>.ts.net:<port+10000>` (port 3000 becomes 13000), reachable only from your own devices. Sharing ends by itself when the dev server stops.
  - **Git**: branch, changed files, tap a file for its diff, tick to stage, commit ("staged" or "everything"), pull (fast-forward only), and push (asks first). Discard, reset, stash and force-push are left out on purpose.
- **Laptop** tab: battery, temperature, memory, disk, plus lock and sleep buttons. Remember the phone **cannot wake** a sleeping laptop.
  - **Alerts on the phone**: battery low (default 20%, plus a critical alert at 10%), charger pulled out, too hot (default 90°C), internet back after an outage, laptop woke up / PocketDesk restarted. Some laptops only have a slow board sensor, so take temperature alerts as rough.
  - **Security**: a **PIN lock**. After the idle time you pick (default 15 min) the phone asks for the PIN. 5 wrong tries block it for 15 minutes; 10 unpair it. The laptop itself never asks.
  - **Activity log**: everything done through PocketDesk (files saved, commands run, commits, pushes, Claude sessions, PIN tries, alerts) with time and device. It is kept in `pocketdesk/data/activity.jsonl`.

## Jarvis tab

Jarvis sleeps when you don't use it. Ask something and it opens by itself in a few seconds. Change this under **More → Settings → Sleep**.

Four pages: **Chat** (talk or type, watch its steps, stop it, answer its questions, see the screen), **Music** (player, lyrics, captions), **Controls** (volume, brightness, Wi-Fi, notch and more) and **More** (web, email drafts, projects, GitHub, news, past chats, memory, activity, settings). API keys are only typed on the laptop. If Jarvis is closed, **Open Jarvis** starts it. PocketDesk reaches Jarvis over a private Windows pipe with a secret made at each start, so nothing new is on the network and pairing, the login check and the PIN lock all apply. The microphone button uses the phone browser's own speech recognition (in Chrome, Google's).

## Phone remote extras

- **Allow / Deny right on the notification.** When Claude asks "Allow Bash?", the phone alert has Allow and Deny buttons, so you don't need to open the app. Each button works once, and only for that one request. If PocketDesk is PIN-locked, tapping a button opens the app for the PIN. To skip that, turn on Laptop → Security → "Allow / Deny on notifications work while PocketDesk is locked".
- **Done / stuck alerts** (Laptop → Alerts → Claude):
  - A laptop chat (desktop app or terminal) finished.
  - A laptop chat has been sitting on one step for a few minutes. Usually it is waiting for you to approve something on the laptop.
  - A phone session made no progress for a while.
- **Saved prompts** (lightning button): a row of buttons on the Claude tab. Tap one to start a new session with that prompt, in its saved folder if it has one. In an open chat, the lightning button puts the prompt in the message box. Edit them at Claude → Saved prompts → Edit, or press "Save as a button" on the New session screen.
- **📷 Photos to Claude:** in a chat or on New session, add up to 4 photos from the camera or gallery. They are shrunk on the phone first, then shown in the chat.
- **Laptop tab → Control the laptop:**
  - **Live screen:** the laptop's screen as live video, like Chrome Remote Desktop. Press **Control** and type your PIN to use the laptop: tap to click, hold for right-click, hold and slide to drag, two fingers to scroll, pinch to zoom, plus the phone keyboard and shortcut keys. The hand button switches to mouse mode (slide to move the pointer). Quality is under **⋯**: Data saver, Smooth or Sharp. On a slow connection the picture gets lighter while you scroll, so it does not fall behind, and turns sharp again when you stop.
    - **Touchpad gestures:** three fingers sideways switch apps, up shows all windows, down shows the desktop, a three-finger tap opens search; four fingers sideways change desktop. If the phone keeps three-finger swipes for itself, press **Swipe**: one finger then does the three-finger gestures and two fingers sideways change desktop; a tap still clicks. The full list is under **⋯ → Gestures**.
    - **Voice:** speak and it is typed on the laptop, in English/Hinglish, Hindi or Marathi. Set phrases press keys ("press enter", "delete that", "copy that"; list under **⋯ → Voice commands**), and "Jarvis, ..." asks Jarvis instead. Buttons for deleting, moving and selecting appear while it listens, and "delete last three words" or "go left two words" work too. The phone browser turns speech into text (in Chrome, Google does).
    - **Jarvis:** the Jarvis button opens it beside the live picture: ask, watch it work, answer its questions or stop it. The laptop button on the Jarvis tab opens the same view.
    - **Point:** draw a circle around something. A red box shows it on the laptop and your next question to Jarvis is about it. The box goes away 8 seconds after you ask, or when you close Jarvis without asking.
    - **Sound:** the laptop's sound on the phone (only with live video). It is silent while the phone's microphone listens.
    - **Game:** a joystick and buttons that press WASD or arrow keys and move the mouse. Games with anti-cheat may ignore it.
    - **Private:** the laptop's own screen turns black, its pointer disappears and its keyboard and mouse stop, while the phone goes on as normal. It stays that way, awake, when you leave the live screen. At the laptop, Windows + L locks Windows and ends it. If PocketDesk stops, it locks Windows first.
      In Private the app-switching gestures open a list of windows on the phone, because Windows' own switcher would show on the laptop. The taskbar works from the phone and stays hidden on the laptop. The Start menu, search and notifications do show there while they are open, at the lowest brightness, because Windows keeps them above every app. The power button also still works. While it is on, `data/live/private.log` keeps counts (taps, pictures, blocked keys), never what was typed.
    - A locked Windows cannot be shown or unlocked from the phone, so use Private in place of locking.
    - While a window that runs as administrator (such as Task Manager) is in front, Windows ignores the phone. PocketDesk says so, and the next tap opens a list to choose another window. If it only came up because you closed or minimised the window before it, PocketDesk moves on to the next normal window by itself.
    - Control needs a PIN (Laptop → Security) and switches off after 10 minutes without a touch. One device can watch at a time. Opening the screen and switching control on or off are in the activity log.
    - If video cannot connect, it sends quick pictures instead. **Simple pictures** under **⋯** is the old view.
    - It cannot show or control the Windows lock screen, admin permission pop-ups or apps running as administrator. It shows nothing with the lid closed and no monitor.
    - The video helper (`pocketdesk/live/`) runs on the Electron that comes with Jarvis (so `jarvis` must be installed), only while the screen is open.
  - **Clipboard:** get what is copied on the laptop (text or a picture), or put text on the laptop clipboard.
  - **Send to laptop:** files and photos go to `Downloads\From phone`. A link can open in the laptop browser, go to the laptop clipboard, be added to `Notes from phone.md`, or be sent to Claude. In any phone app, **Share → PocketDesk** lands on this screen. That needs PocketDesk on the home screen; Chrome may take a day to show it, or you can remove and re-add the app.
  - **Find my laptop:** an alarm at full volume for 1 minute (your volume comes back afterwards), plus its Wi-Fi name, addresses and battery.
- **Restart / Shut down** (Laptop → Power): the phone asks for the PIN again. Each waits 1 minute and can be cancelled. After a restart, PocketDesk comes back only once someone signs in to Windows. After a shutdown, the phone cannot turn the laptop on.
- **Login alerts:** you get a notification when:
  - a new device pairs;
  - an unpaired device reaches the pairing page (with its Tailscale name);
  - a paired phone's login is used from a different Tailscale device, which would mean a copied cookie.
- **🚨 Panic button** (Laptop → Security, also on the PIN screen): stops every PocketDesk Claude session and command, stops dev-server sharing, unpairs **every** device (including the one you pressed it on) and locks the laptop screen. Desktop-app chats keep running. Afterwards, pair again with a new code.

## 🧳 Travel mode (lid closed, in the bag, 30–90 min)

**Laptop** tab → **Travel mode** (on the phone or the laptop). Claude keeps working while everything else stops making heat.

- **Before you go (by hand):** press **Fn + Q** until the power-button light is **blue** (Quiet mode: the biggest help). Take the charger out. Turn the keyboard light off with **Fn + Space**. Put the laptop **upright** in the sleeve, not in the pocket against your back, and leave the zip open a little near its back edge. Do this once: Lenovo Vantage → GPU Working Mode → **Hybrid-Auto**.
- **What it does:**
  - **Pauses** the apps you tick. Chrome and Dynamic Island are ticked by default. Paused apps stay open, make zero heat, and come back exactly as they were.
  - **Keeps running:** PocketDesk, the Claude desktop app, Claude in terminals and editors (with the terminal or editor hosting it), everything Claude started, Tailscale and Windows.
  - **Power plan:** turbo off, CPU capped (Coolest 60% / 1.6 GHz, or Cool 85% / 2.2 GHz), CPU energy preference on full saving, Windows energy saver on, and lid "do nothing" for the trip only.
  - **Efficiency cores:** Claude and what it runs go onto the 4 efficiency cores, in Windows efficiency mode.
  - **Bluetooth** is off for the trip.
  - **Light work:** Claude is told to avoid builds, installs, full test runs and Docker. Heavy **Project**-tab commands ask to wait and run automatically when the trip ends.
- **How it ends:**
  - **Timer:** a phone alert 5 minutes before the end. When time is up, the laptop sleeps (or hibernates). If Claude is still working, you get a 10-minute grace and a **+15 min** button.
  - **Sleep when done** (on by default): 3 quiet minutes after Claude finishes, you get a 1-minute warning (with **Stay awake**), then it sleeps.
  - **Battery dropping faster than 1%/min:** a phone alert, and the CPU switches to Coolest.
  - **Opening the lid** after it slept, **plugging in the charger**, or **End Travel mode** brings everything back: apps resume, cores and power settings go back to their old values, Bluetooth comes back on, and waiting commands start.
- If PocketDesk restarts mid-trip, it carries on. After a laptop restart it only puts the power plan back. State is kept in `pocketdesk/data/travel.json`.
- Laptop chats (desktop app or terminal) get the "keep work light" note only once the "switch to phone" hook is turned on (Setup → card 4). Phone sessions always get it.
- Needs no admin: it only changes your own power plan and your own programs.

## Safety rules

- Outside Travel mode, don't put the laptop in a bag while it's running. Leave it at home, plugged in, on a hard surface.
- To remove a lost phone, go to Setup → Paired devices → Remove on the laptop. It loses access immediately. **Lock all phones now** makes every phone type the PIN again.
- Setup → **Only allow my own Tailscale login**: devices someone else shares into your tailnet are refused, even with a pairing code.
- PocketDesk only listens on `127.0.0.1`. While the live screen is open, its encrypted video goes straight to the phone, using only the laptop's Tailscale address. The only way in from outside is Tailscale, on your own account.

## Settings: `pocketdesk/config.json`

| Key | Meaning |
|---|---|
| `allDrives` | `true` = every drive is reachable. Set `false` to limit access to `roots` only |
| `roots` | Shortcut folders shown first. Add more, e.g. `{ "name": "Desktop", "path": "C:\\Users\\you\\Desktop" }` |
| `deny` | File names that are always blocked |
| `maxLiveSessions` | How many Claude sessions can run at once |
| `idleSessionMinutes` | How long before an idle session pauses |
| `allowPowerActions` | Turns the lock and sleep buttons on or off |
| `allowedTailscaleUsers` | Optional: only these Tailscale logins, e.g. `["you@gmail.com"]` (or use the switch in Setup) |
| `jarvisDir` | Only if Jarvis is somewhere else. Without it, the `jarvis` folder next to `pocketdesk` is used |
| `photosDir` | Where photo backup saves. Default: `Pictures\Phone photos` |
| `allowCustomCommands` | `false` turns off the **Type a command** box (on by default) |
| `quickCommands` | Extra fixed buttons for the Project tab, e.g. `[{ "name": "Python tests", "cmd": "python -m pytest" }]`. They run in the chosen folder. Only someone at the laptop can add them |

After changing the config, restart PocketDesk: stop the `node` process running `pocketdesk\server.js`, then run `scripts\start-phone-access.ps1`.

## For developers

```powershell
cd pocketdesk
npm test        # 90 tests
```

Jarvis has its own: `cd jarvis`, `npm ci`, `npm test`.

Logs are in `pocketdesk/logs/`. App data (devices, sessions, push keys) is in `pocketdesk/data/`; don't share that folder.
