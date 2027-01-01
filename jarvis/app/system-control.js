// Things Windows itself does: sound, brightness, power and its settings pages.
// Each command is a fixed name with at most one number. Nothing typed or heard
// is ever passed to a shell.
const { execFile } = require("node:child_process");
const path = require("node:path");
const { promisify } = require("node:util");
const run = promisify(execFile);

const settingsPages = {
  wifi: "ms-settings:network-wifi",
  bluetooth: "ms-settings:bluetooth",
  display: "ms-settings:display",
  sound: "ms-settings:sound",
  battery: "ms-settings:batterysaver",
  updates: "ms-settings:windowsupdate",
  apps: "ms-settings:appsfeatures",
  storage: "ms-settings:storagesense",
  network: "ms-settings:network-status",
  hotspot: "ms-settings:network-mobilehotspot",
  airplane_mode: "ms-settings:network-airplanemode",
  vpn: "ms-settings:network-vpn",
  night_light: "ms-settings:nightlight",
  notification: "ms-settings:notifications",
  privacy: "ms-settings:privacy",
  camera: "ms-settings:privacy-webcam",
  microphone: "ms-settings:privacy-microphone",
  mouse: "ms-settings:mousetouchpad",
  keyboard: "ms-settings:typing",
  printer: "ms-settings:printers",
  language: "ms-settings:regionlanguage",
  startup: "ms-settings:startupapps",
  wallpaper: "ms-settings:personalization-background",
  account: "ms-settings:yourinfo",
};
const keys = {
  volume_up: [0xaf, 3, "Volume up"],
  volume_down: [0xae, 3, "Volume down"],
  play_pause: [0xb3, 1, "Play or pause"],
  next_track: [0xb0, 1, "Next track"],
  previous_track: [0xb1, 1, "Previous track"],
};
// Windows' own shortcuts, pressed together. They act on the desktop, never on
// what is typed in an app.
const [WIN, CTRL, SHIFT] = [0x5b, 0x11, 0x10];
const chords = {
  start_menu: [[WIN], "Start menu"],
  show_desktop: [[WIN, 0x44], "Desktop"],
  task_view: [[WIN, 0x09], "All open windows"],
  new_desktop: [[WIN, CTRL, 0x44], "New desktop"],
  next_desktop: [[WIN, CTRL, 0x27], "Next desktop"],
  previous_desktop: [[WIN, CTRL, 0x25], "Previous desktop"],
  close_desktop: [[WIN, CTRL, 0x73], "Desktop closed. Its windows moved over."],
  notifications: [[WIN, 0x4e], "Notifications"],
  quick_settings: [[WIN, 0x41], "Quick settings"],
  clipboard_history: [[WIN, 0x56], "Clipboard history"],
  screen_snip: [[WIN, SHIFT, 0x53], "Select the area to capture"],
  emoji: [[WIN, 0xbe], "Emoji panel"],
  projector: [[WIN, 0x50], "Choose how to use the second screen"],
  full_screen: [[0x7a], "Full screen on or off"],
};
const switches = {
  mute: ["sound", true],
  unmute: ["sound", false],
  mic_mute: ["mic", true],
  mic_unmute: ["mic", false],
  wifi_on: ["WiFi", true],
  wifi_off: ["WiFi", false],
  bluetooth_on: ["Bluetooth", true],
  bluetooth_off: ["Bluetooth", false],
  dark_mode: ["theme", true],
  light_mode: ["theme", false],
};
// Asked about every time, even hands-free: these can lose work.
const confirmed = {
  shutdown: ["Shut down this PC?", "Shut down"],
  restart: ["Restart this PC?", "Restart"],
  sign_out: ["Sign out of Windows?", "Sign out"],
  empty_recycle_bin: [
    "Empty the Recycle Bin? The files in it cannot be recovered.",
    "Empty it",
  ],
  close_all_windows: ["Close every open window?", "Close all"],
};
const commands = [
  ...Object.keys(keys),
  ...Object.keys(switches),
  ...Object.keys(chords),
  "screen_off",
  "time",
  "date",
  "pc_status",
  "volume_status",
  "brightness_status",
  "brightness_up",
  "brightness_down",
  "lock",
  "sleep",
  "battery",
  ...Object.keys(confirmed),
  ...Object.keys(settingsPages).map((page) => page + "_settings"),
];
const level = /^(volume|brightness) (\d{1,3})$/;

