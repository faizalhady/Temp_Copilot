import * as fs from 'fs';
import * as path from 'path';
import * as os from 'os';
import db from "../config/db.js";
import { userSession as userSessionTable } from '../db/schema.js';
import { eq } from 'drizzle-orm';
import { formatToolLabel } from './formatToolLabel.js';
import type { ToolAction, SessionMessage } from '../interface/sdkType.js';

// Re-export so sessionController can import from one place
export type { ToolAction };
export type StoredMessage = SessionMessage;

// ─── Sanitize strings for PostgreSQL JSON storage ─────────────────────────────
// Postgres rejects \u0000 (null bytes) in JSON columns — these appear in binary
// PDF/file tool results when the AI reads raw file content

function sanitizeForDb(value: string): string {
    return value
        .replace(/\u0000/g, '')                                     // null bytes — Postgres hard rejects these
        .replace(/[\u0001-\u0008\u000B\u000C\u000E-\u001F]/g, '')  // other non-printable control chars
        .replace(/\uFFFD/g, '');                                    // replacement chars from bad encoding
}

function sanitizeMessage(msg: StoredMessage): StoredMessage {
    return {
        ...msg,
        content: sanitizeForDb(msg.content),
        ...(msg.actions && {
            actions: msg.actions.map(action => ({
                ...action,
                ...(action.result !== undefined && { result: sanitizeForDb(action.result) }),
            })),
        }),
    };
}

// ─── Parse events.jsonl from SDK disk ────────────────────────────────────────

function parseSessionEvents(sessionId: string): StoredMessage[] {
    const eventsPath = path.join(os.homedir(), '.copilot', 'session-state', sessionId, 'events.jsonl');

    if (!fs.existsSync(eventsPath)) {
        console.warn(`No events.jsonl found for session ${sessionId}`);
        return [];
    }

    const lines = fs.readFileSync(eventsPath, 'utf8').split('\n').filter(l => l.trim());
    const messages: StoredMessage[] = [];
    let currentTurn: StoredMessage | null = null;

    for (const line of lines) {
        try {
            const event = JSON.parse(line);
            const d = event.data as any;

            switch (event.type) {

                case 'user.message': {
                    // Flush pending turn before new user message
                    if (currentTurn?.content) {
                        if (!currentTurn.actions?.length) delete currentTurn.actions;
                        messages.push(currentTurn);
                        currentTurn = null;
                    }
                    // Use original content — NOT transformedContent (has injected datetime/context)
                    messages.push({ role: 'user', content: d.content, timestamp: event.timestamp });
                    break;
                }

                case 'assistant.turn_start': {
                    // ✅ Don't reset if currentTurn already exists — accumulate actions across multiple thinking turns
                    if (!currentTurn) {
                        currentTurn = { role: 'assistant', content: '', timestamp: event.timestamp, actions: [] };
                    }
                    break;
                }

                case 'tool.execution_start': {
                    if (currentTurn) {
                        const toolCallId: string = d.toolCallId;
                        const toolName: string = d.toolName ?? toolCallId;
                        const args: Record<string, any> = d.arguments ?? {};
                        const parentToolCallId: string | undefined = d.parentToolCallId;

                        currentTurn.actions!.push({
                            toolCallId,
                            toolName,
                            displayLabel: formatToolLabel(toolName, args),
                            arguments: args,
                            status: 'started',
                            timestamp: event.timestamp,
                            ...(parentToolCallId && { parentToolCallId }),
                        });
                    }
                    break;
                }

                case 'tool.execution_complete': {
                    if (currentTurn) {
                        const toolCallId: string = d.toolCallId;
                        const success: boolean = d.success;
                        const result = d.result;
                        const toolError = d.error;
                        const parentToolCallId: string | undefined = d.parentToolCallId;

                        const resultContent: string = success
                            ? (typeof result?.content === 'string' ? result.content : JSON.stringify(result))
                            : (toolError?.message ?? 'Failed');

                        const idx = currentTurn.actions!.findIndex(a => a.toolCallId === toolCallId);

                        if (idx !== -1) {
                            currentTurn.actions![idx] = {
                                ...currentTurn.actions![idx]!,
                                status: success ? 'completed' : 'failed',
                                success,
                                result: resultContent,
                                timestamp: event.timestamp,
                            };
                        } else {
                            const toolName: string = d.toolName ?? toolCallId;
                            currentTurn.actions!.push({
                                toolCallId,
                                toolName,
                                displayLabel: formatToolLabel(toolName, {}),
                                status: success ? 'completed' : 'failed',
                                success,
                                result: resultContent,
                                timestamp: event.timestamp,
                                ...(parentToolCallId && { parentToolCallId }),
                            });
                        }
                    }
                    break;
                }

                case 'assistant.message': {
                    // Only capture top-level messages — ignore nested agent sub-messages
                    if (currentTurn && !d.parentToolCallId) {
                        currentTurn.content = d.content ?? '';
                    }
                    break;
                }

                case 'assistant.turn_end': {
                    if (currentTurn?.content) {
                        if (!currentTurn.actions?.length) delete currentTurn.actions;
                        messages.push(currentTurn);
                    }
                    currentTurn = null;
                    break;
                }
            }
        } catch {
            // skip malformed lines silently
        }
    }

    // Flush any incomplete turn at EOF
    if (currentTurn?.content) {
        if (!currentTurn.actions?.length) delete currentTurn.actions;
        messages.push(currentTurn);
    }

    // ✅ Post-process: sanitize null bytes + ensure every action has a displayLabel
    return messages.map(msg => {
        const sanitized = sanitizeMessage(msg);
        return {
            ...sanitized,
            ...(sanitized.actions && {
                actions: sanitized.actions.map(action => ({
                    ...action,
                    displayLabel: action.displayLabel || formatToolLabel(action.toolName, action.arguments ?? {}),
                })),
            }),
        };
    });
}

