import type { Request, Response } from 'express';
import type { UserSession, SessionMessage } from '../interface/sdkType.js';
import { deleteSession, getListUserSessions, postNewSession, getUserSessionMeta } from '../sdk/sessionHandler.js';
import type { CopilotSession } from '@github/copilot-sdk';
import {
    createCopilotSession,
    activeSessions,
    userToSessions,
    MAX_SESSIONS,
    MAX_SESSIONS_PER_USER,
    resetSessionTimeout,
    client,
    cleanupSession,
    getUserSessionCount,
} from '../services/copilotService.js';
import { formatToolLabel } from '../utils/formatToolLabel.js';
import { syncSessionMessagesToDb, appendMessagesToDb } from '../utils/syncSessionMessages.js';
import type { ToolAction } from '../utils/syncSessionMessages.js';

// Alias for clarity
type StoredMessage = SessionMessage;

// ─── Helper ───────────────────────────────────────────────────────────────────

function createNewUserSession(userId: string, session: CopilotSession): UserSession {
    return { session, userId, createdAt: new Date(), messageCount: 0, greeting: '', messages: [] };
}

// ─── POST /session/message?sessionId=xxx ──────────────────────────────────────
// sessionId is OPTIONAL — omit it to create a new session on the fly

export async function sendMessageController(req: Request, res: Response): Promise<void> {
    const sessionIdParam = req.query.sessionId as string | undefined;
    const { prompt } = req.body;
    const user = req.user;

    console.log(`\n📨 Message from ${user?.name}: "${prompt?.substring(0, 50)}..."`);

    if (!prompt) { res.status(400).json({ error: 'prompt required' }); return; }
    if (prompt.length > 4000) { res.status(400).json({ error: 'Prompt too long. Maximum 4000 characters.' }); return; }

    // Set SSE headers up front
    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache');
    res.setHeader('Connection', 'keep-alive');
    res.setHeader('X-Accel-Buffering', 'no');
    try { res.flushHeaders(); } catch (err) { console.error('Failed to flush headers:', err); return; }
    res.write(': open\n\n');

    let sessionId = sessionIdParam;
    let userSession = sessionId ? activeSessions.get(sessionId) : undefined;

    // No sessionId → create brand new session
    if (!sessionId) {
        const userId = user?.ntid!;
        if (activeSessions.size >= MAX_SESSIONS) {
            res.write(`data: ${JSON.stringify({ type: 'error', error: 'Server at capacity' })}\n\n`);
            res.end(); return;
        }
        const currentUserSessions = getUserSessionCount(userId);
        if (currentUserSessions >= MAX_SESSIONS_PER_USER) {
            const limitMessage = `You have reached the limit of active sessions, please wait for a while.`;
            res.write(`data: ${JSON.stringify({ type: 'error', error: limitMessage })}\n\n`);
            res.end(); return;
        }
        try {
            console.log(`🆕 Creating new session for ${userId}`);
            const session = await createCopilotSession();
            const newUserSession = createNewUserSession(userId, session);
            sessionId = session.sessionId;
            activeSessions.set(sessionId, newUserSession);
            if (!userToSessions.has(userId)) userToSessions.set(userId, new Set());
            userToSessions.get(userId)!.add(sessionId);
            resetSessionTimeout(sessionId);
            userSession = newUserSession;
            await postNewSession({ name: userId, ntid: userId }, sessionId);
            // ✅ Tell frontend the new sessionId so it can update the URL
            res.write(`data: ${JSON.stringify({ type: 'session_created', sessionId })}\n\n`);
            console.log(`✅ Session created: ${sessionId}`);
        } catch (error) {
            console.error('❌ Failed to create session:', error);
            res.write(`data: ${JSON.stringify({ type: 'error', error: 'Failed to create session' })}\n\n`);
            res.end(); return;
        }
    }

    // sessionId provided but not in memory → resume from SDK disk state
    if (!userSession) {
        console.log(`⚠️  Resuming session ${sessionId}...`);
        try {
            const resumed = await client.resumeSession(sessionId!);
            userSession = createNewUserSession(user?.ntid!, resumed);
            activeSessions.set(sessionId!, userSession);
            if (!userToSessions.has(user?.ntid!)) userToSessions.set(user?.ntid!, new Set());
            userToSessions.get(user?.ntid!)!.add(sessionId!);
            resetSessionTimeout(sessionId!);
            console.log(`✅ Session resumed`);
        } catch (error) {
            console.error('❌ Failed to resume session:', error);
            res.write(`data: ${JSON.stringify({ type: 'error', error: 'Session not found or expired' })}\n\n`);
            res.end(); return;
        }
    }

    if (userSession.userId !== user?.ntid!) {
        res.write(`data: ${JSON.stringify({ type: 'error', error: 'Access denied' })}\n\n`);
        res.end(); return;
    }

    res.write(`data: ${JSON.stringify({ type: 'message_ack', sessionId })}\n\n`);
    console.log(`ACK sent`);

    resetSessionTimeout(sessionId!);
    userSession.messageCount++;

    const userMsg: StoredMessage = { role: 'user', content: prompt, timestamp: new Date().toISOString() };
    userSession.messages.push(userMsg);

    let ended = false;
    let assistantResponse = '';
    let clientDisconnected = false;

    // ✅ Accumulate ALL tool actions across the entire session.send() call
    // (replaces per-turn currentTurnActions = [] reset which lost actions from multi-turn thinking)
    let allTurnActions: ToolAction[] = [];

    const session = userSession.session;
    let unsubscribers: (() => void)[] = [];

    if (res.socket && !res.socket.destroyed) {
        res.socket.on('close', () => {
            if (!ended) {
                clientDisconnected = true;
                unsubscribers.forEach(u => u());
                session.abort().catch(() => { });
                clearInterval(keepAlive);
                ended = true;
            }
        });
    }

    const keepAlive = setInterval(() => {
        if (ended || clientDisconnected) { clearInterval(keepAlive); return; }
        try { res.write(': ping\n\n'); } catch {
            clientDisconnected = true; clearInterval(keepAlive);
            if (!ended) { unsubscribers.forEach(u => u()); session.abort().catch(() => { }); ended = true; }
        }
    }, 15000);

    const done = new Promise<void>((resolve, reject) => {
        const unsubscribeAll = session.on((event) => {
            if (ended) return;

            const d = event.data as any;

            if (event.type === 'assistant.turn_start') {
                // ✅ Do NOT reset allTurnActions here — accumulate across multiple thinking turns
                console.log(`Thinking...`);
                try { res.write(`data: ${JSON.stringify({ type: 'thinking_start' })}\n\n`); } catch { }
            }

            else if (event.type === 'tool.execution_start') {
                const toolCallId: string = d.toolCallId;
                const toolName: string = d.toolName ?? toolCallId;
                const args: Record<string, any> = d.arguments ?? {};
                const parentToolCallId: string | undefined = d.parentToolCallId;
                const displayLabel = formatToolLabel(toolName, args);

                console.log(`🔧 ${displayLabel}`);

                // ✅ Push to allTurnActions (persisted to DB) — not a per-turn array
                allTurnActions.push({
                    toolCallId,
                    toolName,
                    displayLabel,
                    arguments: args,
                    status: 'started',
                    timestamp: new Date().toISOString(),
                    ...(parentToolCallId && { parentToolCallId }),
                });

                try {
                    res.write(`data: ${JSON.stringify({ type: 'action', action: 'tool_start', toolCallId, toolName, displayLabel, parentToolCallId, status: 'started' })}\n\n`);
                } catch { }
            }

            else if (event.type === 'tool.execution_progress') {
                const toolCallId: string = d.toolCallId;
                const parentToolCallId: string | undefined = d.parentToolCallId;
                const idx = allTurnActions.findIndex(a => a.toolCallId === toolCallId);
                if (idx !== -1) allTurnActions[idx]!.status = 'progress';
                const progressAction = idx !== -1 ? allTurnActions[idx] : undefined;
                try {
                    res.write(`data: ${JSON.stringify({ type: 'action', action: 'tool_progress', toolCallId, toolName: progressAction?.toolName, displayLabel: progressAction?.displayLabel, parentToolCallId, status: 'progress' })}\n\n`);
                } catch { }
            }

            else if (event.type === 'tool.execution_complete') {
                const toolCallId: string = d.toolCallId;
                const success: boolean = d.success;
                const result = d.result;
                const toolError = d.error;
                const parentToolCallId: string | undefined = d.parentToolCallId;
                const idx = allTurnActions.findIndex(a => a.toolCallId === toolCallId);

                const resultContent: string = success
                    ? (typeof result?.content === 'string' ? result.content : JSON.stringify(result))
                    : (toolError?.message ?? 'Failed');

                if (idx !== -1) {
                    allTurnActions[idx] = {
                        ...allTurnActions[idx]!,
                        status: success ? 'completed' : 'failed',
                        success,
                        result: resultContent,
                        timestamp: new Date().toISOString(),
                    };
                } else {
                    const toolName: string = d.toolName ?? toolCallId;
                    allTurnActions.push({
                        toolCallId,
                        toolName,
                        displayLabel: formatToolLabel(toolName, {}),
                        status: success ? 'completed' : 'failed',
                        success,
                        result: resultContent,
                        timestamp: new Date().toISOString(),
                        ...(parentToolCallId && { parentToolCallId }),
                    });
                }

                const completedAction = allTurnActions.find(a => a.toolCallId === toolCallId);
                console.log(`✅ ${completedAction?.displayLabel}`);
                try {
                    res.write(`data: ${JSON.stringify({ type: 'action', action: 'tool_complete', toolCallId, toolName: completedAction?.toolName, displayLabel: completedAction?.displayLabel, parentToolCallId, status: success ? 'completed' : 'failed', success, result: resultContent })}\n\n`);
                } catch { }
            }

            else if (event.type === 'tool.execution_partial_result') {
                const toolCallId: string = d.toolCallId;
                const parentToolCallId: string | undefined = d.parentToolCallId;
                const action = allTurnActions.find(a => a.toolCallId === toolCallId);
                try {
                    res.write(`data: ${JSON.stringify({ type: 'action', action: 'tool_partial', toolCallId, toolName: action?.toolName, displayLabel: action?.displayLabel, parentToolCallId, status: 'partial' })}\n\n`);
                } catch { }
            }

            else if (event.type === 'assistant.message_delta') {
                const delta: string | undefined = d.deltaContent;
                if (delta) {
                    assistantResponse += delta;
                    try { res.write(`data: ${JSON.stringify({ type: 'content', content: delta })}\n\n`); } catch { }
                }
            }

            // ✅ Fallback for resumed sessions that emit full message instead of deltas
            else if (event.type === 'assistant.message') {
                if (!d.parentToolCallId && assistantResponse === '') {
                    const fullContent: string = d.content ?? '';
                    if (fullContent) {
                        assistantResponse = fullContent;
                        try { res.write(`data: ${JSON.stringify({ type: 'content', content: fullContent })}\n\n`); } catch { }
                    }
                }
            }

            else if (event.type === 'assistant.turn_end') {
                console.log(`Turn ended`);
                try { res.write(`data: ${JSON.stringify({ type: 'thinking_end' })}\n\n`); } catch { }
            }

            else if (event.type === 'session.idle') {
                console.log(`Response complete`);
                resolve();
            }

            else if (event.type === 'session.error') {
                console.error(`Session error:`, d);
                reject(new Error(d?.message || 'Unknown error'));
            }
        });

        unsubscribers.push(unsubscribeAll);
    });

    try {
        console.log(`Sending to AI...`);
        await session.send({ prompt });
        console.log(`Sent, waiting for response...`);
        await done;

        clearInterval(keepAlive);
        unsubscribers.forEach(u => u());

        if (assistantResponse) {
            const assistantMsg: StoredMessage = {
                role: 'assistant',
                content: assistantResponse,
                timestamp: new Date().toISOString(),
                // ✅ Use allTurnActions — includes tools from ALL thinking turns
                ...(allTurnActions.length > 0 && { actions: allTurnActions }),
            };
            userSession.messages.push(assistantMsg);
            await appendMessagesToDb(sessionId!, [userMsg, assistantMsg]);
        }

        console.log(`Done (${assistantResponse.length} chars)`);

        if (!ended) {
            try { res.write(`data: ${JSON.stringify({ type: 'done', messageCount: userSession.messageCount })}\n\n`); res.end(); } catch { }
            ended = true;
        }

    } catch (error) {
        clearInterval(keepAlive);
        unsubscribers.forEach(u => u());
        console.error(`Error:`, error);

        if (assistantResponse) {
            const assistantMsg: StoredMessage = {
                role: 'assistant',
                content: assistantResponse,
                timestamp: new Date().toISOString(),
                ...(allTurnActions.length > 0 && { actions: allTurnActions }),
            };
            userSession.messages.push(assistantMsg);
            await appendMessagesToDb(sessionId!, [userMsg, assistantMsg]).catch(() => { });
        }

        if (!ended) {
            try {
                res.write(`data: ${JSON.stringify({ type: 'error', error: error instanceof Error ? error.message : 'Unknown error' })}\n\n`);
                res.write(`data: ${JSON.stringify({ type: 'done' })}\n\n`);
                res.end();
            } catch { }
            ended = true;
        }
    }
}

