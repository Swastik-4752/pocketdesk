# How PocketDesk, Tailscale and Jarvis work

The numbers were measured on 31 December 2026 on one laptop (12 processor threads, 16 GB memory). Yours will differ.

**In one minute**

- **Tailscale** is a private road between your phone and your laptop.
- **PocketDesk** is a small program on the laptop. It is the reception desk: it checks who you are, then does what your phone asks.
- **Jarvis** is a separate voice assistant on the laptop. PocketDesk can pass your phone's requests to it.
- The phone runs almost nothing. It shows a web page, and all the real work happens on the laptop.

## 1. The big picture

```
   YOUR PHONE                                        YOUR LAPTOP
+----------------+                     +--------------------------------------+
|  PocketDesk    |                     |  Tailscale                           |
|  (a web page   |   private, locked   |     |                                |
|   on the home  | <=================> |     v                                |
|   screen)      |      Tailscale      |  PocketDesk  (127.0.0.1:8765)        |
|                |                     |     |                                |
|  Tailscale app |                     |     +--> Claude Code                 |
+----------------+                     |     +--> Files and photos            |
                                       |     +--> Windows (lock, sleep, ...)  |
                                       |     +--> Live screen helper          |
                                       |     +--> Jarvis --> Google Gemini    |
                                       +--------------------------------------+
```

## 2. Tailscale: the private road

**The problem.** Your laptop has no public address. Someone on the internet, including your own phone on mobile data, cannot normally reach it.

**What Tailscale does.** Both devices sign in to the same Tailscale account. Each gets a private address that only your own devices can use:

| Device | Private address |
|---|---|
| Laptop | for example 100.64.0.1 |
| Phone | for example 100.64.0.2 |

Everything between them is encrypted. Tailscale's own servers cannot read it.

**Two ways the data can travel**

```
DIRECT (fast)
   Phone <-----------------------------------------> Laptop


RELAY (slower)
   Phone <-------> Tailscale server <-------> Laptop
                (often 100 ms or more there and back)
```

Tailscale tries the direct way first. If the networks block it, it uses the relay. The same Wi-Fi for both devices usually gives the direct way.

**How your phone's address works**

```
https://your-laptop.tail1234.ts.net   (opens only on your own devices)
              |
              v
     Tailscale on the laptop
              |
              v
     http://127.0.0.1:8765            (PocketDesk)
```

`127.0.0.1` means "this computer only". PocketDesk is not open to your Wi-Fi or to the internet. Tailscale is the only way in from outside.

## 3. PocketDesk: the reception desk

It has two halves:

- **On the laptop:** one Node.js program, `server.js`, with a set of small parts in `lib/`.
- **On the phone:** a web page from the `public/` folder. With "Add to Home screen" it looks like an app.

**What happens when you tap something**

```
 You tap a button on the phone
        |
        v
 1. Tailscale        Is this one of your own devices?
        |
        v
 2. Pairing          Was this phone paired with a code?
        |
        v
 3. PIN              Has it been idle too long? Then ask for the PIN.
        |
        v
 4. The right part   Claude / Files / Laptop / Jarvis does the work
        |
        v
 5. Activity log     Important actions are written down
        |
        v
 The answer appears on the phone
```

**The tabs**

| Tab | What it does | How it works |
|---|---|---|
| **Home** | What needs you, favourites, search, routines, today, photo backup | Asks the other parts. Looking at Home does not keep Jarvis awake |
| **Claude** | Chat with Claude Code, allow or deny its steps, read laptop chats, see usage | Starts Claude Code on the laptop, at most 3 chats at once. A chat pauses after 20 idle minutes to free memory |
| **Jarvis** | Talk or type to Jarvis, music, controls | Passes your request to Jarvis over a private Windows pipe |
| **Files** | See, edit, upload and download files, photos, projects, git | Reads the folders in `config.json`. Password and key files are blocked |
| **Laptop** | Battery, live screen, clipboard, send files, find, lock, sleep, shut down, travel mode, alerts, security | Asks Windows to do it |

**In the background** it checks battery and heat every minute, laptop Claude chats every 30 seconds, and the clock for your routines and the evening summary. That is how it can send alerts to your phone.

**A routine**

```
 You tap it, or its time comes
        |
        v
 Step 1 ---> Step 2 ---> Step 3 ---> done
 (Jarvis)    (link)      (command)
                |
                +--- a step fails ---> stop, and tell the phone which one
```

Each step uses the same part as a tap would, so the same limits apply.

**Photo backup**

```
 PHONE                                           LAPTOP
 Camera folder (picked once)
      |
      v
 "Do you have these?"  ----------------------->  looks at name and size
      |                <-- only these are new --
      v
 sends the new ones    ----------------------->  Pictures\Phone photos\<phone>\<month>
```

