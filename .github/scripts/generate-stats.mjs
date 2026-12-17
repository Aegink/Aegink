import fs from "node:fs";
import path from "node:path";

const user = process.env.PROFILE_USER || "Aegink";
const token = process.env.GITHUB_TOKEN || process.env.GH_TOKEN || "";
const apiBase = "https://api.github.com";

const themes = {
  light: {
    bg: "#ffffff",
    panel: "#f8fafc",
    border: "#d0d7de",
    text: "#0f172a",
    muted: "#64748b",
    accent: "#6366f1",
    accent2: "#06b6d4",
    track: "#e2e8f0",
  },
  dark: {
    bg: "#0d1117",
    panel: "#161b22",
    border: "#30363d",
    text: "#f0f6fc",
    muted: "#8b949e",
    accent: "#818cf8",
    accent2: "#22d3ee",
    track: "#21262d",
  },
};

const font = "'Segoe UI', 'Helvetica Neue', Arial, sans-serif";

async function fetchJson(url) {
  const headers = {
    Accept: "application/vnd.github+json",
    "X-GitHub-Api-Version": "2022-11-28",
    "User-Agent": `${user}-profile-assets`,
  };
  if (token) headers.Authorization = `Bearer ${token}`;
  const res = await fetch(url, { headers });
  if (!res.ok) {
    const body = await res.text().catch(() => "");
    throw new Error(`GitHub API ${res.status} ${url}: ${body.slice(0, 200)}`);
  }
  return res.json();
}

async function fetchRepos() {
  const repos = [];
  for (let page = 1; page <= 10; page++) {
    const batch = await fetchJson(
      `${apiBase}/users/${user}/repos?per_page=100&type=owner&sort=pushed&page=${page}`,
    );
    if (!Array.isArray(batch) || batch.length === 0) break;
    repos.push(...batch);
    if (batch.length < 100) break;
  }
  return repos;
}

async function collectData() {
  const profile = await fetchJson(`${apiBase}/users/${user}`);
  const repos = await fetchRepos();
  const originals = repos.filter((repo) => !repo.fork);
  const stats = {
    publicRepos: Number(profile.public_repos || repos.length),
    stars: originals.reduce((sum, repo) => sum + Number(repo.stargazers_count || 0), 0),
    forks: originals.reduce((sum, repo) => sum + Number(repo.forks_count || 0), 0),
    followers: Number(profile.followers || 0),
  };

  const languageBytes = new Map();
  const candidates = [...originals].sort((a, b) =>
    String(b.pushed_at || "").localeCompare(String(a.pushed_at || "")),
  ).slice(0, 40);
  for (const repo of candidates) {
    try {
      const langs = await fetchJson(`${apiBase}/repos/${user}/${repo.name}/languages`);
      for (const [name, bytes] of Object.entries(langs || {})) {
        languageBytes.set(name, (languageBytes.get(name) || 0) + Number(bytes || 0));
      }
    } catch (err) {
      console.warn(`skip languages for ${repo.name}: ${err.message}`);
    }
  }

  const sorted = [...languageBytes.entries()].sort((a, b) => b[1] - a[1]);
  const top = sorted.slice(0, 5).map(([name, bytes]) => ({ name, bytes }));
  const restBytes = sorted.slice(5).reduce((sum, [, bytes]) => sum + bytes, 0);
  if (restBytes > 0) top.push({ name: "Other", bytes: restBytes });
  const total = top.reduce((sum, item) => sum + item.bytes, 0) || 1;
  const languages = top.map((item) => ({
    name: item.name,
    bytes: item.bytes,
    pct: (item.bytes / total) * 100,
  }));
  return { stats, languages, updated: new Date().toISOString().slice(0, 10) };
}