// ─── GET /session/:sessionId ──────────────────────────────────────────────────

export async function getSessionController(req: Request, res: Response): Promise<void> {
    const sessionId = req.params.sessionId as string;
    const userId = req.user?.ntid!;

    if (!sessionId) { res.status(400).json({ error: 'Session Id is required' }); return; }

    try {
        let userSession = activeSessions.get(sessionId);

        if (!userSession) {
            console.log(`🔄 Resuming session ${sessionId}...`);
            const resumedSession = await client.resumeSession(sessionId);
            userSession = createNewUserSession(userId, resumedSession);
            activeSessions.set(sessionId, userSession);
            if (!userToSessions.has(userId)) userToSessions.set(userId, new Set());
            userToSessions.get(userId)!.add(sessionId);
            resetSessionTimeout(sessionId);
            console.log(`✅ Session ${sessionId} resumed and cached`);
        }

        // Sync events.jsonl → DB on first cold load, then always read from DB
        const messages = await syncSessionMessagesToDb(sessionId);

        // Hydrate in-memory so next sendMessage skips DB read
        if (userSession.messages.length === 0 && messages.length > 0) {
            userSession.messages = messages;
            userSession.messageCount = messages.length;
        }

        res.json({ sessionId, createdAt: userSession.createdAt.toISOString(), messageCount: messages.length, messages, resumable: true });

    } catch (error) {
        console.error('❌ Error loading session:', error);
        res.status(404).json({ error: 'Session not found or expired' });
    }
}

