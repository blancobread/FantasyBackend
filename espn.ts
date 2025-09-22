// src/services/espn.ts
import { Client } from "espn-fantasy-football-api/node"; // Node build
import { env } from "./config.js";

const client = new Client({
  leagueId: Number(env.LEAGUE_ID),
  seasonId: Number(env.SEASON),
  // cookies optional for public leagues:
  espnS2: env.ESPN_S2,
  SWID: env.SWID,
});

export async function getScoreboard() {
  // returns current/most recent scoring period scoreboard
  return client.getScoreboard();
}

export async function getTeams() {
  return client.getTeams();
}

export async function getMatchups(week: number) {
  // boxscores for a given NFL week (scoringPeriodId)
  return client.getBoxscoreForWeek({
    scoringPeriodId: week,
    matchupPeriodId: week,
  });
}
