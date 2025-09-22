// index.ts
// Start with: node --env-file=.env --import tsx ./index.ts

import express from "express";
import fetch, { Headers } from "node-fetch";
import pino from "pino";
// index.ts (server)
import cors from "cors";

const log = pino({ level: process.env.LOG_LEVEL || "info" });

const PORT = Number(process.env.PORT || 3001);
const LEAGUE_ID = process.env.LEAGUE_ID;
const SEASON = process.env.SEASON || "2025";

// ESPN cookies for private leagues
const ESPN_S2 = process.env.ESPN_S2;
const SWID = process.env.SWID;

// Use the ESPN "reads" host to avoid HTML redirects:
const ESPN_BASE = "https://lm-api-reads.fantasy.espn.com";

// Minimal “health” print so you can see env came through:
(function bootSanity() {
  const swidLooksValid = !!SWID && SWID.startsWith("{") && SWID.endsWith("}");
  const cookiesPresent = Boolean(ESPN_S2 && SWID);
  log.info({
    PORT,
    LEAGUE_ID_present: Boolean(LEAGUE_ID),
    SEASON,
    cookiesPresent,
    swidLooksValid,
  });
})();

if (!LEAGUE_ID) {
  log.error("Missing LEAGUE_ID env var");
  process.exit(1);
}

const app = express();

app.use(cors({ origin: ["http://localhost:5173", "http://localhost:3000"] }));

// add near other imports/helpers
type SimpleMatchup = {
  id: number;
  week: number;
  home: { teamId: number; name: string; points: number };
  away: { teamId: number; name: string; points: number };
  winner: "HOME" | "AWAY" | "TIE" | "UNDECIDED";
};

// helper to build "City Team" name
const teamDisplayName = (t: any) =>
  [t?.location, t?.nickname].filter(Boolean).join(" ");

// NEW: simple scoreboard route
app.get("/api/scoreboard/simple", async (req, res) => {
  const week =
    (req.query.week as string | undefined) &&
    Number(req.query.week as string) > 0
      ? Number(req.query.week as string)
      : undefined;

  const q = new URLSearchParams();
  q.append("view", "mMatchupScore");
  q.append("view", "mTeam");
  if (week) q.append("scoringPeriodId", String(week));

  try {
    const league = await espnGet(
      `/apis/v3/games/ffl/seasons/${SEASON}/segments/0/leagues/${LEAGUE_ID}?${q}`
    );

    // index teams by id for names
    const teamsById = new Map<number, any>();
    (league?.teams ?? []).forEach((t: any) => teamsById.set(t.id, t));

    const schedule: any[] = Array.isArray(league?.schedule)
      ? league.schedule
      : [];
    const getTeamName = (t: any, id?: number) =>
      (t?.name && String(t.name).trim()) ||
      [t?.location, t?.nickname].filter(Boolean).join(" ").trim() ||
      (t?.abbrev ? String(t.abbrev).trim() : "") ||
      (typeof id === "number" ? `Team ${id}` : "Team");

    const simple: SimpleMatchup[] = schedule
      .filter((m) => (week ? m.matchupPeriodId === week : true))
      .map((m) => {
        const homeTeam = teamsById.get(m?.home?.teamId) ?? {};
        const awayTeam = teamsById.get(m?.away?.teamId) ?? {};
        return {
          id: m.id,
          week: m.matchupPeriodId,
          home: {
            teamId: m?.home?.teamId,
            name: getTeamName(homeTeam, m?.home?.teamId),
            points: Number(m?.home?.totalPoints ?? 0),
          },
          away: {
            teamId: m?.away?.teamId,
            name: getTeamName(awayTeam, m?.away?.teamId),
            points: Number(m?.away?.totalPoints ?? 0),
          },
          winner: (m.winner as any) ?? "UNDECIDED",
        };
      });

    res.json(simple);
  } catch (err: any) {
    res
      .status(500)
      .json({ error: err?.message || "failed to build simple scoreboard" });
  }
});

// --- helper to call ESPN with cookies and return JSON ---
async function espnGet(pathAndQuery: string) {
  const url = `${ESPN_BASE}${pathAndQuery}`;

  const headers = new Headers();
  // User-Agent helps avoid some CDN oddities
  headers.set(
    "User-Agent",
    "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome Safari"
  );

  // Cookies (required for private leagues). These names are case-insensitive,
  // but we’ll match what the browser sends.
  if (ESPN_S2 && SWID) {
    headers.set("Cookie", `espn_s2=${ESPN_S2}; SWID=${SWID}`);
  }

  const res = await fetch(url, {
    method: "GET",
    headers,
    // Do not auto-follow to HTML landing pages
    redirect: "manual",
  });

  // Some ESPN edges return 302 to marketing pages; detect and fail loudly.
  if (res.status === 302) {
    const loc = res.headers.get("location");
    throw new Error(
      `ESPN returned 302 redirect to ${loc}. This usually means cookies are missing/invalid or the host is wrong.`
    );
  }

  if (!res.ok) {
    const text = await res.text();
    throw new Error(
      `ESPN ${res.status} ${res.statusText} — body starts with: ${text.slice(
        0,
        120
      )}`
    );
  }

  // Must be JSON here; if it isn't, you'll see a parse error
  return res.json();
}

// --- routes ---

// Basic health
app.get("/", (_req, res) => {
  res.json({ ok: true, leagueId: LEAGUE_ID, season: SEASON });
});

// Teams
app.get("/api/teams", async (_req, res) => {
  try {
    const data = await espnGet(
      `/apis/v3/games/ffl/seasons/${SEASON}/segments/0/leagues/${LEAGUE_ID}?view=mTeam`
    );
    // The shape includes "teams" array; normalize to [] if absent
    res.json(Array.isArray(data?.teams) ? data.teams : []);
  } catch (err: any) {
    log.error({ err }, "teams fetch failed");
    res.status(500).json({ error: err?.message || "teams failed" });
  }
});

app.get("/api/teams/simple", async (_req, res) => {
  const league = await espnGet(
    `/apis/v3/games/ffl/seasons/${SEASON}/segments/0/leagues/${LEAGUE_ID}?view=mTeam`
  );
  const teams = (league?.teams ?? []).map((t: any) => ({
    id: t.id,
    name: getTeamName(t, t.id),
    abbrev: t.abbrev ?? null,
  }));
  res.json(teams);
});

// Scoreboard (optionally ?week=)
app.get("/api/scoreboard", async (req, res) => {
  const week =
    (req.query.week as string | undefined) &&
    Number(req.query.week as string) > 0
      ? Number(req.query.week as string)
      : undefined;

  // We’ll always request matchup+team data; week is optional.
  const q = new URLSearchParams();
  q.append("view", "mMatchupScore");
  q.append("view", "mTeam");
  if (week) q.append("scoringPeriodId", String(week));

  const path = `/apis/v3/games/ffl/seasons/${SEASON}/segments/0/leagues/${LEAGUE_ID}?${q}`;

  try {
    const league = await espnGet(path);

    // Pull out the matchups for the week, if present
    const schedule = Array.isArray(league?.schedule) ? league.schedule : [];
    const matchups = week
      ? schedule.filter((m: any) => m.matchupPeriodId === week)
      : schedule;

    res.json({
      week: week ?? league?.status?.latestScoringPeriod ?? null,
      matchups,
    });
  } catch (err: any) {
    log.error({ err }, "scoreboard fetch failed");
    res.status(500).json({ error: err?.message || "scoreboard failed" });
  }
});

app.listen(PORT, () => {
  log.info(`API listening on http://localhost:${PORT}`);
});
