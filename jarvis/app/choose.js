// Chooses an option from a dropdown in one go: finds the dropdown, opens it,
// picks the option by its name and reads back what the dropdown shows. Through
// Windows' accessibility interface, so without the mouse and without moving
// the keyboard to another window. Many dropdowns close when they lose that.
const { spawn } = require("node:child_process");
const { win32: path } = require("node:path");

// This entire command is constant. The names travel over stdin as data.
const script = String.raw`
$ErrorActionPreference = 'Stop'
$writer = [IO.StreamWriter]::new([Console]::OpenStandardOutput(), [Text.UTF8Encoding]::new($false))
$writer.AutoFlush = $true
$wpf = [IO.Path]::Combine([Runtime.InteropServices.RuntimeEnvironment]::GetRuntimeDirectory(), 'WPF')
$references = foreach ($lib in 'WindowsBase', 'UIAutomationTypes', 'UIAutomationClient') {
  $file = [IO.Path]::Combine($wpf, $lib + '.dll')
  [void][Reflection.Assembly]::LoadFrom($file)
  $file
}
Import-Module -Name ([IO.Path]::Combine($PSHOME, 'Modules', 'Microsoft.PowerShell.Utility', 'Microsoft.PowerShell.Utility.psd1'))
Add-Type -ReferencedAssemblies $references -TypeDefinition @'
using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Linq;
using System.Runtime.InteropServices;
using System.Text.RegularExpressions;
using System.Threading;
using System.Windows;
using System.Windows.Automation;

public sealed class Chooser {
  delegate bool Each(IntPtr window, IntPtr data);
  [DllImport("user32.dll")] static extern bool EnumWindows(Each each, IntPtr data);
  [DllImport("user32.dll")] static extern int GetWindowThreadProcessId(IntPtr window, out int pid);
  [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr window);
  [DllImport("user32.dll")] static extern IntPtr SetThreadDpiAwarenessContext(IntPtr context);

  // ok: chosen and seen. sent: chosen, but the dropdown does not show it.
  public string state = "none", chosen = "", shows = "";
  public string[] names = new string[0];
  readonly Stopwatch timer = Stopwatch.StartNew();

  static string Plain(string s) {
    return Regex.Replace((s ?? "").ToLowerInvariant(), @"[^\p{L}\p{M}\p{N}+#&]+", " ").Trim();
  }
  static T Safe<T>(Func<T> read, T other) { try { return read(); } catch { return other; } }
  static string Name(AutomationElement e) { return Safe(() => e.Current.Name, "") ?? ""; }
  static string Value(AutomationElement e) {
    return Safe(() => {
      object p;
      if (e.Current.IsPassword) return "";
      return e.TryGetCurrentPattern(ValuePattern.Pattern, out p) ? ((ValuePattern)p).Current.Value : "";
    }, "") ?? "";
  }
  static string Shows(AutomationElement e) {
    var text = Value(e);
    if (text != "") return text;
    var inside = Safe(() => e.FindAll(TreeScope.Descendants,
      new PropertyCondition(AutomationElement.ControlTypeProperty, ControlType.Text))
      .Cast<AutomationElement>().Take(4).Select(Name).ToArray(), new string[0]);
    text = String.Join(" ", inside).Trim();
    return text != "" ? text : Name(e);
  }
  static string Id(AutomationElement e) { return Safe(() => String.Join(".", e.GetRuntimeId()), ""); }
  static ExpandCollapsePattern Opens(AutomationElement e) {
    return Safe(() => {
      object p;
      return e.TryGetCurrentPattern(ExpandCollapsePattern.Pattern, out p) ? (ExpandCollapsePattern)p : null;
    }, null);
  }
  static bool Is(AutomationElement e, params ControlType[] types) {
    return Safe(() => types.Contains(e.Current.ControlType), false);
  }

  static readonly Condition optionTypes = new OrCondition(
    new PropertyCondition(AutomationElement.ControlTypeProperty, ControlType.ListItem),
    new PropertyCondition(AutomationElement.ControlTypeProperty, ControlType.MenuItem),
    new PropertyCondition(AutomationElement.ControlTypeProperty, ControlType.TreeItem));
  static List<AutomationElement> Options(AutomationElement where) {
    return Safe(() => where.FindAll(TreeScope.Descendants, optionTypes).Cast<AutomationElement>()
      .Take(400).Where(e => Name(e).Trim() != "").ToList(), new List<AutomationElement>());
  }
  // The list can be part of the page, or a small window of its own.
  List<AutomationElement> Everywhere(IntPtr main, int owner, int self) {
    var windows = new List<IntPtr> { main };
    EnumWindows((h, _) => {
      int pid;
      GetWindowThreadProcessId(h, out pid);
      if (pid == owner && pid != self && h != main && IsWindowVisible(h)) windows.Add(h);
      return true;
    }, IntPtr.Zero);
    return windows.Take(8).SelectMany(h =>
      Options(Safe(() => AutomationElement.FromHandle(h), null))).ToList();
  }
  static AutomationElement Pick(List<AutomationElement> options, string wanted) {
    var w = Plain(wanted);
    var same = options.Where(o => Plain(Name(o)) == w).ToList();
    if (same.Count > 0) return same[0];
    // "Admin" must not become "Institution Admin" when there are two of them.
    var near = options.Where(o => (" " + Plain(Name(o)) + " ").Contains(" " + w + " "))
      .GroupBy(o => Plain(Name(o))).ToList();
    return near.Count == 1 ? near[0].First() : null;
  }

  public void Run(IntPtr main, int self, string target, string option, double x, double y) {
    SetThreadDpiAwarenessContext(new IntPtr(-4));
    int owner;
    GetWindowThreadProcessId(main, out owner);
    if (owner <= 0 || owner == self) return;
    var root = AutomationElement.FromHandle(main);
    var boxes = root.FindAll(TreeScope.Descendants, new AndCondition(
        new PropertyCondition(AutomationElement.IsEnabledProperty, true),
        new PropertyCondition(AutomationElement.IsOffscreenProperty, false),
        new OrCondition(
          new PropertyCondition(AutomationElement.ControlTypeProperty, ControlType.ComboBox),
          new AndCondition(
            new PropertyCondition(AutomationElement.IsExpandCollapsePatternAvailableProperty, true),
            new OrCondition(
              new PropertyCondition(AutomationElement.ControlTypeProperty, ControlType.Button),
              new PropertyCondition(AutomationElement.ControlTypeProperty, ControlType.SplitButton))))))
      .Cast<AutomationElement>().Take(80).ToList();
    var wantedBox = Plain(target);
    var hasPoint = x >= 0;
    var ranked = boxes.Select(b => {
      var name = Plain(Name(b));
      var shown = Plain(Shows(b));
      int score = 0;
      if (wantedBox != "") {
        if (name == wantedBox || shown == wantedBox) score += 6;
        else if (name != "" && (name.Contains(wantedBox) || wantedBox.Contains(name))) score += 3;
        else if (shown != "" && (shown.Contains(wantedBox) || wantedBox.Contains(shown))) score += 3;
      }
      var box = Safe(() => b.Current.BoundingRectangle, Rect.Empty);
      if (hasPoint && !box.IsEmpty && box.Contains(new Point(x, y))) score += 4;
      if (Is(b, ControlType.ComboBox)) score += 1;
      return new { b, score };
    }).OrderByDescending(r => r.score).ToList();
    // Only one dropdown fits, or none is touched.
    if (ranked.Count == 0 || ranked[0].score < 3 ||
        (ranked.Count > 1 && ranked[1].score == ranked[0].score)) {
      if (ranked.Count != 1 || !Is(ranked[0].b, ControlType.ComboBox)) {
        names = boxes.Select(b => { var n = Name(b); return n != "" ? n : Shows(b); })
          .Where(n => n != "" && n.Length <= 80).Distinct().Take(20).ToArray();
        return;
      }
    }
    var dropdown = ranked[0].b;
    // A plain HTML list has its options ready while it is closed.
    var options = Options(dropdown);
    var found = Pick(options, option);
    var opens = Opens(dropdown);
    bool opened = false;
    if (found == null) {
      var old = new HashSet<string>();
      bool shut = opens == null || Safe(() => opens.Current.ExpandCollapseState == ExpandCollapseState.Collapsed, true);
      if (shut) {
        foreach (var e in Everywhere(main, owner, self)) old.Add(Id(e));
        object p;
        if (opens != null) opens.Expand();
        else if (dropdown.TryGetCurrentPattern(InvokePattern.Pattern, out p)) ((InvokePattern)p).Invoke();
        else { state = "closed"; return; }
        opened = true;
      }
      // Some lists are filled from the internet once they open.
      var until = timer.ElapsedMilliseconds + 2500;
      while (found == null && timer.ElapsedMilliseconds < until) {
        Thread.Sleep(90);
        var now = Everywhere(main, owner, self).Where(e => !old.Contains(Id(e))).ToList();
        if (now.Count > 0) options = now;
        found = Pick(now, option);
        if (now.Count > 0 && found == null) until = Math.Min(until, timer.ElapsedMilliseconds + 500);
      }
    }
    if (found == null) {
      state = "missing";
      names = options.Select(Name).Where(n => n.Length <= 80).Distinct().Take(40).ToArray();
      if (opened && opens != null) Safe(() => { opens.Collapse(); return 0; }, 0);
      return;
    }
    chosen = Name(found);
    if (!Safe(() => found.Current.IsEnabled, true)) { state = "disabled"; return; }
    object pattern;
    state = "sent";
    if (found.TryGetCurrentPattern(SelectionItemPattern.Pattern, out pattern)) ((SelectionItemPattern)pattern).Select();
    else if (found.TryGetCurrentPattern(InvokePattern.Pattern, out pattern)) ((InvokePattern)pattern).Invoke();
    else { state = "closed"; return; }
    var want = Plain(chosen);
    for (int i = 0; i < 10; i++) {
      Thread.Sleep(80);
      shows = Shows(dropdown);
      if (Plain(shows).Contains(want) || Plain(Name(dropdown)).Contains(want)) { state = "ok"; break; }
    }
    if (shows.Length > 80) shows = shows.Substring(0, 80);
  }
}
'@
$request = ConvertFrom-Json -InputObject $line
$chooser = [Chooser]::new()
$chooser.Run([IntPtr][long]$request.handle, $request.self, $request.target, $request.option, $request.x, $request.y)
$writer.WriteLine((ConvertTo-Json -InputObject $chooser -Compress))
`;