// ─── GET /session/history ─────────────────────────────────────────────────────

export async function listAllSessionsController(req: Request, res: Response): Promise<void> {
    const userId = req.user?.ntid;
    if (!userId) {
        res.status(400).json({ error: 'User ID is required.' });
        return;
    }

    try {
        const lists = await getListUserSessions({ ntid: userId });
        const sdkSessions = await client.listSessions();

        const sdkMap = new Map(
            sdkSessions.map((s) => [s.sessionId, s])
        );

        const mergedSessions = lists.sessions.map((dbSession) => {
            const sdkSession = sdkMap.get(dbSession.sessionId);
            return {
                ...dbSession,
                summary: sdkSession?.summary ?? null,
            };
        });

        res.json({
            sessions: mergedSessions,
            totalSessions: mergedSessions.length,
        });
    } catch (error) {
        console.error('Error listing sessions:', error);
        res.status(500).json({
            error: error instanceof Error ? error.message : 'Unknown error',
        });
    }
}

// ─── POST /session/:sessionId/cancel ─────────────────────────────────────────

export async function cancelSessionController(req: Request, res: Response): Promise<void> {
    const sessionId = req.params.sessionId as string;
    const userId = req.user?.ntid!;

    const userSession = activeSessions.get(sessionId);
    if (!userSession) { res.status(404).json({ error: 'Session not found' }); return; }
    if (userSession.userId !== userId) { res.status(403).json({ error: 'Unauthorized' }); return; }

    try {
        console.log(`⏹️  Cancelling ${sessionId}`);
        await userSession.session.abort();
        await new Promise<void>((resolve) => {
            const unsub = userSession.session.on((event) => { if (event.type === 'session.idle') { unsub(); resolve(); } });
            setTimeout(resolve, 5000);
        });
        res.json({ status: 'aborted', sessionId });
    } catch (error) {
        console.error(`Error aborting:`, error);
        res.status(500).json({ error: error instanceof Error ? error.message : 'Unknown error' });
    }
}

