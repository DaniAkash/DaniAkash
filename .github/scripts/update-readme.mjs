// Refreshes the posts, talks and stats blocks in README.md. Only text between
// the <!-- name:start --> / <!-- name:end --> markers is rewritten.
import { readFile, writeFile } from "node:fs/promises";

const USER = "DaniAkash";
const SITE = "https://daniakash.com";
const README = new URL("../../README.md", import.meta.url);
const EVENTS = new URL(
  "../../daniakash.com/src/content/speaking/events.json",
  import.meta.url,
);
const TIME_ZONE = "Asia/Kolkata";
const DAY_MS = 24 * 60 * 60 * 1000;
const MAX_REPOS = 100;
const SEARCH_LIMIT = 1000;

const token = process.env.GITHUB_TOKEN;
if (!token) throw new Error("GITHUB_TOKEN is required");

const monthYear = (date) =>
  date.toLocaleDateString("en-US", {
    month: "short",
    year: "numeric",
    timeZone: TIME_ZONE,
  });

const dayMonthYear = (date) =>
  date.toLocaleDateString("en-GB", {
    day: "numeric",
    month: "short",
    year: "numeric",
    timeZone: TIME_ZONE,
  });

const replaceBlock = (text, name, body) => {
  const pattern = new RegExp(
    `(<!-- ${name}:start -->)[\\s\\S]*?(<!-- ${name}:end -->)`,
  );
  if (!pattern.test(text)) throw new Error(`Missing ${name} markers`);
  return text.replace(pattern, (_, start, end) => `${start}\n${body}\n${end}`);
};

const decodeEntities = (value) =>
  value
    .replace(/^<!\[CDATA\[|\]\]>$/g, "")
    .replace(/&#(\d+);/g, (_, code) => String.fromCodePoint(Number(code)))
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&amp;/g, "&")
    .trim();

const tag = (item, name) => {
  const match = item.match(new RegExp(`<${name}>([\\s\\S]*?)</${name}>`));
  return match ? decodeEntities(match[1]) : "";
};

const renderPosts = async () => {
  const response = await fetch(`${SITE}/rss.xml`);
  if (!response.ok) throw new Error(`RSS fetch failed: ${response.status}`);
  const xml = await response.text();
  const posts = [...xml.matchAll(/<item>([\s\S]*?)<\/item>/g)]
    .map(([, item]) => ({
      title: tag(item, "title"),
      link: tag(item, "link"),
      date: new Date(tag(item, "pubDate")),
    }))
    .filter((post) => post.link.includes("/posts/"))
    .sort((a, b) => b.date - a.date)
    .slice(0, 3);
  return posts
    .map((post) => `- [${post.title}](${post.link}) · ${monthYear(post.date)}`)
    .join("\n");
};

const talkLink = (talk) => {
  const links = talk.video ? [`[Video](${talk.video})`] : [];
  const cta = talk.cta ?? [];
  const slides = cta.find((item) => /slides/i.test(item.title));
  const code = cta.find((item) => /^code$/i.test(item.title));
  const extra = slides ?? code;
  if (extra) {
    const label = extra.url.includes("github.com") ? "Code" : "Slides";
    links.push(`[${label}](${extra.url})`);
  }
  return links.join(" · ");
};

const renderTalks = async () => {
  const years = JSON.parse(await readFile(EVENTS, "utf8"));
  const talks = years
    .flatMap((year) => year.events)
    .map((talk) => ({ ...talk, when: new Date(talk.date) }))
    .sort((a, b) => b.when - a.when);
  const recent = talks.slice(0, 3).map((talk) => {
    const title = talk.title.replace(" - ", ": ");
    const event = talk.name.replace(/\s+\d{4}$/, "");
    const links = talkLink(talk);
    return `- **${title}**, ${event}, ${monthYear(talk.when)}${links ? ` · ${links}` : ""}`;
  });
  return `${recent.join("\n")}\n\n[All ${talks.length} talks →](${SITE}/speaking/)`;
};