function validSystem(text) {
  if (typeof text !== "string") return false;
  const m = level.exec(text);
  return m ? Number(m[2]) <= 100 : commands.includes(text);
}

const end = "(?: karo| kar do| kar de| kardo| karna| do| de)?";
const phrases = [
  [`(?:volume up|increase (?:the )?volume|turn (?:the )?volume up|turn up the volume|louder|(?:volume|awaaz|aawaz|awaz|sound) (?:badhao|badha${end}|tez${end}|zyada${end})|आवाज़? (?:बढ़ाओ|बढ़ा दो|तेज़? करो))`, "volume_up"],
  [`(?:volume down|(?:decrease|lower|reduce) (?:the )?volume|turn (?:the )?volume down|turn down the volume|quieter|(?:volume|awaaz|aawaz|awaz|sound) (?:kam${end}|ghatao|ghata${end}|dheere${end}|dheemi${end})|आवाज़? (?:कम करो|घटाओ))`, "volume_down"],
  [`(?:unmute(?: (?:the )?(?:volume|sound|pc|computer|laptop))?|sound on|turn (?:the )?sound (?:back )?on|(?:volume|sound|awaaz|awaz) (?:unmute|chalu|on)${end})`, "unmute"],
  [`(?:mute(?: (?:the )?(?:volume|sound|pc|computer|laptop))?|sound off|turn (?:the )?sound off|(?:volume|sound|awaaz|awaz) (?:mute|band|off)${end})`, "mute"],
  [`(?:(?:unmute|turn on) (?:the |my )?(?:mic|microphone)|(?:mic|microphone) (?:on|chalu|unmute)${end})`, "mic_unmute"],
  [`(?:(?:mute|turn off) (?:the |my )?(?:mic|microphone)|(?:mic|microphone) (?:off|band|mute)${end})`, "mic_mute"],
  [`(?:(?:turn|switch) on (?:the )?wi-?fi|(?:turn|switch) (?:the )?wi-?fi on|wi-?fi (?:on|chalu)${end})`, "wifi_on"],
  [`(?:(?:turn|switch) off (?:the )?wi-?fi|(?:turn|switch) (?:the )?wi-?fi off|wi-?fi (?:off|band)${end})`, "wifi_off"],
  [`(?:(?:turn|switch) on (?:the )?bluetooth|(?:turn|switch) (?:the )?bluetooth on|bluetooth (?:on|chalu)${end})`, "bluetooth_on"],
  [`(?:(?:turn|switch) off (?:the )?bluetooth|(?:turn|switch) (?:the )?bluetooth off|bluetooth (?:off|band)${end})`, "bluetooth_off"],
  [`(?:(?:turn on |switch to |enable )?dark (?:mode|theme)(?: on| chalu)?${end}|(?:turn off|disable) light mode)`, "dark_mode"],
  [`(?:(?:turn on |switch to |enable )?light (?:mode|theme)(?: on| chalu)?${end}|(?:turn off|disable) dark mode)`, "light_mode"],
  [`(?:turn off (?:the |my )?(?:screen|display|monitor)|(?:screen|display) (?:off|band)${end})`, "screen_off"],
  [`(?:open (?:the )?start(?: menu)?|start menu(?: kholo| khol do)?)`, "start_menu"],
  [`(?:(?:open |show )?task view|show (?:me )?(?:all )?(?:my )?open windows|(?:saari|sab|sabhi) windows? (?:dikhao|dikha do))`, "task_view"],
  [`(?:(?:new|create (?:a )?new|naya) (?:virtual )?desktop(?: banao)?)`, "new_desktop"],
  [`(?:(?:go to |switch to )?(?:the )?(?:next|agla) desktop)`, "next_desktop"],
  [`(?:(?:go to |switch to )?(?:the )?(?:previous|pichla) desktop)`, "previous_desktop"],
  [`(?:close (?:this |the )?(?:virtual )?desktop)`, "close_desktop"],
  [`(?:(?:open |show )?(?:my )?notifications?(?: (?:kholo|dikhao))?)`, "notifications"],
  [`(?:(?:open |show )?quick settings(?: kholo)?)`, "quick_settings"],
  [`(?:(?:open |show )?clipboard(?: history)?(?: (?:kholo|dikhao))?)`, "clipboard_history"],
  [`(?:(?:take a |screen )snip|snipping tool|capture (?:an )?area)`, "screen_snip"],
  [`(?:(?:open |show )?emojis?(?: panel)?(?: kholo)?)`, "emoji"],
  [`(?:(?:project|cast|second) (?:the |my )?screen|projector(?: mode)?)`, "projector"],
  [`(?:(?:go |make it )?full ?screen${end}|exit full ?screen)`, "full_screen"],
  [`(?:what(?:'s| is)? (?:the )?time(?: is it)?(?: now)?|(?:abhi )?(?:time|samay) (?:kya|kitna)(?: hua)?(?: hai)?|kitne baje(?: hain| hai)?)`, "time"],
  [`(?:what(?:'s| is)? (?:the |today's )?date(?: today)?|what day is it(?: today)?|aaj (?:kya |ki |kaun ?si )?(?:date|tarikh|din)(?: kya)?(?: hai)?)`, "date"],
  [`(?:(?:pc|system|computer|laptop) (?:status|health|ka haal)(?: (?:batao|kya hai))?|(?:ram|memory|cpu|storage|disk)(?: space)? (?:usage|status|left|kitna? (?:bacha |bachi |use ho raha |free )?hai)|how much (?:ram|memory|storage|disk space|space)(?: is (?:left|free|used)| do i have(?: left)?)?)`, "pc_status"],
  [`(?:(?:volume|awaaz|awaz|sound) (?:kitna|kitni|kya|level|status)(?: hai)?|(?:what(?:'s| is) (?:the )?|how loud is (?:the )?)(?:volume|sound)(?: level)?)`, "volume_status"],
  [`(?:brightness (?:kitna|kitni|kya|level|status)(?: hai)?|what(?:'s| is) (?:the )?brightness(?: level)?)`, "brightness_status"],
  [`(?:brightness up|increase (?:the )?brightness|brighter|(?:screen )?brightness (?:badhao|badha${end}|zyada${end}))`, "brightness_up"],
  [`(?:brightness down|(?:decrease|lower|reduce) (?:the )?brightness|dimmer|(?:screen )?brightness (?:kam${end}|ghatao|ghata${end}))`, "brightness_down"],
  [`(?:lock (?:the |my )?(?:screen|pc|computer|laptop)|(?:screen|pc|computer|laptop) (?:ko )?lock${end})`, "lock"],
  [`(?:(?:sleep|put) (?:the |my )?(?:pc|computer|laptop)(?: to sleep)?|(?:pc|computer|laptop) (?:ko )?(?:sleep|sula)(?: mode)?${end})`, "sleep"],
  [`(?:shut ?down(?: (?:the |my )?(?:pc|computer|laptop|system))?|(?:pc|computer|laptop|system) (?:ko )?(?:shut ?down|band)${end})`, "shutdown"],
  [`(?:(?:restart|reboot)(?: (?:the |my )?(?:pc|computer|laptop|system))?|(?:pc|computer|laptop|system) (?:ko )?(?:restart|reboot)${end})`, "restart"],
  [`(?:sign out(?: of windows)?|log ?out of windows)`, "sign_out"],
  [`(?:(?:battery|charging)(?: (?:status|level|percentage|kitni(?: hai| bachi hai)?))?|how much battery(?: is left| do i have)?)`, "battery"],
  [`(?:empty (?:the )?recycle bin|recycle bin (?:khali|empty)${end})`, "empty_recycle_bin"],
  [`(?:close (?:all|every|all the|all open) (?:windows?|apps?)|(?:sab|sabhi|saari|saare) (?:windows?|apps?) (?:band|close)${end})`, "close_all_windows"],
  [`(?:next (?:song|track)|skip (?:this )?song|(?:agla|next) (?:gana|gaana)(?: (?:lagao|chalao|bajao))?)`, "next_track"],
  [`(?:previous (?:song|track)|(?:pichla|previous) (?:gana|gaana)(?: (?:lagao|chalao|bajao))?)`, "previous_track"],
  [`(?:(?:pause|resume)(?: (?:the )?(?:song|music|video))?|play pause|(?:gana|gaana|music|song|video) (?:roko|pause${end}|rok${end}))`, "play_pause"],
].map(([source, name]) => [new RegExp("^" + source + "$", "iu"), name]);
const settingsPhrase = new RegExp(
  "^(?:open )?(?:the )?(wi-?fi|bluetooth|display|sound|battery|updates?|apps?|storage|network|hotspot|airplane mode|vpn|night light|notifications?|privacy|camera|microphone|mouse|keyboard|printers?|language|startup|wallpaper|account) settings?(?: (?:kholo|khol do|open karo|open kar do))?$",
  "i",
);