A web page cannot read your photos secretly. The phone's browser asks you first, and it only works while PocketDesk is open.

## 4. The live screen

This uses the same method as Chrome Remote Desktop, called WebRTC. A separate helper program starts only when you open the screen.

```
        LAPTOP                                          PHONE

 Windows screen
      |
      v
 Capture (up to 30 pictures a second)
      |
      v
 Graphics chip packs it as video
      |
      +=========== video (and sound) ============>  You see the screen
                                                          |
                                                    You touch, type, scroll
                                                          |
 Windows mouse   <======== touches and keys ==============+
 and keyboard
```

- **It sends only changes.** A still screen needs very little data. Scrolling changes the whole picture, so it needs a lot.
- **Scrolling on a slow connection:** the phone measures the delay. The laptop then sends a lighter picture and makes it sharp again when you stop.
- **Control:** needs your PIN, and switches off after 10 minutes without a touch.
- **If video cannot connect:** it sends single pictures instead.

**Private mode**

```
 Windows screen ---> captured for the phone ------> phone sees everything
       |
       v
 Black cover on top ------------------------------> people at the laptop see black
 Laptop's own keyboard and mouse are switched off
```

The cover is a window that Windows leaves out of the capture. **Windows + L** on the laptop locks it and ends Private mode.

**What it cannot do:** show or unlock a locked Windows, wake a sleeping laptop, or control administrator windows such as Task Manager.

## 5. Jarvis: the voice assistant

Jarvis is an Electron app (the same base as Discord). You choose its AI under Connections; this page describes **Google Gemini**.

```
        Ctrl twice           Phone (through PocketDesk)
            |                        |
            +----------+-------------+
                       |
                       v
                JARVIS main program
                       |
          your words and the screen picture
                       |
                       v
                 Google Gemini   (on the internet)
                       |
             "open this, click there, type that"
                       |
                       v
      Safety check: risky steps ask you first
                       |
                       v
       Mouse, keyboard, apps, sound, brightness
                       |
                       v
     Look at the screen again. Finished? If not, repeat.
```

**Its parts**

| Part | Job |
|---|---|
| Main program (`app/main.js`) | Runs everything and talks to the AI |
| Dashboard | The main window: chats, settings, connections |
| Notch | The small bar with music, lyrics and what Jarvis is doing |
| `native_helper.py` | Music, album art, sound bars |
| `sleep.js` | Closes Jarvis when you don't use it |
| `key_watch.py` | Opens Jarvis when you press left Ctrl twice |
| `jarvis.db` | Chats, memory and activity, kept on your laptop |

**Privacy**

- Nothing listens to the microphone while Jarvis waits. "Hey Jarvis" was removed on 31 December 2026.
- When you ask something, your request goes to Google. With a Gemini Live model your voice goes too, and Jarvis also sends the screen when it works on it.
- Your AI key is stored encrypted by Windows, and PocketDesk never shows it.

**How the phone reaches Jarvis**

```
 Phone --> Tailscale --> PocketDesk --> private Windows pipe --> Jarvis
                                        (with a new secret at each start)
```

Jarvis itself is not on the network. If PocketDesk is off, the phone cannot reach Jarvis.

**Sleep mode**

```
   JARVIS AWAKE  ---- not used for 10 minutes ---->  JARVIS ASLEEP
   (about 200 MB)                                    (closed; only the key
         ^                                            watcher stays, 6 MB)
         |                                                   |
         +------ Ctrl twice, or you ask from the phone ------+
                       (about 2 seconds)
```

- It does **not** fall asleep while it works or listens, while music or a video plays, while its window is open, or while you have the Jarvis page open on the phone.
- While it sleeps there is no notch, no lyrics and no Double Space.
- When it is opened from the phone or with the key, its big window stays closed.
- Change the time or press **Sleep now**: Jarvis tab, **More**, **Settings**, or in Jarvis itself under **Settings, Voice**.

## 6. What happens when the laptop turns on

```
 Laptop turns on
      |
      +--> Tailscale service ............ starts by itself
      |
 You sign in to Windows
      |
      +--> Tailscale icon ............... starts by itself
      +--> Jarvis key watcher ........... starts by itself (tiny, waits for Ctrl twice)
      |
      +--> PocketDesk ................... starts by itself, once you turned that on
      |
      +--> Jarvis ....................... asleep until you need it
```

PocketDesk starts only after you sign in to Windows. While the laptop waits at the sign-in screen after a restart, the phone cannot connect.

### Turn on

**PocketDesk by hand** (only needed if you stopped it)

```powershell
powershell -ExecutionPolicy Bypass -File "C:\path\to\pocketdesk\scripts\start-phone-access.ps1"
```

**PocketDesk by itself at every sign-in**