// ─── DELETE /session/:sessionId ───────────────────────────────────────────────

export async function deleteSessionController(req: Request, res: Response): Promise<void> {
    const sessionId = req.params.sessionId as string;
    const userId = req.user?.ntid!;

    if (!sessionId) { res.status(400).json({ error: 'Session Id is required' }); return; }

    try {
        let userSession = activeSessions.get(sessionId);

        if (userSession && userSession.userId !== userId) {
            res.status(403).json({ error: 'Unauthorized' });
            return;
        }

        if (!userSession) {
            const meta = await getUserSessionMeta({ ntid: userId }, sessionId);
            if (!meta) {
                res.status(404).json({ error: 'Session not found' });
                return;
            }
        }

        try {
            await client.deleteSession(sessionId);
        } catch (sdkError: any) {
            const alreadyGone = sdkError?.statusCode === 404 || sdkError?.code === 'ENOENT';
            if (!alreadyGone) throw sdkError;
            console.warn(`SDK session ${sessionId} already deleted, skipping disk cleanup.`);
        }

        await deleteSession({ ntid: userId }, sessionId);
        cleanupSession(sessionId);

        res.json({
            message: `Session ${sessionId} deleted successfully`,
            sessionId
        });
    }
    catch (error) {
        console.error('Error deleting session:', error);
        res.status(500).json({ error: error instanceof Error ? error.message : 'Unknown error' });
    }
}

// ─── GET /session/status ──────────────────────────────────────────────────────

export function getSessionStatusController(req: Request, res: Response): void {
    res.json({ activeSessions: activeSessions.size, maxSessions: MAX_SESSIONS, utilization: `${((activeSessions.size / MAX_SESSIONS) * 100).toFixed(1)}%` });
}