// The command in a sentence, or undefined.
function systemCommand(text) {
  const s = String(text || "")
    .trim()
    .toLowerCase()
    .replace(/[.!?।]+$/u, "")
    .replace(/\s+/g, " ");
  const set =
    /^(?:set )?(?:the )?(volume|brightness|awaaz|awaz) (?:ko )?(?:to |at |level )?(\d{1,3}) ?(?:%|percent|per cent|pe|par)?(?: (?:pe|par))?(?: (?:karo|kar do|kar de|set karo|set kar do))?$/.exec(
      s,
    );
  if (set && Number(set[2]) <= 100)
    return (set[1] === "brightness" ? "brightness " : "volume ") + Number(set[2]);
  const page = settingsPhrase.exec(s);
  if (page) {
    const name = page[1]
      .replace("-", "")
      .replace(" ", "_")
      .replace(/^(update|app)$/, "$1s")
      .replace(/^(notification|printer)s$/, "$1");
    return name + "_settings";
  }
  return phrases.find(([re]) => re.test(s))?.[1];
}

const powershell = (script, args = []) =>
  run(
    path.join(
      process.env.SystemRoot || "C:\\Windows",
      "System32/WindowsPowerShell/v1.0/powershell.exe",
    ),
    ["-NoProfile", "-NonInteractive", "-Command", script, ...args],
    { windowsHide: true, timeout: 12000 },
  ).then(({ stdout }) => stdout.trim());

