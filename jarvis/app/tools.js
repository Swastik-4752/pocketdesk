// The Tools page: projects on this computer, GitHub through the person's own
// `gh` sign-in, Gmail, YouTube and Chrome. Nothing here stores a password.
const fs = require("node:fs/promises");
const { existsSync } = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawn, execFile } = require("node:child_process");
const { once } = require("node:events");
const { fileURLToPath } = require("node:url");
const { promisify } = require("node:util");
const run = promisify(execFile);

const home = os.homedir();
const editors = () => {
  const local = process.env.LOCALAPPDATA || "";
  return [
    ["VS Code", path.join(local, "Programs/Microsoft VS Code/Code.exe")],
    [
      "VS Code",
      path.join(process.env.ProgramFiles || "", "Microsoft VS Code/Code.exe"),
    ],
    ["Cursor", path.join(local, "Programs/cursor/Cursor.exe")],
    [
      "Antigravity IDE",
      path.join(local, "Programs/Antigravity IDE/Antigravity IDE.exe"),
    ],
  ].filter(([, exe]) => path.isAbsolute(exe) && existsSync(exe));
};
// Folders that usually hold projects, one level deep.
const roots = [
  "Desktop",
  "OneDrive/Desktop",
  "Documents",
  "OneDrive/Documents",
  "Downloads",
  "source/repos",
  "projects",
  "AndroidStudioProjects",
  ".gemini/antigravity/scratch",
  ".gemini/antigravity-ide/scratch",
  "",
].map((dir) => path.join(home, dir));
const marks = [
  ".git",
  "package.json",
  "pyproject.toml",
  "requirements.txt",
  "pom.xml",
  "build.gradle",
  "Cargo.toml",
  "go.mod",
  "platformio.ini",
];
const time = (file) =>
  fs.stat(file).then(
    (s) => s.mtimeMs,
    () => 0,
  );
async function editorFolders() {
  const found = [];
  for (const name of ["Code", "Cursor", "Antigravity IDE"]) {
    const user = path.join(process.env.APPDATA || home, name, "User");
    try {
      const saved = JSON.parse(
        await fs.readFile(
          path.join(user, "globalStorage/storage.json"),
          "utf8",
        ),
      );
      found.push(...Object.keys(saved.profileAssociations?.workspaces || {}));
    } catch {}
  }
  return found.flatMap((uri) => {
    try {
      return uri.startsWith("file:") ? [fileURLToPath(uri)] : [];
    } catch {
      return [];
    }
  });
}
let projects = [],
  readAt = 0;
async function recentProjects({ fresh = false } = {}) {
  if (!fresh && projects.length && Date.now() - readAt < 60000) return projects;
  const known = await editorFolders();
  const nested = await Promise.all(
    roots.map((root) =>
      fs.readdir(root, { withFileTypes: true }).then(
        (list) =>
          list
            .filter(
              (d) =>
                d.isDirectory() &&
                !d.name.startsWith(".") &&
                d.name !== "node_modules",
            )
            .slice(0, 200)
            .map((d) => path.join(root, d.name)),
        () => [],
      ),
    ),
  );
  const all = [
    ...new Map(
      [...known, ...nested.flat()].map((dir) => [dir.toLowerCase(), dir]),
    ).values(),
  ];
  const holders = new Set(roots.map((dir) => dir.toLowerCase()));
  const opened = new Set(known.map((dir) => dir.toLowerCase()));
  const found = await Promise.all(
    all.map(async (dir) => {
      if (holders.has(dir.toLowerCase())) return null;
      const times = await Promise.all(
        marks.map((mark) => time(path.join(dir, mark))),
      );
      const isProject = times.some(Boolean) || opened.has(dir.toLowerCase());
      if (!isProject) return null;
      // The Git index changes with every add, commit and checkout.
      const at = Math.max(
        await time(dir),
        await time(path.join(dir, ".git/index")),
        await time(path.join(dir, ".git/HEAD")),
      );
      return at
        ? { name: path.basename(dir), dir, at, git: times[0] > 0 }
        : null;
    }),
  );
  projects = found
    .filter(Boolean)
    .sort((a, b) => b.at - a.at)
    .slice(0, 40);
  readAt = Date.now();
  return projects;
}
const plain = (text) =>
  String(text || "")
    .toLowerCase()
    .replace(/[^\p{L}\p{M}\p{N}]+/gu, " ")
    .trim();
function findProject(name, list = projects) {
  const want = plain(name);
  if (want.length < 2) return null;
  const by = (test) => list.filter((p) => test(plain(p.name)));
  const exact = by((n) => n === want);
  if (exact.length) return exact[0];
  const starts = by((n) => n.startsWith(want));
  if (starts.length) return starts[0];
  const within = by((n) => n.includes(want));
  return within.length === 1 ? within[0] : null;
}
async function openProject(name) {
  await recentProjects();
  const project = findProject(name);
  if (!project) throw Error("No project with that name was found.");
  return openFolder(project.dir);
}
// Only a folder from the list opens, in an installed editor or Explorer.
async function openFolder(dir) {
  const project = projects.find((p) => p.dir === dir);
  if (!project) throw Error("That project is not in the list.");
  const [editor] = editors();
  const exe = editor
    ? editor[1]
    : path.join(process.env.SystemRoot || "C:\\Windows", "explorer.exe");
  const child = spawn(exe, [project.dir], { detached: true, stdio: "ignore" });
  await once(child, "spawn");
  child.unref();
  return project.name + " opened in " + (editor ? editor[0] : "Explorer");
}

