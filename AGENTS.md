# Repository Guidelines

## Project Structure & Module Organization
`src/` contains the application code. Use `src/components/` for UI panels and shared React pieces, `src/hooks/` for workflow and interaction hooks, and `src/lib/` for FFmpeg integration, validation, formatting, and other pure utilities. The entry points are `src/main.tsx` and `src/App.tsx`. Static assets belong in `public/`. `dist/` is the generated production output and should not be edited by hand.

This application is a **PWA with a mobile-first UX target**.

## Build, Test, and Development Commands
- `npm install` installs dependencies. Use Node `24.14.0` from `.nvmrc` or any `>=24` runtime allowed by `package.json`.
- `npm run dev` starts the Vite dev server at `http://localhost:5173`.
- `npm run build` runs `tsc -b` and creates the production bundle in `dist/`.
- `npm run lint` runs the TypeScript project checks.
- `npm run preview` serves the built app locally for final verification.

## Coding Style & Naming Conventions
This repo uses TypeScript, React 19, and Tailwind CSS v4. Follow the existing style: 2-space indentation, semicolon-free statements, and ES module imports. Name React components in `PascalCase` (`PreviewPanel.tsx`), hooks with `use` + `PascalCase` (`useAudioLiftWorkflow.ts`), and utility modules in `src/lib/` with `kebab-case` (`ffmpeg-parser.ts`, `export-delivery.ts`, `device-profile.ts`).
Do not mix `camelCase` and `kebab-case` inside the same directory for new files. When touching legacy `camelCase` utility modules, prefer renaming them to `kebab-case` in the same change and update all related imports.
Keep UI logic in components/hooks and move reusable calculations into `src/lib/`.

## Testing Guidelines
There is no dedicated automated test runner configured yet. Treat `npm run lint` and `npm run build` as the minimum pre-PR checks. For functional changes, manually verify the full browser workflow: import media, analyze audio, adjust gain/bass controls, preview playback, and export. If you add tests later, place them next to the feature or in a small `src/__tests__/` tree and use `*.test.ts` or `*.test.tsx`.

### Sample Videos
`sample_videos/` contains real videos for manual and automated testing, including iPhone recordings in SDR and Dolby Vision HDR. Treat these files as **read-only**: never modify, re-encode, rename, move, or delete them. Write exports, trimmed clips, and any other test output outside this folder. The folder is ignored by Git and must not be committed.