const audio = String.raw`
Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
[Guid("5CDF2C82-841E-4546-9722-0CF74078229A"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
interface IVolume {
  int a(); int b(); int c(); int d();
  int SetMasterVolumeLevelScalar(float level, ref Guid context);
  int e();
  int GetMasterVolumeLevelScalar(out float level);
  int f(); int g(); int h(); int i();
  int SetMute([MarshalAs(UnmanagedType.Bool)] bool mute, ref Guid context);
  int GetMute([MarshalAs(UnmanagedType.Bool)] out bool mute);
}
[Guid("D666063F-1587-4E43-81F1-B948E807363F"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
interface IDevice { int Activate(ref Guid id, int context, IntPtr parameters, [MarshalAs(UnmanagedType.IUnknown)] out object found); }
[Guid("A95664D2-9614-4F35-A746-DE8DB63617E6"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
interface IDevices { int a(); int GetDefaultAudioEndpoint(int flow, int role, out IDevice device); }
[ComImport, Guid("BCDE0395-E52F-467C-8E3D-C4579291692E")] class Devices {}
public static class Sound {
  // flow 0 is the speaker, 1 the microphone.
  static IVolume Open(int flow) {
    IDevice device; object found; Guid id = typeof(IVolume).GUID;
    Marshal.ThrowExceptionForHR(((IDevices)new Devices()).GetDefaultAudioEndpoint(flow, 1, out device));
    Marshal.ThrowExceptionForHR(device.Activate(ref id, 23, IntPtr.Zero, out found));
    return (IVolume)found;
  }
  public static int Level(float level) {
    var volume = Open(0); float now; Guid none = Guid.Empty;
    if (level >= 0) Marshal.ThrowExceptionForHR(volume.SetMasterVolumeLevelScalar(level, ref none));
    if (level > 0) volume.SetMute(false, ref none);
    Marshal.ThrowExceptionForHR(volume.GetMasterVolumeLevelScalar(out now));
    return (int)Math.Round(now * 100);
  }
  public static bool Muted(int flow) { bool now; Marshal.ThrowExceptionForHR(Open(flow).GetMute(out now)); return now; }
  public static void Mute(int flow, bool on) { Guid none = Guid.Empty; Marshal.ThrowExceptionForHR(Open(flow).SetMute(on, ref none)); }
}
'@
`;
// The same switches as the Wi-Fi and Bluetooth buttons in Quick settings.
const radios = String.raw`
Add-Type -AssemblyName System.Runtime.WindowsRuntime
[Windows.Devices.Radios.Radio,Windows.System.Devices,ContentType=WindowsRuntime] | Out-Null
$asTask = ([System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object { $_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1 -and $_.GetParameters()[0].ParameterType.Name -like 'IAsyncOperation?1' })[0]
function Wait-For($operation, $type) {
  $task = $asTask.MakeGenericMethod($type).Invoke($null, @($operation))
  if (-not $task.Wait(8000)) { throw 'timeout' }
  $task.Result
}
$list = Wait-For ([Windows.Devices.Radios.Radio]::GetRadiosAsync()) ([System.Collections.Generic.IReadOnlyList[Windows.Devices.Radios.Radio]])
`;
const theme = "HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Themes\\Personalize";

