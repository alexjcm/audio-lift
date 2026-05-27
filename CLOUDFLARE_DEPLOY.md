# Cloudflare Pages Deployment

This project is ready to deploy to **Cloudflare Pages** as a static Vite application.

## Recommended project settings

- **Framework preset:** `Vite`
- **Build command:** `npm run build`
- **Build output directory:** `dist`
- **Node.js version:** `24.14.0`

## Notes for this app

- The FFmpeg WASM engine is runtime-cached instead of being forced into the initial precache, which keeps first install lighter on mobile networks while still allowing the engine to stay cached after first use.
- Cloudflare Pages has a hard single-file asset limit of `25 MiB`. Because `@ffmpeg/core` exceeds that limit, this app loads the FFmpeg core from a remote base URL at runtime instead of bundling the `.wasm` file into `dist/`.
- You can override the remote FFmpeg origin with `VITE_FFMPEG_CORE_BASE_URL` if you want to serve the core from your own CDN or R2 bucket.