const graphql = async (query, variables = {}) => {
  const response = await fetch("https://api.github.com/graphql", {
    method: "POST",
    headers: {
      authorization: `bearer ${token}`,
      "content-type": "application/json",
    },
    body: JSON.stringify({ query, variables }),
  });
  const json = await response.json();
  if (!response.ok || json.errors) {
    throw new Error(`GraphQL failed: ${JSON.stringify(json.errors ?? json)}`);
  }
  return json.data;
};

const COMMITS_QUERY = `query($login: String!, $from: DateTime!, $to: DateTime!) {
  user(login: $login) {
    contributionsCollection(from: $from, to: $to) {
      commitContributionsByRepository(maxRepositories: 100) {
        repository { isPrivate primaryLanguage { name color } }
        contributions { totalCount }
      }
    }
  }
}`;

const publicCommitsByRepo = async (from, to) => {
  const data = await graphql(COMMITS_QUERY, {
    login: USER,
    from: from.toISOString(),
    to: to.toISOString(),
  });
  const entries =
    data.user.contributionsCollection.commitContributionsByRepository;
  if (entries.length >= MAX_REPOS) {
    throw new Error(
      `Commit contributions hit the ${MAX_REPOS}-repo cap between ${from.toISOString()} and ${to.toISOString()}`,
    );
  }
  return entries.filter((entry) => !entry.repository.isPrivate);
};

const sumCommits = (entries) =>
  entries.reduce((total, entry) => total + entry.contributions.totalCount, 0);

const searchCount = async (query) => {
  const data = await graphql(
    "query($q: String!) { search(type: ISSUE, query: $q, first: 1) { issueCount } }",
    { q: query },
  );
  return data.search.issueCount;
};

const isoDay = (date) => date.toISOString().slice(0, 10);

// Search stops paging at 1,000 results, so the year is summed in smaller merge-date windows.
const mergeWindows = (from, to, parts = 12) => {
  const span = Math.ceil((to - from) / DAY_MS / parts);
  const windows = [];
  for (
    let start = from;
    start <= to;
    start = new Date(start.getTime() + span * DAY_MS)
  ) {
    const end = new Date(
      Math.min(start.getTime() + (span - 1) * DAY_MS, to.getTime()),
    );
    windows.push(`${isoDay(start)}..${isoDay(end)}`);
  }
  return windows;
};

const mergedPrLines = async (from, to) => {
  let additions = 0;
  let deletions = 0;
  for (const window of mergeWindows(from, to)) {
    let after = null;
    do {
      const data = await graphql(
        `query($q: String!, $after: String) {
          search(type: ISSUE, query: $q, first: 100, after: $after) {
            issueCount
            pageInfo { hasNextPage endCursor }
            nodes { ... on PullRequest { additions deletions } }
          }
        }`,
        {
          q: `author:${USER} is:pr is:public is:merged merged:${window}`,
          after,
        },
      );
      if (data.search.issueCount > SEARCH_LIMIT) {
        throw new Error(
          `Merged PR search for ${window} returned more than ${SEARCH_LIMIT} results`,
        );
      }
      for (const pr of data.search.nodes) {
        additions += pr.additions;
        deletions += pr.deletions;
      }
      after = data.search.pageInfo.hasNextPage
        ? data.search.pageInfo.endCursor
        : null;
    } while (after);
  }
  return { additions, deletions };
};

const compact = (value) =>
  value >= 1e6
    ? `${(value / 1e6).toFixed(2)}M`
    : value >= 1e3
      ? `${Math.round(value / 1e3)}K`
      : String(value);

const shieldsText = (value) =>
  encodeURIComponent(value.replace(/-/g, "--").replace(/_/g, "__"));

const badge = (alt, label, message, color) =>
  `![${alt}](https://img.shields.io/badge/${shieldsText(label)}-${shieldsText(message)}-${color}?style=flat-square)`;

