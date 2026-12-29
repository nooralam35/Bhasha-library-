# Multi-Platform Deployment & GitHub Sync Guide

This repository is pre-configured so pushing updates from AI Studio to GitHub keeps **Cloudflare Workers** (`https://bhasha-library.bhashalibrary.workers.dev/`), **GitHub Pages**, **Vercel**, and **Netlify** automatically synchronized and running the exact same live backend + frontend.

## 1. Cloudflare Workers (`bhasha-library.bhashalibrary.workers.dev`)

- `wrangler.jsonc` configures:
  - Worker Name: `bhasha-library`
  - Edge API Runtime: `cloudflare/worker.ts` (handles `/api/*`, streaming PDF proxy, Archive/OpenLibrary/Gutendex/arXiv search, format resolution, quick previews, book covers, font TTF proxy, translation, TTS)
  - Static Assets: `./dist` with `run_worker_first: ["/api/*", "/ads.txt", "/robots.txt"]`
  - Build Command: `npm run build`
- **Cloudflare Workers GitHub Integration Settings** (if prompted in Cloudflare Dashboard -> Workers & Pages -> `bhasha-library` -> Settings -> Builds & Deployments):
  - Build command: `npm run build`
  - Deploy command: `npx wrangler deploy`
  - Production branch: `main`
- **Optional Gemini AI Features on Cloudflare**:
  - Add `GEMINI_API_KEY` as a Worker Secret in Cloudflare Dashboard (`Settings -> Variables and Secrets`) or run `npx wrangler secret put GEMINI_API_KEY` to enable Gemini OCR layout, cover image search, and literary translation on the Workers edge. Translation and neural TTS also work automatically via edge fallbacks when no key is set.
- **Firebase Sign-In Domain**:
  - Ensure `bhasha-library.bhashalibrary.workers.dev` is listed in **Firebase Console -> Authentication -> Settings -> Authorized domains** so Google Sign-In works directly on the Workers URL.

## 2. GitHub Pages / Vercel / Netlify

- `vercel.json`, `netlify.toml`, `public/404.html`, and `deploy/github-workflows/deploy-pages.yml` automatically proxy or route `/api/*` requests to `https://bhasha-library.bhashalibrary.workers.dev/api/*` (and Cloudflare Workers Static Assets handle `/api/*` + SPA fallback natively via `wrangler.jsonc`).
- Keeping optional Actions templates in `deploy/github-workflows/` ensures AI Studio **Sync to GitHub** succeeds without requiring extra GitHub App `workflows` permissions, while Cloudflare Workers GitHub Integration (`wrangler.jsonc`), Vercel, and Netlify still auto-deploy on every push.
- Setting `VITE_API_BASE_URL` at build time overrides the remote API origin if you host a custom backend domain.
