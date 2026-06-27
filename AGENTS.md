# Repository Guidelines

## Project Structure & Module Organization

This repository is a small browser game built with Vite, TypeScript, and Three.js. The application entry point is `src/main.ts`, which contains the game loop, scene setup, entities, input handling, audio, and HUD behavior. Global styles live in `src/style.css`. `index.html` provides the root `#app` container used by the TypeScript app. Build output is written to `dist/` and should be treated as generated artifacts.

## Build, Test, and Development Commands

- `npm install`: install project dependencies from `package-lock.json`.
- `npm run dev`: start the Vite development server on port `5173`, listening on all interfaces.
- `npm run build`: run TypeScript type checking with `tsc`, then generate the production build with Vite.
- `npm run preview`: serve the production build locally for verification.

There is currently no dedicated test script in `package.json`; use `npm run build` as the baseline validation command before submitting changes.

## Coding Style & Naming Conventions

Use TypeScript with `strict` compiler settings. Prefer explicit interfaces and union types for gameplay data, matching existing patterns such as `Enemy`, `Pickup`, and `GamePhase`. Use two-space indentation in JSON and CSS, and keep TypeScript formatting consistent with the existing file. Class names use `PascalCase`, variables and methods use `camelCase`, and CSS classes use kebab-case such as `.game-shell` and `.primary-button`.

Keep rendering, gameplay, and UI changes scoped and readable. Add comments only where they clarify non-obvious game logic or Three.js behavior.

## Testing Guidelines

No automated test framework is configured yet. For now, verify changes by running `npm run build` and manually exercising the game through `npm run dev`. Check startup, pointer-lock controls, weapon behavior, pickups, enemy waves, HUD updates, pause/death states, and browser console errors. If tests are added later, place them near the related source or under a clearly named `tests/` directory.

## Commit & Pull Request Guidelines

Git history is not available from this working directory, so no repository-specific commit convention can be inferred. Use concise, imperative commit messages, for example `Add enemy spawn balancing` or `Fix HUD ammo display`. Pull requests should describe the gameplay or UI impact, list validation performed, and include screenshots or short recordings for visible changes.

## Security & Configuration Tips

Do not commit local secrets, machine-specific configuration, or generated dependency folders. Keep runtime configuration in tracked project files such as `vite.config.ts`, and document any new required environment variables in the pull request.
