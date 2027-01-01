// Every program in this person's Start menu, so "open Spotify" or "open OBS"
// works without a fixed list. Only an entry Windows itself listed can start.
const { execFile, spawn } = require("node:child_process");
const path = require("node:path");
const { once } = require("node:events");
const { promisify } = require("node:util");

const plain = (text) =>
  String(text || "")
    .toLowerCase()
    .replace(/[^\p{L}\p{M}\p{N}]+/gu, " ")
    .trim();
// Manuals, uninstallers and web links sit in the Start menu too.
const clutter =
  /\b(?:uninstall|documentation|manuals?|licen[cs]es?|eula|revision history|installation notes|readme|release notes|website|help|faqs?|example scripts?)\b/i;

let apps = [];
async function load() {
  if (process.platform !== "win32") return apps;
  const { stdout } = await promisify(execFile)(
    path.join(
      process.env.SystemRoot || "C:\\Windows",
      "System32/WindowsPowerShell/v1.0/powershell.exe",
    ),
    [
      "-NoProfile",
      "-NonInteractive",
      "-Command",
      "[Console]::OutputEncoding = [Text.UTF8Encoding]::new($false); Get-StartApps | ConvertTo-Json -Compress",
    ],
    { windowsHide: true, timeout: 30000, maxBuffer: 8 << 20 },
  );
  setApps(JSON.parse(stdout));
  return apps;
}
function setApps(list) {
  apps = [list]
    .flat()
    .filter(
      (a) =>
        typeof a?.Name === "string" &&
        typeof a.AppID === "string" &&
        !clutter.test(a.Name) &&
        !/^https?:/i.test(a.AppID),
    )
    .map((a) => ({ name: a.Name, id: a.AppID, key: plain(a.Name) }));
}
// The one app a name means: the exact name, else the shortest name that
// starts with it, else the only one that contains it as whole words.
function findInstalled(name) {
  const want = plain(name);
  if (want.length < 2) return null;
  const exact = apps.find((a) => a.key === want);
  if (exact) return exact;
  const starts = apps
    .filter((a) => a.key.startsWith(want + " "))
    .sort((a, b) => a.key.length - b.key.length);
  if (starts.length) return starts[0];
  const squeezed = want.replaceAll(" ", "");
  const same = apps.find((a) => a.key.replaceAll(" ", "") === squeezed);
  if (same) return same;
  const within = apps.filter((a) => (" " + a.key + " ").includes(" " + want + " "));
  return within.length === 1 ? within[0] : null;
}
async function openInstalled(name) {
  const found = findInstalled(name);
  if (!found) throw Error("Unsupported app");
  const child = spawn(
    path.join(process.env.SystemRoot || "C:\\Windows", "explorer.exe"),
    ["shell:AppsFolder\\" + found.id],
    { detached: true, stdio: "ignore" },
  );
  await once(child, "spawn");
  child.unref();
  return found.name;
}
// Full names, and the short ones people say: "chrome", "vlc", "vs code".
const appNames = () => [
  ...["Chrome", "Edge", "VS Code", "VLC", "Teams", "WhatsApp", "Opera", "OBS"].filter(
    (name) => apps.some((a) => a.key.includes(plain(name).replace("vs", "studio"))),
  ),
  ...apps.map((a) => a.name),
];
module.exports = { load, setApps, findInstalled, openInstalled, appNames };