async function gh(args) {
  const { stdout } = await run("gh", args, {
    windowsHide: true,
    timeout: 20000,
    maxBuffer: 8 << 20,
  });
  return JSON.parse(stdout);
}
async function github() {
  try {
    const [repos, prs, notes] = await Promise.all([
      gh([
        "api",
        "user/repos?sort=pushed&per_page=12",
        "--jq",
        "[.[] | {name: .full_name, url: .html_url, at: .pushed_at, private}]",
      ]),
      gh([
        "api",
        "search/issues?q=is:open+is:pr+author:@me&per_page=8",
        "--jq",
        "[.items[] | {name: .title, url: .html_url, at: .updated_at}]",
      ]).catch(() => []),
      gh([
        "api",
        "notifications?per_page=8",
        "--jq",
        "[.[] | {name: .subject.title, repo: .repository.full_name, url: .repository.html_url, at: .updated_at}]",
      ]).catch(() => []),
    ]);
    return { repos, prs, notes };
  } catch (error) {
    return {
      error:
        error?.code === "ENOENT"
          ? "Install GitHub CLI (gh) to see your repositories here."
          : /auth|login|401/i.test(String(error?.stderr || ""))
            ? "Sign in with “gh auth login” in a terminal, then refresh."
            : "GitHub could not be reached. Check your connection and refresh.",
    };
  }
}

const address = /^[^\s@<>,;:"]{1,64}@[^\s@<>,;:"]+\.[^\s@<>,;:"]{2,}$/;
// A Gmail draft. Jarvis fills it in; the person presses Send.
function composeURL({ to = "", subject = "", body = "" } = {}) {
  to = String(to).trim();
  if (to && !address.test(to)) throw Error("Check the email address.");
  const url = new URL("https://mail.google.com/mail/");
  url.search = new URLSearchParams({
    view: "cm",
    fs: "1",
    to,
    su: String(subject).slice(0, 300),
    body: String(body).slice(0, 4000),
  }).toString();
  return url.href;
}
// A web address, or a search for anything else.
function browseURL(text) {
  const s = String(text || "").trim();
  if (!s) return "https://www.google.com/";
  if (/^https?:\/\/\S+$/i.test(s) && URL.canParse(s)) return s;
  if (/^(?:[a-z0-9-]+\.)+[a-z]{2,}(?:\/\S*)?$/i.test(s)) return "https://" + s;
  return (
    "https://www.google.com/search?q=" +
    encodeURIComponent(s.slice(0, 300).toWellFormed())
  );
}
// Sites that open by name, in the browser the person is signed in to.
const sites = {
  gmail: "https://mail.google.com/",
  github: "https://github.com/",
  "youtube music": "https://music.youtube.com/",
  "google drive": "https://drive.google.com/",
  "google docs": "https://docs.google.com/",
  "google maps": "https://maps.google.com/",
  "google calendar": "https://calendar.google.com/",
  chatgpt: "https://chatgpt.com/",
  linkedin: "https://www.linkedin.com/",
  instagram: "https://www.instagram.com/",
  facebook: "https://www.facebook.com/",
  "whatsapp web": "https://web.whatsapp.com/",
};
const verb = "(?:kholo|khol do|khol de|open karo|open kar do|dikhao|dikha do)";
// A typed or spoken request for one of these tools, or undefined.
function toolCommand(text) {
  const s = String(text || "")
    .trim()
    .replace(/^(?:hey |hi )?jarvis[, ]+/i, "")
    .replace(/[.!?।]+$/u, "")
    .replace(/\s+/g, " ");
  const low = s.toLowerCase();
  const site = new RegExp(`^(?:open )?(.+?)(?: ${verb})?$`).exec(low);
  if (site && low !== site[1] && Object.hasOwn(sites, site[1]))
    return { url: sites[site[1]] };
  if (
    new RegExp(
      `^(?:show |open )?(?:my )?(?:recent )?projects?(?: ${verb})?$`,
    ).test(low) &&
    /projects/.test(low)
  )
    return { page: "projects" };
  if (
    new RegExp(
      `^(?:show |open )?(?:my )?(?:github )?(?:repos|repositories|pull requests)(?: ${verb})?$`,
    ).test(low)
  )
    return { page: "github" };
  const mail =
    /^(?:(?:write|send|compose) (?:an? )?)?(?:e-?mail|mail)(?: to)? (\S+@\S+?)(?: (?:ko )?(?:likho|bhejo|karo))?(?: (?:about|subject|regarding) (.+))?$/i.exec(
      s,
    ) || /^(\S+@\S+) ko (?:e-?mail|mail) (?:likho|bhejo|karo)$/i.exec(s);
  if (mail && address.test(mail[1]))
    return { url: composeURL({ to: mail[1], subject: mail[2] || "" }) };
}
// "open project jiwa", "jiwa project kholo"
function projectCommand(text) {
  const m =
    /^open (?:the |my )?project (.{2,80})$/i.exec(text) ||
    new RegExp(`^(.{2,80}?) project (?:ko )?${verb}$`, "i").exec(text) ||
    /^open (?:the |my )?(.{2,80}?) project$/i.exec(text);
  return m?.[1].trim();
}
module.exports = {
  recentProjects,
  findProject,
  openProject,
  openFolder,
  github,
  composeURL,
  browseURL,
  toolCommand,
  projectCommand,
};