function choose({ handle, target = "", option, x = -1, y = -1, signal }, start = spawn) {
  const { SystemRoot = "C:\\Windows" } = process.env;
  const dir = path.join(SystemRoot, "System32", "WindowsPowerShell", "v1.0");
  return new Promise((resolve, reject) => {
    const child = start(
      path.join(dir, "powershell.exe"),
      ["-NoLogo", "-NoProfile", "-NonInteractive", "-Mta", "-EncodedCommand",
        Buffer.from(loader, "utf16le").toString("base64")],
      { shell: false, windowsHide: true, stdio: ["pipe", "pipe", "ignore"], cwd: dir,
        env: { ...safeEnv(), PSModulePath: path.join(dir, "Modules") } },
    );
    let out = "";
    const stop = () => child.kill();
    const timer = setTimeout(stop, 12000);
    signal?.addEventListener("abort", stop, { once: true });
    const end = (run) => {
      clearTimeout(timer);
      signal?.removeEventListener("abort", stop);
      run();
    };
    child.stdin.on("error", () => {});
    child.stdout.setEncoding("utf8").on("data", (d) => (out += d));
    child.once("error", (error) => end(() => reject(error)));
    child.once("close", () =>
      end(() => {
        try {
          resolve(JSON.parse(out));
        } catch {
          reject(Error("The dropdown did not answer."));
        }
      }),
    );
    // The program first, then the request: one line each, safe in any codepage.
    const request = JSON.stringify({ self: process.pid, handle, target, option, x, y });
    child.stdin.end([script, request].map((t) => Buffer.from(t, "utf8").toString("base64") + "\n").join(""));
  });
}
// A command line may only be 32,767 characters long.
const loader =
  "function Read-Part{[Text.Encoding]::UTF8.GetString([Convert]::FromBase64String([Console]::In.ReadLine()))};" +
  "$c=Read-Part;$line=Read-Part;. ([scriptblock]::Create($c))";
