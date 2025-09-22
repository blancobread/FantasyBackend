// src/routes/league.ts
import { FastifyInstance } from "fastify";
import NodeCache from "node-cache";
import { z } from "zod";
import { getScoreboard, getTeams, getMatchups } from "../espn.js";

const cache = new NodeCache({ stdTTL: 60 });
const memo = async <T>(k: string, fn: () => Promise<T>) =>
  cache.get<T>(k) ??
  (await (async () => {
    const v = await fn();
    cache.set(k, v);
    return v;
  })());

export async function leagueRoutes(app: FastifyInstance) {
  app.get("/api/scoreboard", async (_req, reply) =>
    reply.send(await memo("scoreboard", getScoreboard))
  );
  app.get("/api/teams", async (_req, reply) =>
    reply.send(await memo("teams", getTeams))
  );
  app.get("/api/matchups/:week", async (req, reply) => {
    const week = z.coerce.number().parse((req.params as any).week);
    reply.send(await memo(`matchups:${week}`, () => getMatchups(week)));
  });
}
