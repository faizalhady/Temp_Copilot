import { eq, desc, and } from "drizzle-orm";
import type { User } from "../interface/sdkType.ts";
import db from "../config/db.js";
import { userSession } from "../db/schema.js";

export async function postNewSession(user: User, sessionId: string): Promise<boolean> {

  await db.insert(userSession).values({
    sessionId: sessionId,
    ntid: user.ntid!,
    createdAt: new Date().toISOString(),
    lastUsedAt: new Date().toISOString(),
  } satisfies typeof userSession.$inferInsert);

  return true;
}

export async function getListUserSessions(user: User): Promise<{
  sessions: Omit<typeof userSession.$inferSelect, 'ntid' | 'messages' | 'messageCount'>[];
  totalSessions: number;
}> {
  const sessions = await db.select({
    sessionId: userSession.sessionId,
    lastUsedAt: userSession.lastUsedAt,
    createdAt: userSession.createdAt,
  })
    .from(userSession)
    .where(eq(userSession.ntid, user.ntid!))
    .orderBy(desc(userSession.lastUsedAt));

  return { sessions: sessions, totalSessions: sessions.length };
}

export async function deleteSession(user: User, sessionId: string): Promise<void> {
  await db.delete(userSession)
    .where(and(eq(userSession.sessionId, sessionId), eq(userSession.ntid, user.ntid!)));
}

export async function getUserSessionMeta(user: User, sessionId: string): Promise<{ sessionId: string } | null> {
  const result = await db.select({ sessionId: userSession.sessionId })
    .from(userSession)
    .where(and(eq(userSession.sessionId, sessionId), eq(userSession.ntid, user.ntid!)))
    .limit(1);
  return result[0] ?? null;
}