// Each script is fixed text: the only values in it come from the table above.
async function flip(name) {
  const [what, on] = switches[name];
  if (what === "sound" || what === "mic") {
    await powershell(
      `$ErrorActionPreference='Stop'\n${audio}\n[Sound]::Mute(${what === "mic" ? 1 : 0}, $${on})`,
    ).catch(() => {
      throw Error(what === "mic" ? "No microphone was found." : "No speaker was found.");
    });
    return what === "mic"
      ? on
        ? "Microphone off for every app. Turn it on again from the notch or the dashboard."
        : "Microphone on"
      : on
        ? "Sound off"
        : "Sound on";
  }
  if (what === "theme") {
    await powershell(
      `$ErrorActionPreference='Stop'
foreach ($n in 'AppsUseLightTheme','SystemUsesLightTheme') { Set-ItemProperty -Path '${theme}' -Name $n -Value ${on ? 0 : 1} -Type DWord }
Add-Type -Namespace Win -Name Tell -MemberDefinition '[DllImport("user32.dll", CharSet=CharSet.Unicode)] public static extern IntPtr SendMessageTimeout(IntPtr h, uint m, IntPtr w, string l, uint f, uint t, out IntPtr r);'
$r=[IntPtr]::Zero
[Win.Tell]::SendMessageTimeout([IntPtr]0xffff, 0x1A, [IntPtr]::Zero, 'ImmersiveColorSet', 2, 1000, [ref]$r) | Out-Null`,
    );
    return on ? "Dark mode on" : "Light mode on";
  }
  const label = what === "WiFi" ? "Wi-Fi" : what;
  const said = await powershell(
    `$ErrorActionPreference='Stop'\n${radios}
$radio = $list | Where-Object { "$($_.Kind)" -eq '${what}' } | Select-Object -First 1
if (-not $radio) { 'none'; exit }
Wait-For ($radio.SetStateAsync('${on ? "On" : "Off"}')) ([Windows.Devices.Radios.RadioAccessStatus])`,
  ).catch(() => "failed");
  if (said === "none") throw Error(`This PC has no ${label}.`);
  if (said !== "Allowed")
    throw Error(`Windows did not let Jarvis change ${label}.`);
  return `${label} ${on ? "on" : "off"}`;
}
// What the dashboard and the notch show. A part this PC lacks stays null.
async function readStatus() {
  const out = await powershell(
    `${audio}
$s = [ordered]@{ volume=$null; muted=$null; micMuted=$null; brightness=$null; battery=$null; charging=$null; wifi=$null; bluetooth=$null; dark=$null; memory=$null; diskFree=$null; diskTotal=$null; cpu=$null }
try { $s.volume=[Sound]::Level(-1); $s.muted=[Sound]::Muted(0) } catch {}
try { $s.micMuted=[Sound]::Muted(1) } catch {}
try { $s.brightness=[int](Get-CimInstance -Namespace root/wmi WmiMonitorBrightness -ErrorAction Stop | Select-Object -First 1).CurrentBrightness } catch {}
try { $b=Get-CimInstance Win32_Battery | Select-Object -First 1; if ($b) { $s.battery=[int]$b.EstimatedChargeRemaining; $s.charging=($b.BatteryStatus -eq 2) } } catch {}
try { $o=Get-CimInstance Win32_OperatingSystem; $s.memory=[int](100*(1-$o.FreePhysicalMemory/$o.TotalVisibleMemorySize)) } catch {}
try { $d=Get-CimInstance Win32_LogicalDisk -Filter "DeviceID='$env:SystemDrive'"; $s.diskFree=[math]::Round($d.FreeSpace/1GB,1); $s.diskTotal=[math]::Round($d.Size/1GB) } catch {}
try { $s.cpu=[int](Get-CimInstance Win32_Processor | Measure-Object LoadPercentage -Average).Average } catch {}
try { $s.dark=((Get-ItemProperty '${theme}').AppsUseLightTheme -eq 0) } catch {}
try { ${radios.trim()}
foreach ($r in $list) { if ("$($r.Kind)" -eq 'WiFi') { $s.wifi=("$($r.State)" -eq 'On') } elseif ("$($r.Kind)" -eq 'Bluetooth') { $s.bluetooth=("$($r.State)" -eq 'On') } } } catch {}
$s | ConvertTo-Json -Compress`,
  );
  return JSON.parse(out);
}