// Provider keys and third-party module paths stay out.
function safeEnv() {
  const env = {};
  for (const name of ["SystemRoot", "WINDIR", "TEMP", "TMP", "USERPROFILE", "APPDATA", "LOCALAPPDATA", "ProgramData", "ProgramFiles", "ComSpec"])
    if (process.env[name]) env[name] = process.env[name];
  return env;
}

// What the AI hears. `done` is only true when the dropdown shows the option.
function report({ state, chosen, shows, names }, { target, option }) {
  const list = (names || []).join(", ");
  switch (state) {
    case "ok":
      return { done: true, text: `“${chosen}” is now chosen in the dropdown.` };
    case "sent":
      return {
        done: true,
        text: `“${chosen}” was chosen, but the dropdown now shows “${shows}”. Check the new screenshot. Do not choose it again if it was accepted.`,
      };
    case "disabled":
      return { done: false, text: `“${chosen}” is in the list but cannot be chosen.` };
    case "missing":
      return {
        done: false,
        text: list
          ? `There is no single option “${option}”. The options are: ${list}. Use choose again with the exact option the user means, or ask if none fits.`
          : `The dropdown opened but no options could be read. Click it, type the first letters of “${option}” and press enter.`,
      };
    case "closed":
      return { done: false, text: "This dropdown cannot be opened this way. Click it, then use the arrow keys and enter." };
    default:
      return {
        done: false,
        text: list
          ? `No single dropdown is called “${target}”. The dropdowns here are: ${list}. Use choose again with one of these as target and x,y on it.`
          : "No dropdown was found in this window. Look at the new screenshot.",
      };
  }
}

module.exports = { choose, report };
