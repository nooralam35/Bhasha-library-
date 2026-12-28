# Cross-Platform Deployment Guide — BhashaLibrary AI

BhashaLibrary AI runs cleanly both as a **full-stack Node/Express + Vite server** (AI Studio, Cloud Run, Render, Fly.io, Railway, VPS/Docker) and as a **standalone offline-capable PWA** on static CDNs (Vercel, Netlify, GitHub Pages, Cloudflare Pages).

## 1. Full-Stack Node / Docker / Cloud Run / Render
- **Docker**:
  ```bash
  docker build -t bhashalibrary-ai .
  docker run -p 8080:8080 -e GEMINI_API_KEY=your_key bhashalibrary-ai
  ```
- **Render**: Import `render.yaml`, add `GEMINI_API_KEY` (and optional Razorpay / Cloudflare secrets), and deploy. `/api/health` verifies readiness.
- **CORS**: Set `CORS_ORIGIN` (comma-separated origins, supports wildcards such as `https://*.pages.dev,https://*.vercel.app` or `*`) whenever connecting external static frontends.

## 2. Static CDN Hosts (Vercel, Netlify, Cloudflare Pages, GitHub Pages)
- **Vercel**: Uses `vercel.json` automatically (`npm run build` -> `dist`).
- **Netlify**: Uses `netlify.toml` (`npm run build` -> `dist`).
- **GitHub Pages (Subpath Ready)**: Copy `deploy/github-workflows/deploy-pages.yml` into `.github/workflows/` directly inside GitHub (or with the `workflows` scope enabled); it automatically sets `VITE_BASE_PATH="/<repo>/"` so PDF.js workers, PWA icons, and `/404.html` work on project subpaths. Note: Workflow YAML files are stored in `deploy/github-workflows/` so AI Studio GitHub pushes succeed without requiring GitHub `workflows` App permission.
- **Cloudflare Workers + Static Assets (Full-Stack Edge — Recommended for Cloudflare)**:
  Includes `wrangler.jsonc` and `cloudflare/worker.ts` serving `dist/` (SPA + `pdfjs` + `ads.txt`), `Permissions-Policy`, edge `/api/translate`, `/api/tts`, `/api/font-ttf`, SSRF-safe `/api/proxy-book`, subscription verification, and optional `BACKEND_ORIGIN` upstream Node relay:
  ```bash
  npx wrangler login
  npm run cf:deploy
  ```
  Optional secrets on Cloudflare (`npx wrangler secret put <NAME>`):
  `GEMINI_API_KEY`, `BACKEND_ORIGIN`, `WORKFLOW_WEBHOOK_SECRET`, `SUBSCRIPTION_SIGNING_SECRET`, `ACCOUNT_ID`, `API_TOKEN`.
- **Cloudflare Pages + Terraform (`cloudflare/cloudflare ~> 5.0`)**:
  Includes `public/_headers`, `public/_redirects`, and the workflow template `deploy/github-workflows/deploy-cloudflare.yml` (copy into `.github/workflows/` in GitHub if automated CI deploys are desired):
  ```bash
  cd infra/terraform
  terraform init
  terraform apply -var="cloudflare_account_id=..." -var="cloudflare_api_token=..."
  ```

## 3. Connecting Any Static Frontend to a Full-Stack Backend
1. **Build-time**: Set `VITE_API_BASE_URL=https://your-backend.example.com` (in Vercel/Netlify/Cloudflare env vars or GitHub Actions repository variables).
2. **Runtime (No Rebuild Needed)**: Open **Account & Sync -> Platform & Backend Connection** inside the app and save your remote backend URL, or inspect live server connectivity (`Full-Stack Server Connected` vs `Standalone Static / Client Mode`). Even without a backend server, client-side translation fallbacks, browser TTS/audio, PDF/EPUB reading, IndexedDB offline storage, and Firebase Cloud Sync keep working.
3. **Firebase Auth Domains**: Add every deployed custom domain (e.g., `your-app.vercel.app`, `username.github.io`, `your-app.pages.dev`) to **Firebase Console -> Authentication -> Settings -> Authorized domains**.
