import "dotenv/config";
import { z } from "zod";

const Env = z.object({
  PORT: z.coerce.number().default(3001),
  LEAGUE_ID: z.string(),
  SEASON: z.coerce.number(),
  ESPN_S2: z.string().optional(),
  SWID: z.string().optional(),
});

export const env = Env.parse(process.env);
