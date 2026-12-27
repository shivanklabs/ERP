# tools

Developer orchestration utilities for the integrated College ERP modular monolith.

- `tools/dev-all.mjs` (`npm run dev` at repository root): Single-terminal stack runner that auto-creates local `.env` (with a random `SESSION_SECRET`) and installs missing dependencies on first run, verifies/starts MongoDB, boots the Express API (`apps/api`) and waits for `/api/health`, then launches the Vite frontend (`apps/web`) with unified `[DB]`, `[API]`, and `[WEB]` logs and clean `Ctrl+C` teardown.
