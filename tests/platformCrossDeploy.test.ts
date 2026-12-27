import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  getConfiguredApiBaseUrl,
  isCorsOriginAllowed,
  isHtmlFallbackResponse,
  normalizeBasePath,
  resolveApiUrl,
  resolveAppAssetUrl,
  sanitizeHttpOriginBase,
  setCustomApiBaseUrl,
} from '../src/services/platformConfig.ts';

test('normalizeBasePath handles root, relative, and subpath bases consistently', () => {
  assert.equal(normalizeBasePath(undefined), '/');
  assert.equal(normalizeBasePath(''), '/');
  assert.equal(normalizeBasePath('/'), '/');
  assert.equal(normalizeBasePath('./'), '/');
  assert.equal(normalizeBasePath('bhasha'), '/bhasha/');
  assert.equal(normalizeBasePath('/bhasha'), '/bhasha/');
  assert.equal(normalizeBasePath('/bhasha/'), '/bhasha/');
});

test('resolveAppAssetUrl resolves static paths cleanly and preserves external/blob URLs', () => {
  assert.equal(resolveAppAssetUrl('https://cdn.example.com/a.pdf'), 'https://cdn.example.com/a.pdf');
  assert.equal(resolveAppAssetUrl('blob:https://example.com/123'), 'blob:https://example.com/123');
  assert.equal(resolveAppAssetUrl('data:text/plain;base64,QQ=='), 'data:text/plain;base64,QQ==');
  assert.equal(resolveAppAssetUrl('/pdfjs/pdf.worker.min.mjs'), '/pdfjs/pdf.worker.min.mjs');
});

test('sanitizeHttpOriginBase and runtime API base override resolve /api/* URLs accurately', () => {
  assert.equal(sanitizeHttpOriginBase(''), null);
  assert.equal(sanitizeHttpOriginBase('javascript:alert(1)'), null);
  assert.equal(sanitizeHttpOriginBase('https://api.bhasha.app///'), 'https://api.bhasha.app');
  assert.equal(
    sanitizeHttpOriginBase('https://api.bhasha.app/v1/'),
    'https://api.bhasha.app/v1'
  );

  try {
    setCustomApiBaseUrl('');
    assert.equal(getConfiguredApiBaseUrl(), '');
    assert.equal(resolveApiUrl('/api/health'), '/api/health');

    const stored = setCustomApiBaseUrl('https://backend.example.com/');
    assert.equal(stored, 'https://backend.example.com');
    assert.equal(resolveApiUrl('/api/tts?text=hi'), 'https://backend.example.com/api/tts?text=hi');
    assert.equal(resolveApiUrl('api/translate'), 'https://backend.example.com/api/translate');
    assert.equal(resolveApiUrl('https://external.example.com/x'), 'https://external.example.com/x');
  } finally {
    setCustomApiBaseUrl('');
  }
});

test('isHtmlFallbackResponse detects static-host SPA HTML fallbacks on /api/* paths', () => {
  const htmlRes = { headers: new Headers({ 'content-type': 'text/html; charset=utf-8' }) };
  const xhtmlRes = { headers: new Headers({ 'content-type': 'application/xhtml+xml' }) };
  const jsonRes = { headers: new Headers({ 'content-type': 'application/json' }) };
  const audioRes = { headers: new Headers({ 'content-type': 'audio/mpeg' }) };

  assert.equal(isHtmlFallbackResponse(htmlRes), true);
  assert.equal(isHtmlFallbackResponse(xhtmlRes), true);
  assert.equal(isHtmlFallbackResponse(jsonRes), false);
  assert.equal(isHtmlFallbackResponse(audioRes), false);
  assert.equal(isHtmlFallbackResponse(null), false);
});

test('isCorsOriginAllowed handles exact matches, wildcard domains, and rejections', () => {
  assert.equal(isCorsOriginAllowed('https://anything.example.com', '*'), true);
  assert.equal(isCorsOriginAllowed('https://anything.example.com', ''), true);

  const allowlist = 'https://bhashalibrary.app, https://*.pages.dev, https://*.vercel.app';
  assert.equal(isCorsOriginAllowed('https://bhashalibrary.app', allowlist), true);
  assert.equal(isCorsOriginAllowed('https://preview-123.bhasha.pages.dev', allowlist), true);
  assert.equal(isCorsOriginAllowed('https://bhasha-git-main.vercel.app', allowlist), true);
  assert.equal(isCorsOriginAllowed('https://evil.example.net', allowlist), false);
});

test('cross-platform deployment pack, Terraform Cloudflare v5 config, and connected workspace UI exist', () => {
  const root = process.cwd();
  const requiredFiles = [
    'Dockerfile',
    '.dockerignore',
    'vercel.json',
    'netlify.toml',
    'render.yaml',
    'deploy/github-workflows/deploy-pages.yml',
    'public/404.html',
    'infra/terraform/main.tf',
    'infra/terraform/variables.tf',
    'DEPLOYMENT.md',
    'src/components/GlobalCommandPalette.tsx',
  ];

  for (const rel of requiredFiles) {
    assert.ok(fs.existsSync(path.join(root, rel)), `Expected file ${rel} to exist`);
  }

  assert.equal(
    fs.existsSync(path.join(root, '.github/workflows')),
    false,
    'Workspace must keep workflow templates outside .github/workflows so GitHub App commits succeed without workflow-scope errors'
  );

  const vercelJson = JSON.parse(fs.readFileSync(path.join(root, 'vercel.json'), 'utf8'));
  assert.equal(vercelJson.outputDirectory, 'dist');
  assert.ok(Array.isArray(vercelJson.rewrites) && vercelJson.rewrites.length > 0);

  const terraformMain = fs.readFileSync(path.join(root, 'infra/terraform/main.tf'), 'utf8');
  assert.ok(terraformMain.includes('source  = "cloudflare/cloudflare"'));
  assert.ok(terraformMain.includes('version = "~> 5.0"'));

  const serverSrc = fs.readFileSync(path.join(root, 'server.ts'), 'utf8');
  assert.ok(serverSrc.includes('isCorsOriginAllowed'));
  assert.ok(serverSrc.includes('/api/health'));

  const appSrc = fs.readFileSync(path.join(root, 'src/App.tsx'), 'utf8');
  assert.ok(appSrc.includes('GlobalCommandPalette'));
  assert.ok(appSrc.includes('bhasha-sw-update'));
});
