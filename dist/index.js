"use strict";
// index.ts
// Local dev: node --env-file=.env --import tsx ./index.ts
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
const express_1 = __importDefault(require("express"));
const cors_1 = __importDefault(require("cors"));
const pino_1 = __importDefault(require("pino"));
require("dotenv/config");
// ----- Config / Env ----------------------------------------------------------
const log = (0, pino_1.default)({ level: process.env.LOG_LEVEL || "info" });
const PORT = Number(process.env.PORT || 3001);
const LEAGUE_ID = process.env.LEAGUE_ID;
const SEASON = process.env.SEASON || "2025";
// ESPN cookies for private leagues
const ESPN_S2 = process.env.ESPN_S2;
const SWID = process.env.SWID;
// Use the ESPN "reads" host to avoid HTML redirects
const ESPN_BASE = "https://lm-api-reads.fantasy.espn.com";
// quick sanity print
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
// ----- App -------------------------------------------------------------------
const app = (0, express_1.default)();
app.use((0, cors_1.default)({
    origin: [
        "http://localhost:5173",
        "http://localhost:3000",
        process.env.FRONTEND_ORIGIN || "",
    ].filter(Boolean),
}));
function getTeamName(t, id) {
    // ESPN team objects can carry different name fields depending on view
    const explicit = (t?.name && String(t.name).trim()) || "";
    const composed = [t?.location, t?.nickname].filter(Boolean).join(" ").trim();
    const fallbackAbbrev = t?.abbrev ? String(t.abbrev).trim() : "";
    if (explicit)
        return explicit;
    if (composed)
        return composed;
    if (fallbackAbbrev)
        return fallbackAbbrev;
    return typeof id === "number" ? `Team ${id}` : "Team";
}
// ESPN fetch wrapper using Node 18+ global fetch
async function espnGet(pathAndQuery) {
    const url = `${ESPN_BASE}${pathAndQuery}`;
    const headers = new Headers();
    headers.set("User-Agent", "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome Safari");
    if (ESPN_S2 && SWID) {
        headers.set("Cookie", `espn_s2=${ESPN_S2}; SWID=${SWID}`);
    }
    const res = await fetch(url, {
        method: "GET",
        headers,
        redirect: "manual", // avoid 302 to marketing pages
    });
    if (res.status === 302) {
        const loc = res.headers.get("location");
        throw new Error(`ESPN returned 302 redirect to ${loc}. Cookies may be missing/invalid or host incorrect.`);
    }
    if (!res.ok) {
        const text = await res.text().catch(() => "");
        throw new Error(`ESPN ${res.status} ${res.statusText} — body: ${text.slice(0, 160)}`);
    }
    return res.json();
}
// ----- Routes ----------------------------------------------------------------
// Health
app.get("/", (_req, res) => {
    res.json({ ok: true, leagueId: LEAGUE_ID, season: SEASON });
});
// Teams (raw)
app.get("/api/teams", async (_req, res) => {
    try {
        const data = await espnGet(`/apis/v3/games/ffl/seasons/${SEASON}/segments/0/leagues/${LEAGUE_ID}?view=mTeam`);
        res.json(Array.isArray(data?.teams) ? data.teams : []);
    }
    catch (err) {
        log.error({ err }, "teams fetch failed");
        res.status(500).json({ error: err?.message || "teams failed" });
    }
});
// Teams (simple)
app.get("/api/teams/simple", async (_req, res) => {
    try {
        const league = await espnGet(`/apis/v3/games/ffl/seasons/${SEASON}/segments/0/leagues/${LEAGUE_ID}?view=mTeam`);
        const teams = (league?.teams ?? []).map((t) => ({
            id: t.id,
            name: getTeamName(t, t.id),
            abbrev: t?.abbrev ?? null,
        }));
        res.json(teams);
    }
    catch (err) {
        log.error({ err }, "teams simple failed");
        res.status(500).json({ error: err?.message || "teams simple failed" });
    }
});
// Scoreboard (full, optional ?week=)
app.get("/api/scoreboard", async (req, res) => {
    try {
        const weekParam = Number(req.query.week);
        const week = Number.isFinite(weekParam) && weekParam > 0 ? weekParam : undefined;
        const q = new URLSearchParams();
        q.append("view", "mMatchupScore");
        q.append("view", "mTeam");
        if (week)
            q.append("scoringPeriodId", String(week));
        const path = `/apis/v3/games/ffl/seasons/${SEASON}/segments/0/leagues/${LEAGUE_ID}?${q}`;
        const league = await espnGet(path);
        const schedule = Array.isArray(league?.schedule) ? league.schedule : [];
        const matchups = week
            ? schedule.filter((m) => m.matchupPeriodId === week)
            : schedule;
        res.json({
            week: week ?? league?.status?.latestScoringPeriod ?? null,
            matchups,
        });
    }
    catch (err) {
        log.error({ err }, "scoreboard fetch failed");
        res.status(500).json({ error: err?.message || "scoreboard failed" });
    }
});
// Scoreboard (simple, optional ?week=)
app.get("/api/scoreboard/simple", async (req, res) => {
    try {
        const weekParam = Number(req.query.week);
        const week = Number.isFinite(weekParam) && weekParam > 0 ? weekParam : undefined;
        const q = new URLSearchParams();
        q.append("view", "mMatchupScore");
        q.append("view", "mTeam");
        if (week)
            q.append("scoringPeriodId", String(week));
        const league = await espnGet(`/apis/v3/games/ffl/seasons/${SEASON}/segments/0/leagues/${LEAGUE_ID}?${q}`);
        // index teams for names
        const teamsById = new Map();
        (league?.teams ?? []).forEach((t) => teamsById.set(t.id, t));
        const schedule = Array.isArray(league?.schedule)
            ? league.schedule
            : [];
        const simple = schedule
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
                winner: m.winner ?? "UNDECIDED",
            };
        });
        res.json(simple);
    }
    catch (err) {
        res
            .status(500)
            .json({ error: err?.message || "failed to build simple scoreboard" });
    }
});
// ----- Start -----------------------------------------------------------------
app.listen(PORT, () => {
    log.info(`API listening on http://localhost:${PORT}`);
});
