# Writarc frontend

The Next.js App Router separates the public landing page, wallet sign-in, and authenticated workspace. Existing resource and detail URLs remain available.

| Route | Purpose |
| --- | --- |
| `/` | Product, workflow example, integration command, and project links |
| `/login` | RainbowKit wallet connection and Sign-In with Ethereum on Base Sepolia |
| `/dashboard` | Workspace onboarding, resource activity, and recent executions |
| `/workflows` | Search, filter, sort, create, import, duplicate, and archive workflows |
| `/studio/:id` | React Flow authoring, compilation, publishing, activation, and execution |
| `/settings` | Workspace and approver management, sign-in address, theme, and email settings |

## Design system

`apps/web/src/app/globals.css` defines the light and dark semantic Tailwind tokens. Use the surface, foreground, border, and status roles when styling a feature. Geist is used for UI text and Geist Mono for addresses, hashes, and code. RainbowKit shares the primary accent and React Flow uses scoped canvas and control tokens.

The workspace shell uses shadcn Sidebar with a compact desktop mode and a mobile Sheet. Table containers scroll independently when their content exceeds the viewport. Use `PageHeader`, `EmptyState`, `PageSkeleton`, `StatusBadge`, `CopyButton`, and `ExplorerLink` from `components/shared.tsx`. Use an inline alert for recoverable errors that need attention and Sonner for transient feedback.

Studio keeps execution and persistence in `v3-studio.tsx`, toolbar actions in `studio-toolbar.tsx`, and node parameter forms in `node-config-forms.tsx`. Desktop users can toggle the docked library and inspector. Narrow layouts use sheets. Keyboard shortcuts include Ctrl/Cmd+S to save, Ctrl/Cmd+Z to undo, and Ctrl/Cmd+Shift+Z to redo. Protected steps follow the compiler and runtime configuration.

## Local verification

Run the API and web services using the [local setup guide](local-setup.md). Type-check the workspace with `pnpm typecheck` and build the frontend with `pnpm --filter @writarc/web build`.

The compiler, runtime, MPC, Solidity, API security, V3 integration, and protected bridge regression suites passed during the redesign. The browser checks used the real local API and an ephemeral wallet for SIWE.

Browser coverage included public navigation, signed-out redirects, the RainbowKit chooser, workspace creation, mobile sidebar navigation, theme switching, draft creation, Studio node creation and inspector behavior, connection dragging, undo and redo, compiler details, publishing, simulated execution, and execution detail and graph inspection. Browser checks also covered agent registration, pairing instructions, MPC ceremony creation, a wallet ownership challenge, and importing and reading a deployed contract before adding it to a workflow. Landing, overview, and Studio were captured at 360, 390, 768, 1024, 1440, and 1920 pixels in both themes. Resource routes were captured at 390, 768, and 1440 pixels in both themes.

External wallet extensions, external agent pairing, Gmail delivery, and live on-chain settlement need their own configured environments. The checked-in governed contract call registry entry remains unavailable in Studio while its existing runtime gate is in effect.
