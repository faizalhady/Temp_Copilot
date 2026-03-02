import { host } from "../config/db.js";
import type { McpServerConfig } from "../interface/sdkType.ts";

export const DEFAULT_MCP_SERVERS: Record<string, McpServerConfig> = {
  "pdf-reader": {
    type: "local",
    command: "npx",
    args: ["-y", "@sylphx/pdf-reader-mcp"],
    tools: ["*"],
  },
  "filesystem": {
    type: "local",
    command: "npx",
    args: [
      "-y",
      "@modelcontextprotocol/server-filesystem",
      "\\\\penfilev10",
      "\\\\penfilev10\\online va$\\General WI",
    ],
    tools: [
      "list_allowed_directories",
      "list_directory",
      "read_file",
      "search_files",
      "get_file_info"
    ],
  },
  "postgres": {
    type: "local",
    command: "uvx",
    args: [
      "postgres-mcp",
      "--access-mode=unrestricted",
    ],
    env: {
      "DATABASE_URI": 'postgresql://joe_pg:joe123@MYPENM0IESVR02:5432/joe'
    },
    tools: ["*"],
  }
};