function esc(value) {
  return String(value)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

function fmtInt(value) {
  return Number(value).toLocaleString("en-US");
}

function fmtPct(value) {
  return `${value.toFixed(1)}%`;
}

function statsSvg(themeName, stats, updated) {
  const c = themes[themeName];
  const metrics = [
    ["Public repos", fmtInt(stats.publicRepos)],
    ["Stars", fmtInt(stats.stars)],
    ["Forks", fmtInt(stats.forks)],
    ["Followers", fmtInt(stats.followers)],
  ];
  const boxes = metrics
    .map(([label, value], i) => {
      const x = 24 + i * 110;
      return `<rect x="${x}" y="66" width="102" height="86" rx="12" fill="${c.panel}" stroke="${c.border}"/>
  <text x="${x + 51}" y="108" text-anchor="middle" font-family="${font}" font-size="25" font-weight="700" fill="${c.text}">${esc(value)}</text>
  <text x="${x + 51}" y="132" text-anchor="middle" font-family="${font}" font-size="11" fill="${c.muted}">${esc(label)}</text>`;
    })
    .join("\n  ");
  return `<svg xmlns="http://www.w3.org/2000/svg" width="480" height="220" viewBox="0 0 480 220" role="img" aria-label="GitHub stats for ${esc(user)}">
  <defs>
    <linearGradient id="accent" x1="0" y1="0" x2="1" y2="0">
      <stop offset="0" stop-color="${c.accent}"/>
      <stop offset="1" stop-color="${c.accent2}"/>
    </linearGradient>
  </defs>
  <rect x="1" y="1" width="478" height="218" rx="18" fill="${c.bg}" stroke="${c.border}"/>
  <rect x="24" y="24" width="4" height="22" rx="2" fill="url(#accent)"/>
  <text x="38" y="42" font-family="${font}" font-size="18" font-weight="700" fill="${c.text}">GitHub Stats</text>
  <text x="456" y="42" text-anchor="end" font-family="${font}" font-size="10" fill="${c.muted}">public repos · original projects</text>
  ${boxes}
  <text x="24" y="204" font-family="${font}" font-size="10" fill="${c.muted}">Updated ${esc(updated)} · auto-generated by GitHub Actions</text>
</svg>
`;
}

function langsSvg(themeName, languages, updated) {
  const c = themes[themeName];
  const rows = languages.length > 0 ? languages : [{ name: "No data", bytes: 0, pct: 0 }];
  const rowSvg = rows
    .map((item, i) => {
      const y = 78 + i * 24;
      const barWidth = Math.max(2, Math.round((item.pct / 100) * 276));
      return `<text x="24" y="${y}" font-family="${font}" font-size="12" font-weight="600" fill="${c.text}">${esc(item.name)}</text>
  <rect x="118" y="${y - 9}" width="276" height="9" rx="4.5" fill="${c.track}"/>
  <rect x="118" y="${y - 9}" width="${barWidth}" height="9" rx="4.5" fill="url(#accent)"/>
  <text x="456" y="${y}" text-anchor="end" font-family="${font}" font-size="11" fill="${c.muted}">${fmtPct(item.pct)}</text>`;
    })
    .join("\n  ");
  return `<svg xmlns="http://www.w3.org/2000/svg" width="480" height="220" viewBox="0 0 480 220" role="img" aria-label="Top languages for ${esc(user)}">
  <defs>
    <linearGradient id="accent" x1="0" y1="0" x2="1" y2="0">
      <stop offset="0" stop-color="${c.accent}"/>
      <stop offset="1" stop-color="${c.accent2}"/>
    </linearGradient>
  </defs>
  <rect x="1" y="1" width="478" height="218" rx="18" fill="${c.bg}" stroke="${c.border}"/>
  <rect x="24" y="24" width="4" height="22" rx="2" fill="url(#accent)"/>
  <text x="38" y="42" font-family="${font}" font-size="18" font-weight="700" fill="${c.text}">Top Languages</text>
  <text x="456" y="42" text-anchor="end" font-family="${font}" font-size="10" fill="${c.muted}">by code bytes · original repos</text>
  ${rowSvg}
  <text x="24" y="204" font-family="${font}" font-size="10" fill="${c.muted}">Updated ${esc(updated)} · auto-generated by GitHub Actions</text>
</svg>
`;
}

async function main() {
  const { stats, languages, updated } = await collectData();
  const outDir = path.resolve("assets");
  fs.mkdirSync(outDir, { recursive: true });
  for (const themeName of ["light", "dark"]) {
    fs.writeFileSync(
      path.join(outDir, `stats-${themeName}.svg`),
      statsSvg(themeName, stats, updated),
    );
    fs.writeFileSync(
      path.join(outDir, `langs-${themeName}.svg`),
      langsSvg(themeName, languages, updated),
    );
  }
  console.log(
    `generated assets for ${user}: repos=${stats.publicRepos} stars=${stats.stars} forks=${stats.forks} followers=${stats.followers} languages=${languages.map((l) => `${l.name}:${l.pct.toFixed(1)}%`).join(",")}`,
  );
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