let native;
function windowsNative() {
  if (native) return native;
  const koffi = require("koffi");
  const user = koffi.load("user32.dll");
  return (native = {
    key: user.func("void keybd_event(uint8_t, uint8_t, uint32_t, uintptr_t)"),
    lock: user.func("int LockWorkStation()"),
    post: user.func("int PostMessageW(intptr_t, uint32_t, intptr_t, intptr_t)"),
    sleep: () =>
      koffi.load("powrprof.dll").func("int SetSuspendState(int, int, int)")(
        0,
        0,
        0,
      ),
  });
}

// confirm(question, button) must resolve to true before anything here can
// lose work. closeAll() closes the listed windows through their own prompts.
async function runSystem(text, { confirm, openPage, closeAll }) {
  if (process.platform !== "win32")
    throw Error("System commands need Windows.");
  if (!validSystem(text)) throw Error("Unsupported system command");
  const set = level.exec(text);
  if (set) {
    // Only a checked number from 0 to 100 reaches the script.
    const value = Number(set[2]);
    if (set[1] === "volume")
      return (
        "Volume " +
        (await powershell(`${audio}\n[Sound]::Level(${value / 100})`)) +
        "%"
      );
    return brightness(String(value));
  }
  if (keys[text]) {
    const [code, times, done] = keys[text];
    for (let i = 0; i < times; i++) {
      windowsNative().key(code, 0, 0, 0);
      windowsNative().key(code, 0, 2, 0);
    }
    return done;
  }
  if (switches[text]) return flip(text);
  if (chords[text]) {
    const [codes, done] = chords[text];
    // 1 marks the Windows and arrow keys as such, 2 lets a key go.
    const wide = (code) => ([WIN, 0x25, 0x27].includes(code) ? 1 : 0);
    const { key } = windowsNative();
    for (const code of codes) key(code, 0, wide(code), 0);
    for (const code of codes.toReversed()) key(code, 0, wide(code) | 2, 0);
    return done;
  }
  if (text === "screen_off") {
    // After the key or click that asked for it, which would wake the screen.
    setTimeout(() => windowsNative().post(0xffff, 0x112, 0xf170, 2), 900);
    return "Screen off. Move the mouse to wake it.";
  }
  if (text === "time")
    return (
      "It is " +
      new Date().toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" })
    );
  if (text === "date")
    return (
      "Today is " +
      new Date().toLocaleDateString("en-GB", {
        weekday: "long",
        day: "numeric",
        month: "long",
        year: "numeric",
      })
    );
  if (text === "volume_status") {
    const s = await readStatus();
    if (s.volume === null) return "Windows did not report the volume.";
    return `Volume is ${s.volume}%${s.muted ? ", muted" : ""}`;
  }
  if (text === "brightness_status") {
    const s = await readStatus();
    return s.brightness === null
      ? "This screen does not report its brightness."
      : `Brightness is ${s.brightness}%`;
  }
  if (text === "pc_status") {
    const s = await readStatus();
    return [
      s.cpu !== null && `Processor ${s.cpu}% busy`,
      s.memory !== null && `memory ${s.memory}% used`,
      s.diskFree !== null && `${s.diskFree} GB of ${s.diskTotal} GB free on disk`,
      s.battery !== null && `battery ${s.battery}%`,
    ]
      .filter(Boolean)
      .join(", ");
  }
  if (text === "brightness_up") return brightness("$now + 15");
  if (text === "brightness_down") return brightness("$now - 15");
  if (text.endsWith("_settings")) {
    await openPage(settingsPages[text.replace("_settings", "")]);
    return "Settings opened";
  }
  if (text === "battery") {
    const [percent, state] = (
      await powershell(
        "$b = Get-CimInstance Win32_Battery | Select-Object -First 1; if ($b) { \"$($b.EstimatedChargeRemaining) $($b.BatteryStatus)\" }",
      )
    ).split(" ");
    if (!percent) return "This PC has no battery.";
    return `Battery ${percent}%${state === "2" ? ", plugged in" : ""}`;
  }
  if (confirmed[text] && !(await confirm(...confirmed[text])))
    throw Error("Action cancelled");
  if (text === "lock") {
    if (!windowsNative().lock()) throw Error("Windows could not lock the screen.");
    return "Screen locked";
  }
  if (text === "sleep") {
    // Reply first; the call returns only once the PC wakes up.
    setTimeout(() => windowsNative().sleep(), 1200);
    return "Going to sleep";
  }
  if (text === "close_all_windows") return closeAll();
  if (text === "empty_recycle_bin") {
    await powershell("Clear-RecycleBin -Force -ErrorAction SilentlyContinue");
    return "Recycle Bin emptied";
  }
  // No waiting time: with one, Windows would close apps without letting them
  // ask about unsaved work.
  const flag = { shutdown: "/s", restart: "/r", sign_out: "/l" }[text];
  if (flag) {
    await run(
      path.join(process.env.SystemRoot || "C:\\Windows", "System32/shutdown.exe"),
      flag === "/l" ? [flag] : [flag, "/t", "0"],
      { windowsHide: true },
    );
    return "Windows is closing";
  }
  throw Error("Unsupported system command");
}
async function brightness(value) {
  const now = await powershell(
    `$ErrorActionPreference = 'Stop'
$now = (Get-CimInstance -Namespace root/wmi WmiMonitorBrightness | Select-Object -First 1).CurrentBrightness
$to = [Math]::Max(0, [Math]::Min(100, ${value}))
Get-CimInstance -Namespace root/wmi WmiMonitorBrightnessMethods | Select-Object -First 1 | Invoke-CimMethod -MethodName WmiSetBrightness -Arguments @{ Timeout = [uint32]1; Brightness = [byte]$to } | Out-Null
$to`,
  ).catch(() => {
    throw Error("This screen does not let Windows change its brightness.");
  });
  return "Brightness " + now + "%";
}

module.exports = {
  commands,
  confirmed,
  validSystem,
  systemCommand,
  runSystem,
  readStatus,
};
