export function formatToolLabel(toolName: string, args: Record<string, any> = {}): string {
    switch (toolName) {
        case 'view':
        case 'fetch_copilot_cli_documentation':
        case 'read_file': {
            const p = args.path as string ?? '';
            const short = p.split(/[\\/]/).pop() ?? p;
            return `Reading: ${short}`;
        }

        case 'list_directory':
        case 'readdir':
            return `Listing: ${args.path ?? args.directory ?? ''}`;

        case 'sql':
            return `Query: ${args.description ?? ''}`;

        case 'glob':
            return `Searching: ${args.pattern ?? ''}`;

        case 'read_agent':
            return `Agent: ${args.agent_id ?? ''}`;

        case 'list_agents':
            return `System: Listing all available agents`;

        case 'task':
            return `Agent (${args.agent_type ?? 'unknown'}): ${args.description ?? ''}`;

        case 'report_intent':
            return `Intent: ${args.intent ?? ''}`;

        case 'search':
        case 'grep':
            return `Searching: ${args.query ?? args.pattern ?? ''}`;

        case 'edit':
        case 'str_replace':
            return `Editing: ${(args.path as string ?? '').split(/[\\/]/).pop()}`;

        case 'create':
            return `Creating: ${(args.file_text as string ?? '').split(/[\\/]/).pop()}`;

        case 'run':
        case 'bash':
        case 'powershell':
            return `Running: ${(args.description as string ?? '').substring(0, 60)}`;

        case 'write_powershell':
        case 'read_powershell':
        case 'stop_powershell':
            return `Reading PowerShell: ${(args.shellId as string ?? '').split(/[\\/]/).pop()}`;

        case 'list_powershell':
            return `Reading PowerShell: ${(args.view.path as string ?? '').split(/[\\/]/).pop()}`;

        case 'web_fetch':
        case 'fetch': {
            const host = (args.url as string ?? '')
                .replace(/^https?:\/\//, '')
                .split('/')[0] ?? '';
            return `Fetching: ${host}`;
        }

        case 'web_search':
            return `Web search: ${args.query ?? ''}`;

        case 'read_pdf':
        case 'extract_text': {
            const p = args.path as string ?? '';
            return `Reading PDF: ${p.split(/[\\/]/).pop() ?? p}`;
        }

        case 'list_schemas':
            return 'Listing database schemas';

        case 'list_objects':
            return `Listing objects in schema: ${args.schema_name ?? ''}`;

        case 'get_object_details':
            return `Inspecting: ${args.object_name ?? ''}`;

        case 'execute_sql':
            return `Query: ${(args.sql as string ?? '').substring(0, 60)}`;

        case 'explain_query':
            return `Explaining query`;

        case 'analyze_db_health':
            return `Checking DB health: ${args.health_type ?? 'all'}`;

        case 'get_top_queries':
            return `Getting top queries`;

        default:
            console.warn(`⚠️ Unmapped tool: "${toolName}"`, args);
            return toolName;
    }
}