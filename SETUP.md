# Setup guide

For Windows 10 or 11 and an Android phone or iPhone. It takes about 30 minutes, once.

## 1. What you need

| | Where |
|---|---|
| Node.js 22.13 or newer | https://nodejs.org |
| Python 3.10 or newer (for Jarvis: music, lyrics, the Ctrl key) | https://python.org, tick "Add python.exe to PATH" |
| Git | https://git-scm.com |
| Claude Code, signed in on the laptop | https://claude.com/claude-code |
| A Tailscale account (free) | https://tailscale.com |
| ffmpeg, optional, for photo previews | `winget install Gyan.FFmpeg` |

## 2. Get the code

```powershell
git clone https://github.com/Swastik-4752/pocketdesk
cd pocketdesk
```

Every command below starts from this folder.

## 3. Install PocketDesk

```powershell
cd pocketdesk
npm ci
cd ..
```

Open `pocketdesk\config.json` and set the folders your phone may open. Write every `\` twice:

```json
"roots": [
  { "name": "Projects", "path": "C:\\Users\\you\\Projects" }
],
"allDrives": false
```

- `allDrives: true` opens every drive to your paired phone. `false` keeps it to `roots`.
- Add your own user folder to `roots` if you want photo shortcuts and to see backed up photos on the phone.

## 4. Install Jarvis

The live screen needs this too, because it uses the Electron that comes with Jarvis.

```powershell
cd jarvis
npm ci
npx install-electron
pip install -r app/helper/requirements.txt
npm start
```

`npx install-electron` downloads the Electron program itself (over 100 MB). In the window that opens after `npm start`, go to **Connections** and add your own AI key (for example a Google Gemini key). It is stored encrypted by Windows, outside this folder. Then close the terminal: PocketDesk and left **Ctrl twice** open Jarvis from now on, and it sleeps after 10 minutes without use.

PocketDesk finds this folder by itself. Only if you keep Jarvis somewhere else, add `"jarvisDir": "C:\\path\\to\\jarvis"` to `config.json`.

## 5. Start PocketDesk

```powershell
powershell -ExecutionPolicy Bypass -File scripts\start-phone-access.ps1
```

Open http://127.0.0.1:8765 on the laptop, go to **Laptop → Setup** and pick your Claude account.

To start it by itself each time you sign in to Windows:

```powershell
powershell -ExecutionPolicy Bypass -File scripts\2-autostart.ps1
```

## 6. Connect the phone

1. On the laptop, run this and sign in when the browser opens. It prints your phone address.

   ```powershell
   powershell -ExecutionPolicy Bypass -File scripts\3-tailscale.ps1
   ```

   If Tailscale says HTTPS is off, open the link it prints, press **Enable**, and run it again.
2. On the phone, install **Tailscale** and sign in with the **same** account.
3. Open the phone address in Chrome (Android) or Safari (iPhone).
4. On the laptop: **Setup → Make pairing code**. Type that code on the phone.
5. In the browser menu, choose **Add to Home screen**, then open PocketDesk from there.
6. **Laptop → This device → Turn on** for notifications.
7. **Laptop → Security**: set a **PIN**. Controlling the live screen needs one.

## 7. Good to have

- **Keep running with the lid closed** (as Administrator, while plugged in). Undo it with `undo-lid.ps1`:

  ```powershell
  powershell -ExecutionPolicy Bypass -File scripts\1-lid-keep-running.ps1
  ```
- **Windows Update:** Settings → Windows Update → Advanced options → **Active hours**, so it does not restart while you are out.
- **Photo backup:** Home → Photo backup → Pick the camera folder (usually DCIM, then Camera).
- **A first routine:** Home → Make a routine.

## 8. Check that it works

| Try this on the phone | You should see |
|---|---|
| Open PocketDesk | Home with your battery level |
| Laptop → Screen | The laptop's screen |
| Jarvis tab, type "What time is it?" | An answer after a few seconds |
| Laptop → This device → Send a test | A notification |

## 9. Update later

End **Private** mode first if it is on: stopping PocketDesk then locks Windows. It also stops Claude chats started from the phone.

```powershell
git pull
cd pocketdesk; npm ci; cd ..
cd jarvis; npm ci; npx install-electron; cd ..
```

Then stop PocketDesk and start it again:

```powershell
Get-CimInstance Win32_Process -Filter "Name='node.exe'" | Where-Object CommandLine -like '*pocketdesk*server.js*' | ForEach-Object { Stop-Process -Id $_.ProcessId -Force }
```

```powershell
powershell -ExecutionPolicy Bypass -File scripts\start-phone-access.ps1
```

## 10. When something does not work

| Problem | Try |
|---|---|
| The phone cannot open the address | Tailscale must be connected on both, with the same account. The laptop must be on and awake |
| "Cannot read config file" | A single `\` in `config.json`. Write it twice |
| "The live screen needs Jarvis installed" | Run `npm ci` and `npx install-electron` in `jarvis` (step 4) |
| Jarvis answers that it needs a key | Add one in Jarvis under **Connections** |
| The microphone button is missing | The browser has no speech recognition. Chrome on Android has it |
| No icon shortcuts | Remove PocketDesk from the home screen and add it again |
| Anything else | Look in `pocketdesk\logs\pocketdesk.err.log` |

Never share `pocketdesk\data`: it holds the logins of your paired devices.
