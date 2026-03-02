import type { CopilotSession } from "@github/copilot-sdk";

export type User = {
    name?: string;
    email?: string;
    ntid?: string;
};

export interface ToolAction {
    toolCallId: string;
    toolName: string;
    displayLabel: string;
    arguments?: Record<string, any>;
    status: 'started' | 'progress' | 'completed' | 'failed';
    success?: boolean;
    result?: string;
    timestamp: string;
    parentToolCallId?: string;
};

export type CustomAgent = {
    name: string;
    displayName: string;
    description: string;
    prompt: string;
};

export type McpServerConfig = {
    type?: "local" | "http";
    command?: string;
    args?: string[];
    url?: string;
    headers?: Record<string, string>;
    cwd?: string;
    env?: Record<string, string>;
    tools?: string[];
};

export type SessionOverrides = {
    model?: string;
    streaming?: boolean;
    systemMessageContent?: string;
    customAgents?: CustomAgent[];
    mcpServers?: Record<string, McpServerConfig>;
};

export interface SessionMessage {
    role: 'user' | 'assistant';
    content: string;
    timestamp: string;
    actions?: ToolAction[];   // ✅ only on assistant messages that used tools
}

export interface UserSession {
    session: CopilotSession;
    userId: string;
    createdAt: Date;
    messageCount: number;
    greeting: string;
    messages: SessionMessage[];   // ✅ was Array<{role,content,timestamp}> — now includes actions
}