```powershell
powershell -ExecutionPolicy Bypass -File "C:\path\to\pocketdesk\scripts\2-autostart.ps1"
```

**Jarvis:** press left **Ctrl** twice, or double-click `jarvis\Start Jarvis.vbs`, or just ask something on the phone. It was ready in about 2 seconds.

### Turn off

| What | How |
|---|---|
| **Live screen** | Go back on the phone. The helper closes about 30 seconds later |
| **Jarvis** | It goes to sleep by itself. At once: **Sleep now** on the phone, or **Quit Jarvis** in its window |
| **PocketDesk** | Run the command below |
| **PocketDesk's automatic start** | Run `2-autostart.ps1` with `-Remove` at the end |
| **Jarvis key watcher** | Set the on/off key to "off" in Jarvis's settings |
| **Tailscale** | Its icon near the clock, then disconnect. The phone then cannot reach the laptop |

End Private mode before stopping PocketDesk, otherwise it locks Windows. Stopping it also stops Claude chats started from the phone.

```powershell
Get-CimInstance Win32_Process -Filter "Name='node.exe'" | Where-Object CommandLine -like '*pocketdesk*server.js*' | ForEach-Object { Stop-Process -Id $_.ProcessId -Force }
```

## 7. Effect on the laptop

Each value was measured for 8 to 20 seconds.

There are two memory numbers. **Real memory** is what a program actually fills. **Reserved** is what it asked Windows for, and part of that is never used.

| Program | When it runs | Real memory | Reserved | Processor |
|---|---|---|---|---|
| Tailscale | Always | 72 MB | about 290 MB | about 0% |
| Jarvis key watcher | Always | 6 MB | 7 MB | about 0% |
| PocketDesk, waiting | Always, after you sign in | **40 MB** | 80 MB | about 0% |
| Live screen, someone watching | Only while open | not measured | about 330 MB | about 0.5% on a mostly still screen |
| Jarvis, asleep | Most of the time | **0 MB** | 0 MB | 0% |
| Jarvis, awake and waiting | While you use it, and 10 minutes after | **201 MB** | 325 MB | about 0.1% |

**Jarvis was made lighter on 31 December 2026**

| | At first | Lighter helpers | Without "Hey Jarvis" | Asleep |
|---|---|---|---|---|
| Real memory | 395 MB | 341 MB | 201 MB | 0 MB |
| Reserved memory | 1,303 MB | 521 MB | 325 MB | 0 MB |
| Processor, whole Jarvis | 1.3% | 1.1% | 0.1% | 0% |

The last two columns were measured with a test copy that had no music playing.

- The Python helper no longer sets aside memory for every processor thread.
- The two "Hey Jarvis" listeners are gone.
- Jarvis starts directly. Before, four small starter programs stayed open behind it.
- The sound library loads only when music plays.
- Three drawing windows (labels, Jarvis's pointer, pop-up card) load only when they are first used.

**What this means**

- **PocketDesk** is very light. You can leave it on all day.
- **Live screen** uses more while the picture moves (scrolling, videos). I did not measure that case separately. The graphics chip does most of the video work.
- **Jarvis** is a whole desktop app with its own browser engine. That is most of the 200 MB while it is awake. Asleep it uses nothing.
- **Claude chats** started from the phone each run their own Claude program and use extra memory. This is why there is a limit of 3 and an idle pause. I did not measure one.
- **Battery and heat:** waiting costs very little. A long live screen, Jarvis tasks and Claude work cost more. Keep the charger in for long use.
- **Sleep:** when the laptop sleeps, everything stops and the phone cannot wake it.

## 8. When something does not work

```
 Phone cannot open PocketDesk
      |
      +-- Is the laptop on, awake and online? ---- no --> wake it by hand
      |
      +-- Is Tailscale connected on both? -------- no --> connect it
      |
      +-- Is PocketDesk started? ----------------- no --> run the start command
      |
      +-- Still wrong? ---> look at pocketdesk\logs\pocketdesk.err.log
```

| Problem | Likely reason |
|---|---|
| The live screen is slow | The connection uses the relay. Look at the "ms" number: about 150 means relay, under 30 means direct |
| "Jarvis is asleep" | Normal. Ask something and it opens |
| Taps do nothing | Control is off, or an administrator window is in front |
| Nothing works after a restart | Nobody has signed in to Windows yet, or PocketDesk was stopped |

## 9. Small dictionary

| Word | Meaning |
|---|---|
| Server | A program that waits for requests and answers them |
| `127.0.0.1` | "This same computer" |
| Port (8765) | A numbered door on a computer |
| Relay | A server in the middle that passes data on |
| WebRTC | The browser's method for live video, also used in video calls |
| Electron | A way to build desktop apps with web technology |
| Windows pipe | A private tube between two programs on one computer |
| Memory (RAM) | The working space of running programs |