// ─── Sync events.jsonl → DB, return messages ─────────────────────────────────

export async function syncSessionMessagesToDb(sessionId: string): Promise<StoredMessage[]> {
    const [stored] = await db.select().from(userSessionTable).where(eq(userSessionTable.sessionId, sessionId));

    const existingMessages = (stored?.messages as StoredMessage[] | null) ?? [];

if (existingMessages.length > 0) {
    const hasAssistantMessages = existingMessages.some(m => m.role === 'assistant');
    const hasActions = existingMessages.some(m => m.role === 'assistant' && m.actions?.length);

    if (hasAssistantMessages && !hasActions) {
        console.log(`🔄 Re-syncing ${sessionId} — actions missing`);
        // fall through to disk sync
    } else {
        console.log(`📦 DB has ${existingMessages.length} messages for ${sessionId}`);
        // ✅ Always re-format displayLabel — fixes stale labels from before formatToolLabel was complete
        return existingMessages.map(msg => ({
            ...msg,
            ...(msg.actions && {
                actions: msg.actions.map(action => ({
                    ...action,
                    // Always recompute — never trust stored displayLabel
                    displayLabel: formatToolLabel(action.toolName, action.arguments ?? {}),
                })),
            }),
        }));
    }
}

    // DB empty or stale — parse full history from events.jsonl on disk
    console.log(`📂 Syncing events.jsonl → DB for ${sessionId}...`);
    const messages = parseSessionEvents(sessionId);

    if (messages.length === 0) {
        console.warn(`⚠️  No messages found on disk for ${sessionId}`);
        // Fallback: return whatever was in DB rather than empty
        return existingMessages;
    }

    await db.update(userSessionTable)
        .set({ messages, messageCount: messages.length, lastUsedAt: new Date().toISOString() })
        .where(eq(userSessionTable.sessionId, sessionId));

    console.log(`✅ Synced ${messages.length} messages to DB for ${sessionId}`);
    return messages;
}

// ─── Append new exchange to DB after each message ─────────────────────────────

export async function appendMessagesToDb(sessionId: string, newMessages: StoredMessage[]): Promise<void> {
    const [stored] = await db.select().from(userSessionTable).where(eq(userSessionTable.sessionId, sessionId));

    const existing: StoredMessage[] = (stored?.messages as StoredMessage[] | null) ?? [];

    // ✅ Sanitize before writing — strips null bytes (\u0000) and control chars
    // that appear in binary PDF/file tool results and crash Postgres JSON storage
    const sanitized = newMessages.map(sanitizeMessage);
    const updated = [...existing, ...sanitized];

    await db.update(userSessionTable)
        .set({ messages: updated, messageCount: updated.length, lastUsedAt: new Date().toISOString() })
        .where(eq(userSessionTable.sessionId, sessionId));
}