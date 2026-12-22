/**
 * Tuval Studio MCP v2.0 — Hub API Client
 * Communicates with /api/skills, /api/elements, /api/templates, /api/portfolio, /api/auth/*
 * Reads TUVAL_API_BASE (default https://tuval.site) and TUVAL_API_TOKEN (optional tuval_pat_*).
 * Never logs bearer tokens.
 */
import fs from 'fs';
import path from 'path';

let runtimeToken = (process.env.TUVAL_API_TOKEN || '').trim();

export function getHubBaseUrl() {
  return (process.env.TUVAL_API_BASE || 'https://tuval.site').trim().replace(/\/+$/, '');
}

export function getHubToken() {
  return runtimeToken;
}

export function setHubSessionToken(tok) {
  if (typeof tok === 'string' && tok.trim().startsWith('tuval_pat_')) {
    runtimeToken = tok.trim();
  }
}

export async function hubRequest(method, apiPath, body = null, query = null) {
  const base = getHubBaseUrl();
  const cleanPath = '/' + String(apiPath || '').replace(/^\/+/, '');
  let url = base + cleanPath;
  if (query && typeof query === 'object') {
    const qs = new URLSearchParams();
    for (const [k, v] of Object.entries(query)) {
      if (v !== undefined && v !== null && v !== '') {
        qs.set(k, String(v));
      }
    }
    const qsStr = qs.toString();
    if (qsStr) url += '?' + qsStr;
  }

  const headers = { 'Accept': 'application/json' };
  if (runtimeToken) {
    headers['Authorization'] = `Bearer ${runtimeToken}`;
  }
  const init = { method: method.toUpperCase(), headers };
  if (body !== null && init.method !== 'GET' && init.method !== 'HEAD') {
    headers['Content-Type'] = 'application/json';
    init.body = JSON.stringify(body);
  }

  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 15000);
  init.signal = ctrl.signal;

  try {
    const res = await fetch(url, init);
    const text = await res.text();
    let json = null;
    try {
      json = text ? JSON.parse(text) : {};
    } catch (_) {
      json = { ok: false, error: `Non-JSON response (HTTP ${res.status})` };
    }
    return { status: res.status, ok: res.ok && json?.ok !== false, data: json };
  } catch (err) {
    const msg = err?.name === 'AbortError' ? 'Request timed out after 15s' : (err?.message || String(err));
    return { status: 0, ok: false, data: { ok: false, error: msg } };
  } finally {
    clearTimeout(timer);
  }
}

export function loadLocalImageAsDataUri(pathOrData) {
  if (!pathOrData || typeof pathOrData !== 'string') return '';
  const trimmed = pathOrData.trim();
  if (trimmed.startsWith('data:image/')) return trimmed;
  if (trimmed.startsWith('http://') || trimmed.startsWith('https://')) return '';
  const abs = path.resolve(trimmed);
  if (!fs.existsSync(abs) || !fs.statSync(abs).isFile()) {
    throw new Error(`Preview image file not found: ${path.basename(trimmed)}`);
  }
  const stat = fs.statSync(abs);
  if (stat.size > 8 * 1024 * 1024) {
    throw new Error('Preview image exceeds 8 MB limit.');
  }
  const ext = path.extname(abs).toLowerCase().replace('.', '');
  const mime = ext === 'jpg' || ext === 'jpeg' ? 'image/jpeg'
    : ext === 'webp' ? 'image/webp'
    : ext === 'gif' ? 'image/gif'
    : 'image/png';
  return `data:${mime};base64,${fs.readFileSync(abs).toString('base64')}`;
}

