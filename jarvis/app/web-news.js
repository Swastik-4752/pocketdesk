// Live Web & News feed for Jarvis (World, India, Local, AI / X.com-style Tech Updates).
// Uses free public RSS feeds & Hacker News API — zero API keys required.

const FEEDS = {
  ai: [
    {
      source: "HN AI",
      url: "https://hn.algolia.com/api/v1/search_by_date?query=AI&tags=story&numericFilters=points%3E20&hitsPerPage=12",
      type: "hn",
    },
    {
      source: "TechCrunch AI",
      url: "https://techcrunch.com/category/artificial-intelligence/feed/",
      type: "rss",
    },
    {
      source: "The Verge AI",
      url: "https://www.theverge.com/rss/ai-artificial-intelligence/index.xml",
      type: "rss",
    },
  ],
  india: [
    {
      source: "Google News India",
      url: "https://news.google.com/rss?hl=en-IN&gl=IN&ceid=IN:en",
      type: "rss",
    },
    {
      source: "Google News Tech IN",
      url: "https://news.google.com/rss/headlines/section/topic/TECHNOLOGY?hl=en-IN&gl=IN&ceid=IN:en",
      type: "rss",
    },
  ],
  world: [
    {
      source: "Google News World",
      url: "https://news.google.com/rss/headlines/section/topic/WORLD?hl=en-US&gl=US&ceid=US:en",
      type: "rss",
    },
  ],
  xai: [
    {
      source: "X / Social AI Buzz",
      url: "https://news.google.com/rss/search?q=site:x.com+OR+OpenAI+OR+Anthropic+OR+DeepMind+OR+xAI+OR+Groq+AI+when:2d&hl=en-US&gl=US&ceid=US:en",
      type: "rss",
    },
  ],
};

function decodeXml(s) {
  return String(s || "")
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1")
    .replace(/&amp;/g, "&")
    .replace(/&#(x[0-9a-f]+|\d+);/gi, (all, n) => {
      const code = /^x/i.test(n) ? parseInt(n.slice(1), 16) : Number(n);
      return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : all;
    })
    .replace(/&nbsp;/g, " ")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/<[^>]+>/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

function parseRss(xml, source) {
  const items = [];
  const blocks = xml.match(/<(?:item|entry)\b[\s\S]*?<\/(?:item|entry)>/gi) || [];
  for (const b of blocks.slice(0, 12)) {
    const title = decodeXml((b.match(/<title[^>]*>([\s\S]*?)<\/title>/i) || [])[1]);
    let link = decodeXml((b.match(/<link[^>]*>([\s\S]*?)<\/link>/i) || [])[1]);
    if (!link) {
      const href = b.match(/<link[^>]+href=["']([^"']+)["']/i);
      if (href) link = href[1];
    }
    const pub =
      (b.match(/<(?:pubDate|updated|published)[^>]*>([\s\S]*?)<\/(?:pubDate|updated|published)>/i) || [])[1] || "";
    const ts = pub ? Date.parse(decodeXml(pub)) || Date.now() : Date.now();
    if (title) {
      items.push({
        title: title.slice(0, 180),
        url: link,
        source,
        at: ts,
      });
    }
  }
  return items;
}

async function fetchFeed(feed) {
  const res = await fetch(feed.url, {
    headers: { "User-Agent": "JarvisDesktop/1.0" },
    signal: AbortSignal.timeout(7000),
  });
  if (!res.ok) return [];
  if (feed.type === "hn") {
    const data = await res.json();
    return (data.hits || []).map((h) => ({
      title: String(h.title || "").slice(0, 180),
      url: h.url || `https://news.ycombinator.com/item?id=${h.objectID}`,
      source: feed.source,
      at: h.created_at_i ? h.created_at_i * 1000 : Date.now(),
    }));
  }
  const xml = await res.text();
  return parseRss(xml, feed.source);
}

async function getLatestNews(category = "ai") {
  const list = FEEDS[category] || FEEDS.ai;
  const settled = await Promise.allSettled(list.map(fetchFeed));
  const merged = [];
  const seen = new Set();
  for (const r of settled) {
    if (r.status !== "fulfilled") continue;
    for (const item of r.value) {
      const key = item.title.toLowerCase().slice(0, 64);
      if (seen.has(key)) continue;
      seen.add(key);
      merged.push(item);
    }
  }
  merged.sort((a, b) => (b.at || 0) - (a.at || 0));
  return merged.slice(0, 20);
}

async function searchWeb(query) {
  const q = encodeURIComponent(String(query || "").trim());
  if (!q) return [];
  const url = `https://news.google.com/rss/search?q=${q}&hl=en-IN&gl=IN&ceid=IN:en`;
  try {
    const items = await fetchFeed({ source: "Web", url, type: "rss" });
    return items.slice(0, 12);
  } catch {
    return [];
  }
}

// What someone wants to hear news about: "" for the day's news in general.
function newsTopic(text) {
  return String(text || "")
    .toLowerCase()
    .replace(/[^\p{L}\p{M}\p{N} .&-]/gu, " ")
    .replace(
      /\b(?:hey|jarvis|please|can|could|you|tell|me|give|show|read|get|what|whats|is|are|the|a|an|any|some|latest|recent|live|new|news|headlines?|today|todays|s|top|about|on|of|for|from|in|updates?|happening|aaj|ki|ka|ke|kya|hai|samachar|khabar|khabrein|batao|sunao|dikhao|bata|do|now|right)\b|समाचार|खबरें|खबर|आज|की|का|बताओ|सुनाओ/gu,
      " ",
    )
    .replace(/\s+/g, " ")
    .trim();
}
const groups = { india: "india", indian: "india", world: "world", international: "world", global: "world", ai: "ai", "artificial intelligence": "ai", tech: "ai", technology: "ai" };
async function newsFor(topic) {
  const clean = newsTopic(topic);
  if (groups[clean]) return getLatestNews(groups[clean]);
  if (clean) return searchWeb(clean);
  const [india, world] = await Promise.all([getLatestNews("india"), getLatestNews("world")]);
  return [...india.slice(0, 4), ...world.slice(0, 4)];
}

module.exports = { getLatestNews, searchWeb, newsTopic, newsFor, FEEDS };