const renderStats = async (now) => {
  const yearAgo = new Date(now.getTime() - 365 * DAY_MS);
  const since = yearAgo.toISOString().slice(0, 10);
  const { user } = await graphql(
    "query($login: String!) { user(login: $login) { createdAt } }",
    { login: USER },
  );

  let allCommits = 0;
  const firstYear = new Date(user.createdAt).getUTCFullYear();
  for (let year = firstYear; year <= now.getUTCFullYear(); year++) {
    const from = new Date(Date.UTC(year, 0, 1));
    const to = new Date(Date.UTC(year, 11, 31, 23, 59, 59));
    allCommits += sumCommits(await publicCommitsByRepo(from, to));
  }
  const recentRepos = await publicCommitsByRepo(yearAgo, now);

  const counts = {
    commits: [sumCommits(recentRepos), allCommits],
    prs: [
      await searchCount(`author:${USER} is:pr is:public created:>=${since}`),
      await searchCount(`author:${USER} is:pr is:public`),
    ],
    issues: [
      await searchCount(`author:${USER} is:issue is:public created:>=${since}`),
      await searchCount(`author:${USER} is:issue is:public`),
    ],
  };
  const lines = await mergedPrLines(yearAgo, now);

  const languages = new Map();
  for (const entry of recentRepos) {
    const language = entry.repository.primaryLanguage;
    if (!language) continue;
    const current = languages.get(language.name) ?? {
      color: language.color,
      commits: 0,
    };
    current.commits += entry.contributions.totalCount;
    languages.set(language.name, current);
  }
  const languageTotal = [...languages.values()].reduce(
    (total, language) => total + language.commits,
    0,
  );
  const languageBadges = [...languages.entries()]
    .sort((a, b) => b[1].commits - a[1].commits)
    .slice(0, 5)
    .map(([name, { color, commits }]) => {
      const share = `${Math.round((100 * commits) / languageTotal)}%`;
      return badge(
        `${name} ${share}`,
        name,
        share,
        (color ?? "#555555").replace("#", "").toLowerCase(),
      );
    })
    .join(" ");

  const number = (value) => value.toLocaleString("en-US");
  const row = (label, [recent, total]) =>
    `| ${label} | **${number(recent)}** | ${number(total)} |`;
  const added = `+${compact(lines.additions)}`;
  const removed = `-${compact(lines.deletions)}`;

  return [
    "| | Last 12 months | All time |",
    "|:---|:---|:---|",
    row("Commits", counts.commits),
    row("Pull requests", counts.prs),
    row("Issues", counts.issues),
    "",
    `**Lines changed in merged PRs, last 12 months** &nbsp; ${badge(added, added, "added", "2da44e")} ${badge(removed, removed, "removed", "cf222e")}`,
    "",
    `**Languages, last 12 months** &nbsp; ${languageBadges}`,
    "",
    `<sub>Counts public work only, BrowserOS and other org repos included. Language share is by commits. Last updated ${dayMonthYear(now)}.</sub>`,
  ].join("\n");
};

const now = new Date();
const original = await readFile(README, "utf8");
let next = replaceBlock(original, "posts", await renderPosts());
next = replaceBlock(next, "talks", await renderTalks());
const stats = await renderStats(now);
const withoutDate = (text) => text.replace(/ Last updated [^.<]*\./, "");
const statsBlock = (text) =>
  text.match(/<!-- stats:start -->([\s\S]*?)<!-- stats:end -->/)?.[1] ?? "";
// Keep the old block, date included, when only the date would change.
if (withoutDate(statsBlock(original)).trim() !== withoutDate(stats).trim()) {
  next = replaceBlock(next, "stats", stats);
}

if (next === original) {
  console.log("README.md is already up to date");
} else {
  await writeFile(README, next);
  console.log("README.md updated");
}
