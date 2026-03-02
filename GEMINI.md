# Project Overview - Copilot Bridge

This project is an Express.js server designed to act as a backend bridge for the GitHub Copilot SDK. Its primary function is to manage and facilitate interactions with the Copilot service, providing a structured API for client applications.

## Key Functionalities:

The server exposes the following REST API endpoints:

*   **Session Management:**
    *   `POST /session/create`: Initiates a new Copilot session for a given user, handling session capacity and user limits.
    *   `DELETE /session/:sessionId`: Terminates and cleans up a specific user session.
    *   `POST /session/:sessionId/cancel`: Aborts any ongoing Copilot interaction within a session.
    *   `GET /session/user/:userId`: Retrieves active sessions associated with a specific user.
    *   `GET /sessions/list/:userId`: Lists all historical Copilot sessions for a user, as recorded by the Copilot service.
    *   `GET /sessions/status`: Provides server-side metrics on active sessions and utilization.

*   **Interaction with Copilot:**
    *   `POST /session/:sessionId/message`: Sends a user prompt to an active Copilot session. It uses Server-Sent Events (SSE) to stream back responses, including assistant messages, tool execution progress, and status updates.
    *   `POST /ask`: Offers a one-off interaction with the Copilot service for a prompt, without requiring a persistent session.

*   **Health Check:**
    *   `GET /health`: Returns the server's status and uptime.

## Technical Details:

*   **Framework:** Express.js
*   **Database:** PostgreSQL, using Drizzle ORM for schema definition and interaction. The primary table is `userSession`, which stores user information and session metadata. Connection pooling is configured for efficient database resource management.
*   **Copilot Integration:** Utilizes `@github/copilot-sdk` to interface with the Copilot service.
*   **Session State:** Active user sessions are primarily managed in-memory, with mechanisms for timeout, resume, and graceful shutdown.
*   **Communication:** Employs Server-Sent Events (SSE) for real-time, streaming responses from the Copilot service to clients.

## Important Note for Gemini CLI:

**Schema Documentation Update Instruction:**
Whenever the database schema in `src/db/schema.ts` is updated, ensure that the corresponding individual Markdown files in `src/db/` (e.g., `src/db/userSession.md`) are also updated to reflect these changes accurately. This includes any modifications to table names, column names, types, constraints, or descriptions.
