import * as fs from 'fs';
import * as path from 'path';
import { fileURLToPath } from 'url';
import { dirname } from 'path';
import { CopilotClient, CopilotSession } from "@github/copilot-sdk";

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);

import type { SessionOverrides, UserSession } from '../interface/sdkType.js';
import { DEFAULT_MCP_SERVERS } from "../mcp/mcp-config.js";
import { AGENT_JOE } from '../agents/joe.js';

export const MAX_SESSIONS = 15;
export const MAX_SESSIONS_PER_USER = 5;
export const SESSION_TIMEOUT = 15 * 60 * 1000;

export const WORK_FILES_PATH = process.env.WORK_FILES_PATH ?? '\\\\penfilev10\\online va$\\General WI';
export const MAIN_WORKING_PATH = process.env.MAIN_WORKING_PATH ?? '\\\\penfilev10\\';

export const client = new CopilotClient({
  cliArgs: ["--allow-all-tools"],
  //useStdio: false,
});

export let systemMessageFromFile: string;

function injectPaths(template: string): string {
  return template
    .replace(/\{\{WORK_FILES_PATH\}\}/g, WORK_FILES_PATH)
    .replace(/\{\{MAIN_WORKING_PATH\}\}/g, MAIN_WORKING_PATH);
}

export async function initializeCopilotService() {
  console.log('Starting Copilot client...');
  await client.start();
  console.log('Copilot client started');

  try {
    const defaultSystemMessageFilePath = path.join(__dirname, 'DEFAULT_SYSTEM_MESSAGE.md');
    const rawTemplate = fs.readFileSync(defaultSystemMessageFilePath, 'utf8');
    systemMessageFromFile = injectPaths(rawTemplate);
    console.log('DEFAULT_SYSTEM_MESSAGE.md loaded and paths injected successfully.');
  } catch (error: any) {
    console.error(`Error reading default system message file: ${error.message}`);
    systemMessageFromFile = "You are a helpful assistant.";
  }

  // Optional demo seeding: populate in-memory sessions for a given NTID
  const demoNtid = process.env.DEMO_PRESEED_NTID;
  const demoCount = process.env.DEMO_PRESEED_COUNT ? parseInt(process.env.DEMO_PRESEED_COUNT, 10) : 0;
  if (demoNtid && demoCount > 0) {
    console.log(`Seeding ${demoCount} demo sessions for ${demoNtid}`);
    seedDemoUserSessions(demoNtid, demoCount);
  }
};

export const activeSessions = new Map<string, UserSession>();
export const userToSessions = new Map<string, Set<string>>();
export const sessionTimeouts = new Map<string, NodeJS.Timeout>();

// Create lightweight dummy sessions for demo/testing without contacting the SDK.
// These are sufficient for exercising per-user limits and cleanup paths.
export function seedDemoUserSessions(ntid: string, targetCount: number) {
  if (!ntid || targetCount <= 0) return;
  if (!userToSessions.has(ntid)) userToSessions.set(ntid, new Set());
  const existing = userToSessions.get(ntid)!.size;
  const toCreate = Math.max(0, targetCount - existing);
  for (let i = 0; i < toCreate; i++) {
    const sessionId = `demo-${ntid}-${Date.now()}-${i}`;

    // Minimal fake CopilotSession contract used by the controllers
    const fakeSession: any = {
      sessionId,
      async destroy() { /* noop */ },
      async abort() { /* noop */ },
      async send(_opts: any) { return; },
      on(_cb: (event: any) => void) { return () => { }; },
    };

    const userSession: UserSession = { session: fakeSession, userId: ntid, createdAt: new Date(), messageCount: 0, greeting: '', messages: [] };
    activeSessions.set(sessionId, userSession);
    userToSessions.get(ntid)!.add(sessionId);

    // Keep a timeout so cleanup paths behave similarly to real sessions
    const timeout = setTimeout(() => {
      cleanupSession(sessionId);
    }, SESSION_TIMEOUT);
    sessionTimeouts.set(sessionId, timeout);
  }
  console.log(`Demo sessions seeded. User ${ntid} now has ${userToSessions.get(ntid)!.size} sessions.`);
}

export async function createCopilotSession(overrides?: SessionOverrides): Promise<CopilotSession> {
  const { model, streaming, systemMessageContent, customAgents, mcpServers } = overrides ?? {};
  const config: any = {
    model: model ?? "gpt-4.1", ///gpt-5.mini
    streaming: streaming ?? true,
    systemMessage: { mode: "prepend", content: systemMessageContent ?? systemMessageFromFile },
    customAgents: customAgents ?? AGENT_JOE,
    mcpServers: mcpServers ?? DEFAULT_MCP_SERVERS,
  };
  console.log('MCP servers loading:', Object.keys(config.mcpServers));
  return await client.createSession(config);
};

export function cleanupSession(sessionId: string) {
  const userSession = activeSessions.get(sessionId);
  if (userSession) {
    userSession.session.destroy().catch((err) => {
      console.error(`Error destroying session ${sessionId}:`, err);
    });
    activeSessions.delete(sessionId);
    const userSessions = userToSessions.get(userSession.userId);
    if (userSessions) {
      userSessions.delete(sessionId);
      if (userSessions.size === 0) userToSessions.delete(userSession.userId);
    }
  }
  const timeout = sessionTimeouts.get(sessionId);
  if (timeout) clearTimeout(timeout);
  sessionTimeouts.delete(sessionId);

  console.log(`Session ${sessionId} cleaned up. Active sessions: ${activeSessions.size}`);
};

/// Need to update lastUsedAt on session access to prevent premature cleanup
export function resetSessionTimeout(sessionId: string) {
  const existingTimeout = sessionTimeouts.get(sessionId);
  if (existingTimeout) clearTimeout(existingTimeout);
  const timeout = setTimeout(() => {
    console.log(`Session ${sessionId} timed out after inactivity`);
    cleanupSession(sessionId);
  }, SESSION_TIMEOUT);
  sessionTimeouts.set(sessionId, timeout);
};

export function getUserSessionCount(userId: string): number {
  return userToSessions.get(userId)?.size || 0;
};