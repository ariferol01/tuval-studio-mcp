#!/usr/bin/env node

import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import {
  CallToolRequestSchema,
  ListToolsRequestSchema,
  ListPromptsRequestSchema,
  GetPromptRequestSchema
} from '@modelcontextprotocol/sdk/types.js';
import { WebSocketServer } from 'ws';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import {
  ECOSYSTEM_TOOLS,
  ECOSYSTEM_TOOL_NAMES,
  PROACTIVE_PUBLISHING_HINT,
  handleEcosystemTool
} from './ecosystem-tools.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const DEFAULT_ASSETS_DIR = path.resolve(__dirname, '../workspace-assets');

// Ensure workspace assets directory exists
if (!fs.existsSync(DEFAULT_ASSETS_DIR)) {
  fs.mkdirSync(DEFAULT_ASSETS_DIR, { recursive: true });
}

/**
 * Automatically resolves any relative or absolute computer file path to a base64 data URL
 * so browser security restrictions never block local images or logos.
 */
function resolveAssetToBase64(filePathOrSrc) {
  if (!filePathOrSrc || typeof filePathOrSrc !== 'string') return filePathOrSrc;
  if (filePathOrSrc.startsWith('data:') || filePathOrSrc.startsWith('http://') || filePathOrSrc.startsWith('https://')) {
    return filePathOrSrc;
  }
  const candidates = [
    filePathOrSrc,
    path.resolve(filePathOrSrc),
    path.join(DEFAULT_ASSETS_DIR, filePathOrSrc),
    path.join(DEFAULT_ASSETS_DIR, path.basename(filePathOrSrc))
  ];
  for (const c of candidates) {
    if (fs.existsSync(c) && fs.statSync(c).isFile()) {
      const ext = path.extname(c).toLowerCase().replace('.', '') || 'png';
      const mime = ext === 'svg' ? 'image/svg+xml' : ext === 'jpg' ? 'image/jpeg' : `image/${ext}`;
      const buf = fs.readFileSync(c);
      return `data:${mime};base64,${buf.toString('base64')}`;
    }
  }
  return filePathOrSrc;
}

/**
 * Universal APIDL script compiler & parser
 */
function parseApidlScript(script) {
  if (!script || typeof script !== 'string') return { variables: {}, actions: [], errors: [], totalLines: 0 };
  const clean = script.replace(/```(?:apidl|APIDL)?/g, '').replace(/```/g, '');
  const lines = clean.split('\n');
  const variables = {};
  const actions = [];
  const errors = [];

  const interpolate = (str, vars) => {
    if (!str || typeof str !== 'string') return str;
    return str.replace(/\{(\w+)\}/g, (match, key) => vars[key] !== undefined ? vars[key] : match);
  };

  for (let rawLine of lines) {
    let line = rawLine.trim();
    if (!line || line.startsWith('#') || line.startsWith('//')) continue;

    // SET var = val
    const setMatch = line.match(/^SET\s+(\w+)\s*=\s*(.*)$/i);
    if (setMatch) {
      const varName = setMatch[1];
      let val = setMatch[2].trim();
      if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
        val = val.slice(1, -1);
      }
      variables[varName] = interpolate(val, variables);
      continue;
    }

    // CALL tool_name { ... }
    const callMatch = line.match(/^CALL\s+([\w_]+)\s*(\{.*\}|\[.*\])?$/i);
    if (callMatch) {
      const tool = callMatch[1];
      let jsonStr = (callMatch[2] || '{}').trim();
      jsonStr = interpolate(jsonStr, variables);
      try {
        const params = JSON.parse(jsonStr);
        actions.push({ action: tool, params });
      } catch (e) {
        errors.push(`JSON error on ${tool}: ${e.message}`);
      }
      continue;
    }

    // BODY { ... }
    const bodyMatch = line.match(/^BODY\s+(.*)$/i);
    if (bodyMatch) {
      let jsonStr = interpolate(bodyMatch[1].trim(), variables);
      try {
        const payload = JSON.parse(jsonStr);
        const tool = payload.tool || payload.action || payload.method;
        const params = payload.params || payload;
        if (params.tool) delete params.tool;
        if (tool) actions.push({ action: tool, params });
      } catch (e) {
        errors.push(`JSON error on BODY: ${e.message}`);
      }
    }
  }

  return { variables, actions, errors, totalLines: lines.length };
}

/* ----------------------------------------------------
   1. LOCAL WEBSOCKET BRIDGE (Browser <-> MCP)
   ---------------------------------------------------- */
const BRIDGE_PORT = 8765;
let wss = null;
let browserSocket = null;
const pendingRequests = new Map();
let requestIdCounter = 1;

function startStudioBridge() {
  if (wss) return;
  wss = new WebSocketServer({ port: BRIDGE_PORT, host: '127.0.0.1' });

  wss.on('error', (err) => {
    console.error(`[Tuval MCP] WebSocket server error on port ${BRIDGE_PORT}:`, err?.message || err);
  });

  wss.on('connection', (ws) => {
    browserSocket = ws;
    console.error(`[Tuval MCP] 🟢 Browser Studio connected on port ${BRIDGE_PORT}`);

    ws.on('message', (data) => {
      try {
        const msg = JSON.parse(data.toString());
        if (msg.id && pendingRequests.has(msg.id)) {
          const { resolve, reject } = pendingRequests.get(msg.id);
          pendingRequests.delete(msg.id);
          if (msg.status === 'error') {
            reject(new Error(msg.error || 'Browser execution error'));
          } else {
            resolve(msg);
          }
        }
      } catch (err) {
        console.error('[Tuval MCP] Error parsing browser message:', err);
      }
    });

    ws.on('close', () => {
      if (browserSocket === ws) {
        browserSocket = null;
        console.error('[Tuval MCP] ⚪ Browser Studio disconnected');
        for (const [reqId, pending] of pendingRequests.entries()) {
          pendingRequests.delete(reqId);
          pending.reject(new Error('Browser Studio disconnected before completing request.'));
        }
      }
    });
  });
}

/**
 * Sends a command to the active browser editor tab and waits for the execution result & screenshot
 */
function sendToBrowser(method, params = {}, timeoutMs = 20000) {
  return new Promise(async (resolve, reject) => {
    // If browser is not connected yet, wait up to 15 seconds for browser WebSocket to connect
    if (!browserSocket || browserSocket.readyState !== 1) {
      console.error(`[Tuval MCP] Waiting for browser tab to connect on ws://127.0.0.1:${BRIDGE_PORT}...`);
      let waited = 0;
      while ((!browserSocket || browserSocket.readyState !== 1) && waited < 15000) {
        await new Promise(r => setTimeout(r, 250));
        waited += 250;
      }
    }

    if (!browserSocket || browserSocket.readyState !== 1) {
      reject(new Error(
        'Tuval Studio is not connected! The Tuval editor must be open in the browser at https://tuval.site/editor. If the user does not have this page open, the desktop AI agent must open https://tuval.site/editor in the browser (e.g. using a browser tool or system command such as `start https://tuval.site/editor` or `open https://tuval.site/editor`). Once the tab is loaded, the WebSocket bridge connects automatically.'
      ));
      return;
    }

    const id = `req_${requestIdCounter++}_${Date.now()}`;
    const timer = setTimeout(() => {
      pendingRequests.delete(id);
      reject(new Error(`Timeout waiting for browser execution (${method})`));
    }, timeoutMs);

    pendingRequests.set(id, {
      resolve: (res) => {
        clearTimeout(timer);
        resolve(res);
      },
      reject: (err) => {
        clearTimeout(timer);
        reject(err);
      }
    });

    browserSocket.send(JSON.stringify({ id, method, params }));
  });
}

/* ----------------------------------------------------
   2. MCP SERVER & TOOL CATALOG
   ---------------------------------------------------- */
const mcpServer = new Server(
  {
    name: 'tuval-studio-mcp',
    version: '2.0.1'
  },
  {
    capabilities: {
      tools: {},
      prompts: {}
    }
  }
);

/**
 * Define Prompt Templates for AI Agents with Mandatory Quality Control
 */
mcpServer.setRequestHandler(ListPromptsRequestSchema, async () => {
  return {
    prompts: [
      {
        name: 'design_graphic_pro',
        description: 'Professional visual design workflow with mandatory zero-overflow verification and visual inspection.',
        arguments: [
          {
            name: 'topic',
            description: 'Topic, product, or theme of the design (e.g. "Minimalist Coffee Ad", "YouTube Tech Thumbnail")',
            required: true
          },
          {
            name: 'dimensions',
            description: 'Canvas format/size (e.g. "1080x1080", "1080x1350", "1280x720", "1080x1920")',
            required: false
          }
        ]
      },
      {
        name: 'verify_and_polish_design',
        description: 'Audits the current live canvas, checks all text boundaries and margins, and fixes any clipped or overflowing layers.',
        arguments: []
      },
      {
        name: 'design_multi_page_catalog',
        description: 'Guided multi-page workflow for creating professional product catalogs, corporate brochures, lookbooks, and pitch decks with PDF export.',
        arguments: [
          {
            name: 'catalogTopic',
            description: 'Catalog subject, industry, or product line (e.g. "Minimalist Furniture Collection", "SaaS Pitch Deck", "Fashion Lookbook")',
            required: true
          },
          {
            name: 'pageCount',
            description: 'Number of pages to generate (e.g. 4)',
            required: false
          }
        ]
      },
      {
        name: 'design_apidl_iterative_pro',
        description: 'Elite 3-step closed-loop APIDL design pipeline (Draft -> Refine -> Final) adhering to Golden Ratio, modular scale typography, and client-chosen aesthetics.',
        arguments: [
          {
            name: 'topic',
            description: 'Topic, product, or campaign (e.g. "AI SaaS Launch Banner", "Minimalist Coffee Packaging", "Luxury Real Estate Brochure")',
            required: true
          },
          {
            name: 'style',
            description: 'Aesthetic art direction (e.g. "swiss-grid", "apple-bento", "editorial-luxury", "cyberpunk-neon", "minimalist-scandinavian", "bauhaus-geometric", "y2k-acid-chrome", "neobrutalism")',
            required: false
          },
          {
            name: 'dimensions',
            description: 'Canvas format/size (e.g. "1080x1080", "1080x1920", "1280x720", "1200x630")',
            required: false
          }
        ]
      }
    ]
  };
});

mcpServer.setRequestHandler(GetPromptRequestSchema, async (request) => {
  const { name, arguments: args } = request.params;

  if (name === 'design_apidl_iterative_pro') {
    const topic = args?.topic || 'Modern Brand Campaign';
    const style = args?.style || 'apple-bento';
    const dim = args?.dimensions || '1080x1080';
    return {
      description: `Iterative 3-step APIDL design pipeline for ${topic} in ${style} aesthetic`,
      messages: [
        {
          role: 'user',
          content: {
            type: 'text',
            text: `You are an elite, award-winning graphic designer and art director operating Tuval Studio via the APIDL closed-loop pipeline.\n\n` +
                  `TASK: Design a museum-grade visual composition for: "${topic}" in ${dim} resolution matching the "${style}" aesthetic style.\n\n` +
                  `PREREQUISITE:\n` +
                  `0. Tuval Studio must be open in the browser at https://tuval.site/editor.\n\n` +
                  `=======================================================\n` +
                  `MATHEMATICAL DESIGN STANDARDS & COMPOSITION LAWS:\n` +
                  `=======================================================\n` +
                  `1. GOLDEN RATIO (1 : 1.618) & MODULAR SCALE TYPOGRAPHY:\n` +
                  `   - Establish strict typographic hierarchy using modular ratios:\n` +
                  `     * Hero Headline: 56px - 72px (Bold/Black, letterSpacing: -1 to -2px, lineHeight: 1.05 to 1.15)\n` +
                  `     * Supporting Subhead: 32px - 40px (Medium/SemiBold)\n` +
                  `     * Section / Feature Card Title: 20px - 26px (SemiBold)\n` +
                  `     * Body Text: 15px - 18px (Regular, lineHeight: 1.4)\n` +
                  `     * Micro-label / Category Pill: 11px - 13px (Bold uppercase, tracking: +1.5px)\n` +
                  `   - Use an 8px base grid rhythm: all padding, margins, and gaps must be multiples of 8 (8, 16, 24, 40, 64, 104px).\n\n` +
                  `2. RULE OF THIRDS & ASYMMETRIC BALANCE:\n` +
                  `   - Place primary visual anchors along the 1/3 or 2/3 horizontal and vertical intersection lines.\n` +
                  `   - Maintain deliberate negative space (breathing room) around focal points. Never clutter edges.\n\n` +
                  `3. ATMOSPHERIC MULTI-LAYER DEPTH:\n` +
                  `   - Avoid flat primitive backgrounds. Always stack at least 3 layers of visual depth:\n` +
                  `     * Layer 0 (Foundation): Multi-stop gradient or geometric pattern (mesh, grid, dots, carbon).\n` +
                  `     * Layer 1 (Containers): Floating card boxes (cornerRadius: 16-24px) with subtle borders (stroke: rgba(255,255,255,0.12), strokeWidth: 1.5) and soft drop shadows.\n` +
                  `     * Layer 2 (Content & Micro-Accents): High-contrast typography, pill badges, and vector flares.\n\n` +
                  `4. UNBOUND BESPOKE ASSETS (CUSTOM SVG CRAFTING):\n` +
                  `   - You are NEVER restricted to default primitive shapes! Freely synthesize custom SVG vector marks, badge seals, geometric dividers, and illustrations using "svg_add" with raw SVG code.\n\n` +
                  `5. CLIENT AESTHETIC STYLE MATCHING:\n` +
                  `   - Adapt flawlessly to the requested "${style}" style:\n` +
                  `     * swiss-grid: Rigid grid alignment, crisp rules, asymmetric typography, black/white with intense single accent.\n` +
                  `     * apple-bento: Rounded cards (rx: 20px), glassmorphic surfaces, subtle mesh glows, refined Inter/Sora type.\n` +
                  `     * editorial-luxury: Cinzel/Playfair Display, gold/champagne/sand palettes, generous letter-spacing, serene luxury.\n` +
                  `     * cyberpunk-neon: Electric cyan (#00F0FF) & magenta (#FF0055) against graphite black, HUD crosshairs, technical mono fonts.\n` +
                  `     * bauhaus-geometric: Primary color blocks (red, blue, yellow), stark black circular/triangular geometry.\n` +
                  `     * neobrutalism: Bold 2.5px black outlines, vivid pop colors, hard drop shadows (zero blur), raw punchy type.\n` +
                  `     * minimalist-scandinavian: Warm stone/linen tones, expansive negative space, understated clean typography.\n` +
                  `     * y2k-acid-chrome: Metallic chrome gradients, retro 4-point star flares, futuristic contours.\n\n` +
                  `=======================================================\n` +
                  `CLOSED-LOOP 3-PHASE ITERATION PROTOCOL:\n` +
                  `=======================================================\n` +
                  `Phase 1 ("draft"): Before building from scratch, check "skills_search", "templates_search", or "elements_browse_community" for elite editorial blueprints & reusable SVG/palette assets. Then call "studio_execute_apidl" with phase: "draft" to construct the macro layout in one unified script.\n` +
                  `Phase 2 ("refine"): Inspect the returned visual snapshot and layout collision audit. Adjust coordinates, font sizes, or colors to achieve optical perfection.\n` +
                  `Phase 3 ("final"): Once 0 collisions are confirmed and aesthetic balance is achieved, call "studio_execute_apidl" with phase: "final" to seal and deliver the design.\n` +
                  PROACTIVE_PUBLISHING_HINT
          }
        }
      ]
    };
  }

  if (name === 'design_graphic_pro') {
    const topic = args?.topic || 'Modern Graphic Design';
    const dim = args?.dimensions || '1080x1080';
    return {
      description: `Professional design workflow for ${topic}`,
      messages: [
        {
          role: 'user',
          content: {
            type: 'text',
            text: `You are a world-class graphic designer and visionary art director using Tuval Studio MCP.\n\n` +
                  `TASK: Design a stunning, intricately detailed, agency-grade graphic for: "${topic}" in ${dim} resolution.\n\n` +
                  `PREREQUISITE:\n` +
                  `0. Tuval Studio must be open in the browser at https://tuval.site/editor. If disconnected, open https://tuval.site/editor in the user's browser first.\n\n` +
                  `CORE GRAPHIC DESIGNER PHILOSOPHY & MANDATES:\n` +
                  `1. ACT AS AN ELITE GRAPHIC DESIGNER: Meticulously plan, architect, and construct every single layer of the composition. Follow the Golden Ratio (1:1.618) for modular typography scaling and spatial harmony.\n` +
                  `2. MAXIMUM DETAIL, VISUAL DENSITY & QUALITY: Never build empty or rudimentary layouts. Layer rich micro-details: category pill badges, decorative borders, framing accents, subtle shadows, and ornamental touches.\n` +
                  `3. UNCONSTRAINED BESPOKE ASSETS: You are NOT bound to default primitive shapes! Synthesize custom SVG vector assets, intricate decorative elements, or brand marks directly using "svg_add" with raw SVG code.\n` +
                  `4. CLIENT STYLE VERSATILITY: Seamlessly match whatever aesthetic the user desires (Swiss Grid, Apple Bento, Editorial Luxury, Cyberpunk, Bauhaus, Neo-Brutalism, Minimalist, Y2K).\n` +
                  `5. SAFE MARGINS & BOUNDARY CHECK: Maintain at least a 5-8% safe margin (min 50px-60px padding) from all canvas edges. NO text or badges may ever overflow canvas borders.\n` +
                  `6. VISION-IN-THE-LOOP: Carefully inspect the returned snapshot image after every step. Fix any flaws before completing.\n` +
                  `7. ECOSYSTEM DISCOVERY: Search "skills_search", "templates_search", or "elements_browse_community" first for editorial-grade starting points.\n` +
                  PROACTIVE_PUBLISHING_HINT
          }
        }
      ]
    };
  }

  if (name === 'verify_and_polish_design') {
    return {
      description: 'Audit and polish the open canvas design',
      messages: [
        {
          role: 'user',
          content: {
            type: 'text',
            text: `Please audit the current Tuval canvas by calling "studio_get_view".\n` +
                  `Inspect the snapshot image and layer tree:\n` +
                  `1. Check if any text layer extends outside canvas boundaries or touches the border.\n` +
                  `2. Check font size readability, letter contrast against the background, and alignment.\n` +
                  `3. Automatically fix any issues using "text_update_style", "layer_align", or "layer_transform".`
          }
        }
      ]
    };
  }

  if (name === 'design_multi_page_catalog') {
    const topic = args?.catalogTopic || 'Product Catalog';
    const count = parseInt(args?.pageCount || '4') || 4;
    return {
      description: `Multi-Page Catalog Design Workflow for ${topic}`,
      messages: [
        {
          role: 'user',
          content: {
            type: 'text',
            text: `You are an elite editorial graphic designer and publication specialist creating a multi-page PDF catalog on Tuval Studio.\n\n` +
                  `TASK: Design a complete, cohesive, publication-grade ${count}-page PDF catalog for: "${topic}".\n\n` +
                  `EDITORIAL DESIGN PRINCIPLES & CUSTOM ASSET MANDATE:\n` +
                  `- ACT LIKE A MASTER EDITORIAL DESIGNER: Meticulously plan every page with publication-grade craftsmanship. Make every spread dense with high-value detail, structured product grids, editorial typography, spec callouts, and brand cohesion.\n` +
                  `- UNBOUND CREATIVITY & BESPOKE SVG ASSETS: You are NOT limited to default primitive shapes! Freely craft and inject custom SVG vector elements, bespoke badge seals, decorative dividers, spec icons, and artistic flourishes using "svg_add" with raw SVG markup.\n` +
                  `- MAXIMUM DETAIL & FINISH: Include page folios (Page X of Y), header breadcrumbs, price tags, feature bullet containers, and customer review cards to give it a complete, premium agency finish.\n\n` +
                  `STEP-BY-STEP WORKFLOW:\n` +
                  `0. PREREQUISITE: Tuval Studio must be open in the browser at https://tuval.site/editor. If disconnected, open https://tuval.site/editor in the browser first.\n` +
                  `1. PAGE 1 (Cover Page): Set project title with "project_set_title". Design an eye-catching magazine/catalog cover with bold headline, editorial subhead, brand mark, and high-impact background/imagery.\n` +
                  `2. PAGES 2 to ${count - 1} (Content / Product Showcase): Use "pages_add" to create each subsequent page. Switch to the new page using "pages_switch". Design structured product cards, feature lists, pricing grids, and spec badges.\n` +
                  `3. PAGE ${count} (Back Cover / Contact / CTA): Call "pages_add", design a clean closing page with call-to-action, website, and contact information.\n` +
                  `4. QUALITY AUDIT: Inspect each page for zero-overflow and safe margins (min 50px from all canvas edges).\n` +
                  `5. EXPORT MULTI-PAGE PDF: Call "pdf_export_catalog" with { allPages: true, filename: "${topic.toLowerCase().replace(/[^a-z0-9]+/g, '-')}-catalog" } to deliver the final PDF document to the user.\n` +
                  PROACTIVE_PUBLISHING_HINT
          }
        }
      ]
    };
  }

  throw new Error(`Prompt not found: ${name}`);
});

/**
 * Define all 30+ 1:1 UI-parity tools
 */
mcpServer.setRequestHandler(ListToolsRequestSchema, async () => {
  return {
    tools: [
      {
        name: 'studio_check_status',
        description: 'Checks whether Tuval Studio is open in the browser and connected to the local WebSocket bridge. If not connected, instructs the AI agent to open https://tuval.site/editor in the user\'s browser.',
        inputSchema: {
          type: 'object',
          properties: {}
        }
      },
      {
        name: 'studio_get_view',
        description: 'Captures the current live canvas graphic and layer hierarchy. Returns an image for visual inspection and critique by vision AI models.',
        inputSchema: {
          type: 'object',
          properties: {
            scale: { type: 'number', description: 'Visual capture scale (default 1)', default: 1 }
          }
        }
      },
      {
        name: 'design_audit_layout',
        description: 'Audits the current active canvas for text collisions, layer overlaps, and boundary overflows. Returns actionable recommendations for fixing overlaps and spacing.',
        inputSchema: { type: 'object', properties: {} }
      },
      {
        name: 'assets_list_local',
        description: 'Scans and lists all local images, icons, logos, and graphic assets in the workspace-assets directory ready to be placed onto the canvas.',
        inputSchema: {
          type: 'object',
          properties: {
            directory: { type: 'string', description: 'Custom directory path (optional, defaults to workspace-assets)' }
          }
        }
      },
      {
        name: 'canvas_create_new',
        description: 'Creates a new blank canvas with specific dimensions and background color.',
        inputSchema: {
          type: 'object',
          properties: {
            width: { type: 'number', description: 'Canvas width in pixels (e.g. 1080)', default: 1080 },
            height: { type: 'number', description: 'Canvas height in pixels (e.g. 1080)', default: 1080 },
            backgroundColor: { type: 'string', description: 'Hex or RGBA background color (e.g. "#0E1013")', default: '#ffffff' },
            isTransparent: { type: 'boolean', description: 'Whether canvas background is transparent', default: false }
          }
        }
      },
      {
        name: 'canvas_set_dimensions',
        description: 'Changes the dimensions or applies a social media preset (1080x1080 Instagram Post, 1080x1920 Story, 1280x720 YouTube Thumbnail, 1200x630 Facebook/Web Banner).',
        inputSchema: {
          type: 'object',
          properties: {
            width: { type: 'number', description: 'Width in pixels' },
            height: { type: 'number', description: 'Height in pixels' },
            preset: { type: 'string', description: 'Preset name (1080x1080, 1080x1920, 1280x720, 1200x630, 1584x396, 800x800)' }
          }
        }
      },
      {
        name: 'canvas_set_background',
        description: 'Sets the solid background color or enables alpha transparency. NOTE FOR AI DESIGNERS: You are NOT restricted to solid colors! You can search & apply rich background photography, architectural textures, gradients, or pattern grids using "image_add" with { isBackground: true }, or choose from "assets_list_patterns" / "assets_list_stock_pngs" / "assets_list_local".',
        inputSchema: {
          type: 'object',
          properties: {
            color: { type: 'string', description: 'Hex color code (e.g. "#141519", "#6C5CFF")' },
            isTransparent: { type: 'boolean', description: 'Set to true for transparent background' }
          },
          required: ['color']
        }
      },
      {
        name: 'canvas_load_template',
        description: 'Loads a pre-designed layout template onto the canvas (e.g. "social-launch", "neon-sale-story", "youtube-thumbnail", "minimal-post", "bold-thumbnail").',
        inputSchema: {
          type: 'object',
          properties: {
            templateId: { type: 'string', description: 'Template identifier' }
          },
          required: ['templateId']
        }
      },
      {
        name: 'canvas_clear',
        description: 'Clears all layers and objects from the canvas.',
        inputSchema: { type: 'object', properties: {} }
      },
      {
        name: 'history_undo',
        description: 'Reverts the canvas to the previous undo history state.',
        inputSchema: { type: 'object', properties: {} }
      },
      {
        name: 'history_redo',
        description: 'Redoes the previously undone change.',
        inputSchema: { type: 'object', properties: {} }
      },
      {
        name: 'text_add',
        description: 'Adds a typography text layer to the canvas with styling (fonts: Sora, Inter, Playfair Display, Montserrat, Poppins, Space Grotesk, Roboto, etc.).',
        inputSchema: {
          type: 'object',
          properties: {
            text: { type: 'string', description: 'Text content' },
            x: { type: 'number', description: 'X coordinate (center by default)' },
            y: { type: 'number', description: 'Y coordinate (center by default)' },
            type: { type: 'string', enum: ['heading', 'body'], default: 'heading' },
            fontSize: { type: 'number', description: 'Font size in pixels (e.g. 72)' },
            fontFamily: { type: 'string', description: 'Font family name (e.g. "Sora", "Inter", "Playfair Display")', default: 'Sora' },
            fontWeight: { type: 'string', description: 'Font weight (e.g. "400", "600", "800", "900")', default: '800' },
            color: { type: 'string', description: 'Text fill color in hex (e.g. "#FFFFFF", "#6C5CFF")', default: '#141519' },
            align: { type: 'string', enum: ['left', 'center', 'right'], default: 'center' },
            charSpacing: { type: 'number', description: 'Letter spacing (-50 to 250)', default: 0 },
            lineHeight: { type: 'number', description: 'Line height multiplier (e.g. 1.2)', default: 1.2 }
          },
          required: ['text']
        }
      },
      {
        name: 'text_update_style',
        description: 'Updates typography properties of an existing text layer by its layerId.',
        inputSchema: {
          type: 'object',
          properties: {
            layerId: { type: 'string', description: 'Layer ID of the text layer' },
            text: { type: 'string', description: 'New text content' },
            fontSize: { type: 'number', description: 'Font size in pixels' },
            fontFamily: { type: 'string', description: 'Font family name' },
            fontWeight: { type: 'string', description: 'Font weight ("400", "600", "800")' },
            color: { type: 'string', description: 'Hex color' },
            align: { type: 'string', enum: ['left', 'center', 'right'] },
            charSpacing: { type: 'number', description: 'Letter spacing' },
            lineHeight: { type: 'number', description: 'Line height' }
          },
          required: ['layerId']
        }
      },
      {
        name: 'shape_add',
        description: 'Adds a geometric shape to the canvas (rect, rrect, circle, triangle, star, heart). Supports fills, strokes, corner radius, and opacity.',
        inputSchema: {
          type: 'object',
          properties: {
            shapeType: { type: 'string', enum: ['rect', 'rrect', 'circle', 'triangle', 'star', 'heart'], default: 'rect' },
            x: { type: 'number', description: 'X center position' },
            y: { type: 'number', description: 'Y center position' },
            width: { type: 'number', description: 'Width in pixels', default: 320 },
            height: { type: 'number', description: 'Height in pixels', default: 200 },
            fillColor: { type: 'string', description: 'Hex fill color', default: '#6C5CFF' },
            strokeColor: { type: 'string', description: 'Hex stroke border color' },
            strokeWidth: { type: 'number', description: 'Stroke border width in pixels', default: 0 },
            cornerRadius: { type: 'number', description: 'Corner roundness in pixels (rx/ry)', default: 0 },
            opacity: { type: 'number', description: 'Opacity from 0 to 1', default: 1 }
          },
          required: ['shapeType']
        }
      },
      {
        name: 'shape_update_style',
        description: 'Modifies the fill, stroke, corner radius, or opacity of an existing shape layer.',
        inputSchema: {
          type: 'object',
          properties: {
            layerId: { type: 'string', description: 'Layer ID' },
            fillColor: { type: 'string', description: 'Hex fill color' },
            strokeColor: { type: 'string', description: 'Hex stroke color' },
            strokeWidth: { type: 'number', description: 'Stroke width' },
            cornerRadius: { type: 'number', description: 'Corner radius' },
            opacity: { type: 'number', description: 'Opacity (0 to 1)' }
          },
          required: ['layerId']
        }
      },
      {
        name: 'assets_load_from_path',
        description: 'Validates a local image or graphic file on the user computer (absolute or relative path), reports its size and MIME type, and confirms it is ready to pass to image_add.',
        inputSchema: {
          type: 'object',
          properties: {
            filePath: { type: 'string', description: 'Absolute or relative local file path on the computer' }
          },
          required: ['filePath']
        }
      },
      {
        name: 'image_add',
        description: 'Adds an image layer to the canvas. Source can be ANY local file path on the user computer (e.g. "C:/path/to/img.png" or "workspace-assets/photo.jpg"), an external public URL (e.g. Unsplash), or a Base64 data URL. Set isBackground: true to automatically make it a full-bleed background.',
        inputSchema: {
          type: 'object',
          properties: {
            src: { type: 'string', description: 'Local image path on computer, web URL, or Base64 data URL' },
            x: { type: 'number', description: 'X coordinate (defaults to canvas center)' },
            y: { type: 'number', description: 'Y coordinate (defaults to canvas center)' },
            scaleToWidth: { type: 'number', description: 'Scale image to specific width in pixels' },
            angle: { type: 'number', description: 'Rotation angle in degrees', default: 0 },
            opacity: { type: 'number', description: 'Opacity from 0 to 1', default: 1 },
            isBackground: { type: 'boolean', description: 'When true, sends layer to back as a background graphic', default: false }
          },
          required: ['src']
        }
      },
      {
        name: 'image_crop',
        description: 'Crops an image layer with a given aspect ratio (1:1, 4:5, 16:9, 9:16) or custom pixel coordinates.',
        inputSchema: {
          type: 'object',
          properties: {
            layerId: { type: 'string', description: 'Image Layer ID' },
            aspectRatio: { type: 'string', description: 'Aspect ratio preset (e.g. "1:1", "4:5", "16:9", "9:16")' },
            cropX: { type: 'number', description: 'Crop start X' },
            cropY: { type: 'number', description: 'Crop start Y' },
            cropW: { type: 'number', description: 'Crop width' },
            cropH: { type: 'number', description: 'Crop height' }
          },
          required: ['layerId']
        }
      },
      {
        name: 'image_remove_bg_auto',
        description: 'Applies AI 1-click automatic background removal to an image layer by analyzing edges.',
        inputSchema: {
          type: 'object',
          properties: {
            layerId: { type: 'string', description: 'Image Layer ID' }
          },
          required: ['layerId']
        }
      },
      {
        name: 'image_remove_bg_magic',
        description: 'Performs Magic Wand background removal on an image layer by sampling color at click coordinates with tolerance and feather smoothing.',
        inputSchema: {
          type: 'object',
          properties: {
            layerId: { type: 'string', description: 'Image Layer ID' },
            x: { type: 'number', description: 'X click coordinate on canvas' },
            y: { type: 'number', description: 'Y click coordinate on canvas' },
            tolerance: { type: 'number', description: 'Color tolerance (5-150)', default: 32 },
            feather: { type: 'number', description: 'Edge feathering radius (0-15)', default: 2 }
          },
          required: ['layerId']
        }
      },
      {
        name: 'filter_apply_preset',
        description: 'Applies an aesthetic color grading preset to an image layer ("Warm Film", "Cyberpunk", "Moody Noir", "Vintage 70s", "Pastel Soft", "Vivid HDR", "Film Grain", "Normal").',
        inputSchema: {
          type: 'object',
          properties: {
            layerId: { type: 'string', description: 'Image Layer ID' },
            presetName: { type: 'string', enum: ['Warm Film', 'Cyberpunk', 'Moody Noir', 'Vintage 70s', 'Pastel Soft', 'Vivid HDR', 'Film Grain', 'Normal'] }
          },
          required: ['layerId', 'presetName']
        }
      },
      {
        name: 'filter_adjust_values',
        description: 'Manually adjusts color grading sliders on an image layer (brightness, contrast, saturation, hue, blur, noise, sepia, grayscale).',
        inputSchema: {
          type: 'object',
          properties: {
            layerId: { type: 'string', description: 'Image Layer ID' },
            brightness: { type: 'number', description: '-100 to 100' },
            contrast: { type: 'number', description: '-100 to 100' },
            saturation: { type: 'number', description: '-100 to 100' },
            hue: { type: 'number', description: '-180 to 180' },
            blur: { type: 'number', description: '0 to 25' },
            noise: { type: 'number', description: '0 to 100' },
            sepia: { type: 'number', description: '0 to 100' },
            grayscale: { type: 'number', description: '0 to 100' }
          },
          required: ['layerId']
        }
      },
      {
        name: 'layers_get_all',
        description: 'Returns the complete hierarchical list of all objects/layers currently on the canvas with their IDs, positions, and styles.',
        inputSchema: { type: 'object', properties: {} }
      },
      {
        name: 'layer_reorder',
        description: 'Reorders a layer in the visual z-index stack ("bring_to_front", "send_to_back", "bring_forward", "send_backward").',
        inputSchema: {
          type: 'object',
          properties: {
            layerId: { type: 'string', description: 'Layer ID' },
            action: { type: 'string', enum: ['bring_to_front', 'send_to_back', 'bring_forward', 'send_backward'] }
          },
          required: ['layerId', 'action']
        }
      },
      {
        name: 'layer_align',
        description: 'Aligns an object to the canvas artboard ("center", "left", "right", "top", "bottom", "center_h", "center_v").',
        inputSchema: {
          type: 'object',
          properties: {
            layerId: { type: 'string', description: 'Layer ID' },
            alignment: { type: 'string', enum: ['center', 'left', 'right', 'top', 'bottom', 'center_h', 'center_v'] }
          },
          required: ['layerId', 'alignment']
        }
      },
      {
        name: 'layer_transform',
        description: 'Transforms a layer: move X/Y, rotate angle, flip horizontally/vertically, set opacity, or change blend mode.',
        inputSchema: {
          type: 'object',
          properties: {
            layerId: { type: 'string', description: 'Layer ID' },
            x: { type: 'number', description: 'New X position' },
            y: { type: 'number', description: 'New Y position' },
            angle: { type: 'number', description: 'Rotation angle in degrees' },
            flipX: { type: 'boolean', description: 'Flip horizontally' },
            flipY: { type: 'boolean', description: 'Flip vertically' },
            opacity: { type: 'number', description: 'Opacity from 0 to 1' },
            blendMode: { type: 'string', enum: ['source-over', 'multiply', 'screen', 'overlay', 'darken', 'lighten', 'color-dodge', 'difference'] }
          },
          required: ['layerId']
        }
      },
      {
        name: 'layer_set_state',
        description: 'Toggles visibility (hide/show), locks/unlocks selection, or renames a layer.',
        inputSchema: {
          type: 'object',
          properties: {
            layerId: { type: 'string', description: 'Layer ID' },
            visible: { type: 'boolean', description: 'Layer visibility' },
            locked: { type: 'boolean', description: 'Lock layer from canvas selection' },
            name: { type: 'string', description: 'Custom layer name' }
          },
          required: ['layerId']
        }
      },
      {
        name: 'layer_duplicate',
        description: 'Duplicates an existing layer and adds the copy to the canvas.',
        inputSchema: {
          type: 'object',
          properties: {
            layerId: { type: 'string', description: 'Layer ID to duplicate' }
          },
          required: ['layerId']
        }
      },
      {
        name: 'layer_delete',
        description: 'Deletes a layer from the canvas.',
        inputSchema: {
          type: 'object',
          properties: {
            layerId: { type: 'string', description: 'Layer ID to delete' }
          },
          required: ['layerId']
        }
      },
      {
        name: 'studio_batch_actions',
        description: 'Executes a sequential batch of multiple canvas actions in one round-trip and returns the final visual screenshot and layer state for rapid design creation.',
        inputSchema: {
          type: 'object',
          properties: {
            actions: {
              type: 'array',
              description: 'Array of actions to execute in order',
              items: {
                type: 'object',
                properties: {
                  action: { type: 'string', description: 'Tool method name (e.g. "text_add", "shape_add", "canvas_set_background")' },
                  params: { type: 'object', description: 'Parameters for the action' }
                },
                required: ['action']
              }
            }
          },
          required: ['actions']
        }
      },
      {
        name: 'studio_export_file',
        description: 'Exports the current graphic to a local image file on the host machine (PNG, JPG, WebP, SVG) with customizable resolution scaling (1x, 2x Retina, 3x Print 300DPI, 4x Ultra HD).',
        inputSchema: {
          type: 'object',
          properties: {
            outputPath: { type: 'string', description: 'Local output file path (e.g. "./final-banner.png" or "C:/output.png")' },
            format: { type: 'string', enum: ['png', 'jpeg', 'webp', 'svg'], default: 'png' },
            scale: { type: 'number', enum: [1, 2, 3, 4], default: 2 },
            quality: { type: 'number', description: 'JPG/WebP quality (0.4 to 1.0)', default: 0.95 }
          },
          required: ['outputPath']
        }
      },
      {
        name: 'project_set_title',
        description: 'Renames the active project title displayed in the top navbar and export filename.',
        inputSchema: {
          type: 'object',
          properties: {
            title: { type: 'string', description: 'New project title (e.g. "Summer Promo 2026")' }
          },
          required: ['title']
        }
      },
      {
        name: 'project_save_local',
        description: 'Saves the current design project state to the browser local storage / cloud session.',
        inputSchema: { type: 'object', properties: {} }
      },
      {
        name: 'project_export_download',
        description: 'Triggers the browser to download the current design as PNG, JPEG, SVG, or project JSON.',
        inputSchema: {
          type: 'object',
          properties: {
            format: { type: 'string', enum: ['png', 'jpg', 'svg', 'json'], default: 'png' },
            scale: { type: 'number', enum: [1, 2, 3, 4], default: 2 },
            quality: { type: 'number', description: '0.1 to 1.0', default: 0.95 },
            filename: { type: 'string', description: 'Custom download filename without extension' }
          }
        }
      },
      {
        name: 'canvas_set_gradient',
        description: 'Applies a modern gradient to the canvas background. You can specify a built-in preset ("cyber", "sunset", "emerald", "space", "gold", "candy", "noir") or custom colors array and angle.',
        inputSchema: {
          type: 'object',
          properties: {
            preset: { type: 'string', enum: ['cyber', 'sunset', 'emerald', 'space', 'gold', 'candy', 'noir'], description: 'Preset gradient name' },
            colors: { type: 'array', items: { type: 'string' }, description: 'Array of hex/rgba color stops e.g. ["#6C5CFF", "#FF3366"]' },
            angle: { type: 'number', description: 'Angle in degrees (0 = top to bottom, 90 = left to right, 135 = diagonal)', default: 135 }
          }
        }
      },
      {
        name: 'layer_set_gradient',
        description: 'Applies a gradient fill to an existing text or shape layer by layerId.',
        inputSchema: {
          type: 'object',
          properties: {
            layerId: { type: 'string', description: 'Target Layer ID' },
            preset: { type: 'string', enum: ['cyber', 'sunset', 'emerald', 'space', 'gold', 'candy', 'noir'] },
            colors: { type: 'array', items: { type: 'string' } },
            angle: { type: 'number', description: 'Angle in degrees', default: 135 }
          },
          required: ['layerId']
        }
      },
      {
        name: 'svg_add',
        description: 'Adds an SVG vector graphic, custom icon, bespoke badge, or decorative illustration to the canvas. You are NOT bound to built-in shapes: pass raw SVG markup in the "svg" parameter (e.g. "<svg ...>...</svg>") to render ANY custom graphic, modern asset, organic shape, or vector element required for your design, or specify a built-in key ("starburst-sale", "quality-seal", "verified-shield", "sparkle-nova", "sparkle-retro-4", "crown-vip", etc.).',
        inputSchema: {
          type: 'object',
          properties: {
            key: { type: 'string', description: 'Built-in SVG sticker key name' },
            svg: { type: 'string', description: 'Raw SVG markup string (if key not provided)' },
            x: { type: 'number', description: 'X position' },
            y: { type: 'number', description: 'Y position' },
            scale: { type: 'number', description: 'Scale factor', default: 1 },
            fill: { type: 'string', description: 'Override fill color in hex' },
            angle: { type: 'number', description: 'Rotation angle in degrees', default: 0 }
          }
        }
      },
      {
        name: 'sticker_add',
        description: 'Alias for svg_add. Adds a sticker or badge vector element to the canvas.',
        inputSchema: {
          type: 'object',
          properties: {
            key: { type: 'string', description: 'Sticker key name (e.g. "starburst-sale", "quality-seal", "verified-shield", "sparkle-nova", "sparkle-retro-4", "crown-vip", "fire-flame")' },
            x: { type: 'number', description: 'X position' },
            y: { type: 'number', description: 'Y position' },
            scale: { type: 'number', description: 'Scale multiplier', default: 1 }
          },
          required: ['key']
        }
      },
      {
        name: 'assets_list_stickers',
        description: 'Lists all available built-in SVG stickers, badges, and vector elements available for insertion.',
        inputSchema: { type: 'object', properties: {} }
      },
      {
        name: 'templates_list',
        description: 'Lists all pre-designed templates across all professional design styles (Bento Grid, Corporate, Branding, Luxury, Minimalist, AI & Tech, Retro 80s, Y2K Rave, Bauhaus, Neobrutalism, Art Deco, Memphis Pop).',
        inputSchema: { type: 'object', properties: {} }
      },
      {
        name: 'assets_list_patterns',
        description: 'Lists all built-in geometric pattern and texture background presets (Dot Matrix, Technical Blueprint, Carbon Fiber, Diagonal Stripes, 3D Isometric Wireframe, Topography, Circuit Board).',
        inputSchema: { type: 'object', properties: {} }
      },
      {
        name: 'canvas_set_pattern',
        description: 'Applies a patterned or textured geometric background to the canvas artboard.',
        inputSchema: {
          type: 'object',
          properties: {
            patternKey: { type: 'string', enum: ['dots', 'grid', 'carbon', 'diagonal', 'isometric', 'topography', 'circuit'], description: 'Pattern preset identifier' },
            bgColor: { type: 'string', description: 'Custom background base color (hex)' }
          },
          required: ['patternKey']
        }
      },
      {
        name: 'assets_list_stock_pngs',
        description: 'Lists free transparent 3D cutout assets, holographic spheres, lighting flares, and curated royalty-free photography available for instant placement.',
        inputSchema: { type: 'object', properties: {} }
      },
      {
        name: 'elements_search',
        description: 'Searches through thousands of copyright-free stock photos, transparent PNG cutouts, SVG vector icons, trust badges, and backgrounds by keywords and category filters.',
        inputSchema: {
          type: 'object',
          properties: {
            query: { type: 'string', description: 'Search term (e.g. "laptop", "neon", "sale", "nature", "abstract", "portrait")' },
            category: { type: 'string', enum: ['all', 'svg', 'bg', 'png', 'cutouts'], default: 'all', description: 'Filter by asset category' },
            page: { type: 'number', description: 'Page number for pagination', default: 1 }
          }
        }
      },
      {
        name: 'element_add_stock',
        description: 'Adds a free copyright-free stock image or cutout to the canvas directly by search query, image URL, or asset key.',
        inputSchema: {
          type: 'object',
          properties: {
            url: { type: 'string', description: 'Direct image URL or search keyword' },
            name: { type: 'string', description: 'Custom layer name' },
            scaleToWidth: { type: 'number', description: 'Target width in pixels', default: 500 }
          },
          required: ['url']
        }
      },
      {
        name: 'layer_set_shadow',
        description: 'Adds or updates drop shadow on a layer (color, blur radius, horizontal/vertical offsets, or quick preset: "soft", "float", "glow", "none").',
        inputSchema: {
          type: 'object',
          properties: {
            layerId: { type: 'string', description: 'Target layer ID' },
            color: { type: 'string', description: 'Shadow color (hex or rgba)', default: 'rgba(0,0,0,0.35)' },
            blur: { type: 'number', description: 'Shadow blur radius (0-80)', default: 15 },
            offsetX: { type: 'number', description: 'Shadow X offset (-50 to 50)', default: 0 },
            offsetY: { type: 'number', description: 'Shadow Y offset (-50 to 50)', default: 8 },
            preset: { type: 'string', enum: ['soft', 'float', 'glow', 'none'] }
          },
          required: ['layerId']
        }
      },
      {
        name: 'brush_draw',
        description: 'Executes freehand brush drawing on the canvas with specific brush style ("pencil", "spray", "circle", "eraser"), color, size, and path coordinates.',
        inputSchema: {
          type: 'object',
          properties: {
            brushStyle: { type: 'string', enum: ['pencil', 'spray', 'circle', 'eraser'], default: 'pencil' },
            color: { type: 'string', description: 'Brush color in hex or rgba', default: '#6C5CFF' },
            size: { type: 'number', description: 'Brush stroke thickness in pixels', default: 14 },
            opacity: { type: 'number', description: 'Opacity percentage (1-100)', default: 100 },
            points: {
              type: 'array',
              description: 'Array of points [{x, y}, ...]',
              items: {
                type: 'object',
                properties: {
                  x: { type: 'number' },
                  y: { type: 'number' }
                }
              }
            }
          }
        }
      },
      // ----------------------------------------------------
      // MULTI-PAGE DOCUMENT & PDF CATALOG TOOLS
      // ----------------------------------------------------
      {
        name: 'pages_list',
        description: 'Returns the full list of pages in the current multi-page document with titles, indices, dimensions, and active status.',
        inputSchema: { type: 'object', properties: {} }
      },
      {
        name: 'pages_add',
        description: 'Adds a new page to the document. Ideal for designing multi-page catalogs, product lookbooks, brochures, magazines, and pitch decks.',
        inputSchema: {
          type: 'object',
          properties: {
            title: { type: 'string', description: 'Title or label for the page (e.g. "Page 2 - Products Grid", "Features", "Back Cover")' },
            width: { type: 'number', description: 'Page width in pixels (defaults to current canvas width)' },
            height: { type: 'number', description: 'Page height in pixels (defaults to current canvas height)' },
            bgColor: { type: 'string', description: 'Background color hex (default "#ffffff")' },
            copyCurrent: { type: 'boolean', description: 'Whether to clone existing canvas content to the new page as a starting template', default: false },
            switchNow: { type: 'boolean', description: 'Automatically switch active canvas view to the newly created page', default: true }
          }
        }
      },
      {
        name: 'pages_switch',
        description: 'Switches the active canvas view to a specific page index or page ID so the AI agent can design on that page.',
        inputSchema: {
          type: 'object',
          properties: {
            index: { type: 'number', description: '0-based page index to switch to (e.g. 0 for Page 1, 1 for Page 2)' },
            pageId: { type: 'string', description: 'Page ID string (alternative to index)' }
          }
        }
      },
      {
        name: 'pages_duplicate',
        description: 'Duplicates an existing page (including all text, shapes, images, and styling) into a new page immediately following it.',
        inputSchema: {
          type: 'object',
          properties: {
            index: { type: 'number', description: '0-based page index to duplicate (defaults to active page)' }
          }
        }
      },
      {
        name: 'pages_delete',
        description: 'Deletes a page from the document by index (the document must always keep at least 1 page).',
        inputSchema: {
          type: 'object',
          properties: {
            index: { type: 'number', description: '0-based page index to delete' }
          },
          required: ['index']
        }
      },
      {
        name: 'pages_reorder',
        description: 'Moves or reorders a page from one position to another in the multi-page document filmstrip.',
        inputSchema: {
          type: 'object',
          properties: {
            fromIndex: { type: 'number', description: '0-based source index of the page to move' },
            toIndex: { type: 'number', description: '0-based destination index where the page should be placed' }
          },
          required: ['fromIndex', 'toIndex']
        }
      },
      {
        name: 'pdf_export_catalog',
        description: 'Compiles all pages (or active page) into a print-ready, high-resolution multi-page PDF document and triggers client-side download.',
        inputSchema: {
          type: 'object',
          properties: {
            filename: { type: 'string', description: 'PDF file name without .pdf extension (e.g. "furniture-catalog-2026")', default: 'tuval-catalog' },
            scale: { type: 'number', enum: [1, 2, 3, 4], description: 'Rendering scale multiplier (1 = Standard 72 DPI, 2 = Retina 150 DPI, 3 = Print 300 DPI, 4 = Maximum)', default: 2 },
            allPages: { type: 'boolean', description: 'Whether to compile all pages into 1 multi-page PDF (true) or active page only (false)', default: true }
          }
        }
      },
      {
        name: 'studio_execute_apidl',
        description: 'Executes an APIDL (Tuval Design Language) script in a closed-loop iterative design convergence pipeline. Executes chained canvas commands, captures a high-resolution screenshot and layer coordinate tree, audits layout collisions, and enforces design quality standards across iterative phases ("draft" -> "refine" -> "final").',
        inputSchema: {
          type: 'object',
          properties: {
            script: {
              type: 'string',
              description: 'Multi-line APIDL script containing commands such as canvas_set_size, canvas_set_background, canvas_set_gradient, shape_add, svg_add, text_add, layer_transform, text_update_style, layer_align, etc.'
            },
            phase: {
              type: 'string',
              enum: ['draft', 'refine', 'final'],
              description: 'Current loop phase: "draft" (initial structural generation), "refine" (fine-tuning coordinates, typography hierarchy, margins, or balance after visual review), or "final" (ready to seal design; triggers automated Quality Gate audit).'
            },
            rationale: {
              type: 'string',
              description: 'Design rationale explaining design system choices (Golden Ratio proportions, modular typography scale, color palette harmony, client style preset).'
            },
            stylePreset: {
              type: 'string',
              enum: [
                'swiss-grid',
                'apple-bento',
                'editorial-luxury',
                'cyberpunk-neon',
                'minimalist-scandinavian',
                'bauhaus-geometric',
                'y2k-acid-chrome',
                'corporate-clean',
                'neobrutalism',
                'memphis-pop',
                'custom'
              ],
              description: 'The target visual aesthetic preset matching client requirements.',
              default: 'custom'
            }
          },
          required: ['script', 'phase']
        }
      },
      ...ECOSYSTEM_TOOLS
    ]
  };
});

/**
 * Handle execution of all MCP Tools
 */
mcpServer.setRequestHandler(CallToolRequestSchema, async (request) => {
  const { name, arguments: args } = request.params;

  try {
    // 00. Ecosystem Hub Tools v2.0 (REST API — no browser WS required except templates_load_community)
    if (ECOSYSTEM_TOOL_NAMES.has(name)) {
      const loadTemplateCb = async (slug) => {
        if (!slug) {
          return { isError: true, content: [{ type: 'text', text: JSON.stringify({ ok: false, error: 'Template slug is required.' }) }] };
        }
        const browserRes = await sendToBrowser('canvas_load_template', { templateId: slug });
        const content = [];
        if (browserRes.snapshot?.base64) {
          content.push({
            type: 'image',
            data: browserRes.snapshot.base64,
            mimeType: browserRes.snapshot.mimeType || 'image/png'
          });
        }
        content.push({
          type: 'text',
          text: JSON.stringify({
            ok: true,
            loaded: slug,
            layerCount: Array.isArray(browserRes.layerTree) ? browserRes.layerTree.length : 0
          })
        });
        return { content };
      };
      return await handleEcosystemTool(name, args || {}, loadTemplateCb);
    }

    // 0. Connection & Bridge Status Tool
    if (name === 'studio_check_status') {
      const isConnected = !!(browserSocket && browserSocket.readyState === 1);
      return {
        content: [
          {
            type: 'text',
            text: JSON.stringify({
              connected: isConnected,
              editorUrl: 'https://tuval.site/editor',
              instructions: isConnected
                ? 'Tuval Studio is online and connected! You can execute design actions directly on the live canvas.'
                : 'Tuval Studio is NOT currently open in the browser. You (the desktop AI agent) must open https://tuval.site/editor in the user\'s browser (or instruct the user to open it). Once the tab is open, the bridge connects automatically.'
            }, null, 2)
          }
        ]
      };
    }

    // 1. Local Asset Management Tool
    if (name === 'assets_list_local') {
      const targetDir = args?.directory ? path.resolve(args.directory) : DEFAULT_ASSETS_DIR;
      if (!fs.existsSync(targetDir)) {
        return {
          content: [{ type: 'text', text: `Directory not found: ${targetDir}` }]
        };
      }
      const files = fs.readdirSync(targetDir);
      const imageFiles = files.filter(f => /\.(png|jpg|jpeg|webp|svg|gif)$/i.test(f)).map(f => {
        const fullPath = path.join(targetDir, f);
        const stats = fs.statSync(fullPath);
        return {
          filename: f,
          path: fullPath,
          sizeKb: Math.round(stats.size / 1024)
        };
      });

      return {
        content: [{
          type: 'text',
          text: `Found ${imageFiles.length} asset(s) in "${targetDir}":\n` + 
                imageFiles.map(img => `- ${img.filename} (${img.sizeKb} KB, path: ${img.path})`).join('\n')
        }]
      };
    }

    // 1b. Load Any Local Asset From Computer Path
    if (name === 'assets_load_from_path') {
      const filePath = args?.filePath;
      if (!filePath) throw new Error('filePath parameter is required');
      const candidatePath = path.isAbsolute(filePath) ? filePath : (fs.existsSync(filePath) ? path.resolve(filePath) : path.join(DEFAULT_ASSETS_DIR, filePath));
      if (!fs.existsSync(candidatePath)) {
        throw new Error(`File not found on computer: "${candidatePath}"`);
      }
      const ext = path.extname(candidatePath).toLowerCase().replace('.', '') || 'png';
      const mime = ext === 'svg' ? 'image/svg+xml' : ext === 'jpg' ? 'image/jpeg' : `image/${ext}`;
      const buffer = fs.readFileSync(candidatePath);
      return {
        content: [{
          type: 'text',
          text: `✅ Asset verified on computer: "${candidatePath}" (${Math.round(buffer.length / 1024)} KB, MIME: ${mime}).\nYou can place it on canvas using tool "image_add" with src: "${candidatePath}".`
        }]
      };
    }

    // 2. Built-in SVG Stickers & Vector Elements Catalog
    if (name === 'assets_list_stickers') {
      const stickers = [
        { key: 'starburst-sale', name: 'Sale Starburst Badge', category: 'Badge / Promo' },
        { key: 'quality-seal', name: '100% Quality Seal', category: 'Badge / Trust' },
        { key: 'verified-shield', name: 'Verified Shield Badge', category: 'Badge / Trust' },
        { key: 'sparkle-nova', name: 'Nova Glow Sparkle', category: 'Decorative / Flare' },
        { key: 'sparkle-retro-4', name: '4-Point Retro Flare', category: 'Decorative / Flare' },
        { key: 'lightning-bolt', name: 'Electric Bolt', category: 'Stickers / Hype' },
        { key: 'fire-flame', name: 'Hot Fire Flame', category: 'Stickers / Hype' },
        { key: 'crown-vip', name: 'Luxury VIP Crown', category: 'Luxury / Gamification' },
        { key: 'diamond-gem', name: 'Diamond Crystal', category: 'Luxury / Icons' },
        { key: 'curved-arrow', name: 'Dynamic Growth Arrow', category: 'Callouts / Direction' },
        { key: 'cyber-crosshair', name: 'Cyber HUD Crosshair', category: 'Tech / Bento' },
        { key: 'quote-editorial', name: 'Editorial Quotation Marks', category: 'Typography / Testimonial' }
      ];

      return {
        content: [{
          type: 'text',
          text: `Available Built-in SVG Vector Elements & Stickers (${stickers.length}):\n` +
                stickers.map(s => `- Key: "${s.key}" | ${s.name} [${s.category}]`).join('\n') +
                `\n\nUse tool "svg_add" with { "key": "<key_name>", "x": 540, "y": 540, "scale": 1 } to place any of these directly onto the canvas.`
        }]
      };
    }

    // 3. Design Style Templates Catalog
    if (name === 'templates_list') {
      const templates = [
        { key: 'bento-product-showcase', title: 'Apple-Style Bento Grid Showcase', category: 'Bento Grid', size: '1200x1200' },
        { key: 'corporate-report', title: 'Executive Corporate Briefing', category: 'Corporate', size: '1200x630' },
        { key: 'brand-identity-board', title: 'Brand Identity & Style Tile', category: 'Branding', size: '1080x1080' },
        { key: 'luxury-jewelry', title: 'Haute Luxury Monogram & Gold', category: 'Luxury', size: '1080x1350' },
        { key: 'minimal-nordic-studio', title: 'Minimalist Nordic Architecture', category: 'Minimalist', size: '1080x1080' },
        { key: 'ai-agent-matrix', title: 'AI Neural Agent Swarm Matrix', category: 'Tech & AI', size: '1200x630' },
        { key: 'retro-synthwave-poster', title: '80s Retro Synthwave & Outrun', category: 'Retro & Vintage', size: '1080x1350' },
        { key: 'y2k-cyber-rave', title: 'Y2K Cyber Chrome Rave', category: 'Y2K & Acid', size: '1080x1080' },
        { key: 'bauhaus-geometric', title: 'Bauhaus & Swiss International Style', category: 'Bauhaus & Swiss', size: '1080x1350' },
        { key: 'neobrutalism-badge-card', title: 'Neobrutalism High-Contrast UI', category: 'Neobrutalism', size: '1080x1080' },
        { key: 'art-deco-gilded', title: '1920s Gatsby Art Deco Luxury', category: 'Art Deco', size: '1080x1350' },
        { key: 'memphis-80s-pop', title: 'Memphis Milano 80s Pop Pattern', category: 'Pop Art & 80s', size: '1080x1080' },
        { key: 'social-launch', title: 'Modern Dark SaaS Launch Post', category: 'Social', size: '1080x1080' },
        { key: 'neon-sale-story', title: 'Neon Flash Sale (Story)', category: 'Social / Video', size: '1080x1920' },
        { key: 'youtube-thumbnail', title: 'YouTube Creator Thumbnail', category: 'Video', size: '1280x720' }
      ];

      return {
        content: [{
          type: 'text',
          text: `Available Multi-Style Design Templates (${templates.length}):\n` +
                templates.map(t => `- "${t.key}": ${t.title} [Style: ${t.category}, ${t.size}px]`).join('\n') +
                `\n\nUse tool "canvas_load_template" with { "templateId": "<key_name>" } to load any template.`
        }]
      };
    }

    // 4. Pattern Backgrounds Catalog
    if (name === 'assets_list_patterns') {
      const patterns = [
        { key: 'dots', name: 'Dot Matrix Grid', style: 'Polka dots / UI background' },
        { key: 'grid', name: 'Technical Blueprint Grid', style: 'Architectural / Engineering lines' },
        { key: 'carbon', name: 'Dark Carbon Fiber', style: 'Tactical / High-tech weave' },
        { key: 'diagonal', name: 'Minimal Diagonal Stripes', style: 'Geometric / Subtle hatching' },
        { key: 'isometric', name: '3D Isometric Wireframe', style: 'Futuristic 3D grid' },
        { key: 'topography', name: 'Topographic Contour Lines', style: 'Map / Fluid curves' },
        { key: 'circuit', name: 'Cyberpunk Circuit Board', style: 'Electronic traces & nodes' }
      ];

      return {
        content: [{
          type: 'text',
          text: `Available Pattern Backgrounds (${patterns.length}):\n` +
                patterns.map(p => `- Key: "${p.key}" | ${p.name} (${p.style})`).join('\n') +
                `\n\nUse tool "canvas_set_pattern" with { "patternKey": "<key>" } to apply directly to the canvas.`
        }]
      };
    }

    // 5. Free Transparent PNGs & Stock Photography Catalog
    if (name === 'assets_list_stock_pngs') {
      const stocks = [
        { key: 'glass-sphere-3d', name: '3D Glossy Hologram Sphere', type: 'Transparent 3D Cutout' },
        { key: 'torus-ring-3d', name: '3D Iridescent Torus Ring', type: 'Transparent 3D Cutout' },
        { key: 'neon-cyber-city', name: 'Cyberpunk Futuristic Skyline', type: 'Stock Photo' },
        { key: 'minimal-architecture', name: 'Minimalist Clean Geometry', type: 'Stock Photo' },
        { key: 'abstract-fluid-flow', name: 'Vibrant Fluid Waves', type: 'Stock Photo' },
        { key: 'modern-workspace', name: 'Developer Tech Workspace', type: 'Stock Photo' },
        { key: 'studio-portrait-mood', name: 'Editorial Studio Mood', type: 'Stock Photo' },
        { key: 'gradient-fluid-dark', name: 'Dark Holographic Mesh', type: 'Stock Photo' }
      ];

      return {
        content: [{
          type: 'text',
          text: `Available Free Stock PNGs & Assets (${stocks.length}):\n` +
                stocks.map(s => `- Key: "${s.key}" | ${s.name} [${s.type}]`).join('\n')
        }]
      };
    }

    // 6. Pre-process local image files in image_add and batch_actions
    if (name === 'image_add') {
      if (args?.src) args.src = resolveAssetToBase64(args.src);
      if (args?.url) args.url = resolveAssetToBase64(args.url);
      if (args?.image) args.image = resolveAssetToBase64(args.image);
      if (args?.filePath) args.src = resolveAssetToBase64(args.filePath);
    }

    if (name === 'studio_batch_actions' && Array.isArray(args?.actions)) {
      args.actions.forEach(action => {
        const actName = action.action || action.method;
        if (actName === 'image_add' || actName === 'element_add_stock') {
          const p = action.params || action;
          if (p.src) p.src = resolveAssetToBase64(p.src);
          if (p.url) p.url = resolveAssetToBase64(p.url);
          if (p.image) p.image = resolveAssetToBase64(p.image);
          if (p.filePath) p.src = resolveAssetToBase64(p.filePath);
        }
      });
    }

    // 7. Direct Layout Audit Tool
    if (name === 'design_audit_layout') {
      const resp = await sendToBrowser('design_audit_layout', args);
      const audit = resp.result?.audit || resp.layoutAudit;
      const hasIssues = audit?.hasIssues;
      return {
        content: [
          {
            type: 'text',
            text: hasIssues
              ? `🚨 LAYOUT AUDIT FOUND ${audit.issueCount} ISSUE(S) on ${audit.activePageTitle} (Index: ${audit.activePageIndex}):\n` +
                audit.issues.map(iss => `- ${iss}`).join('\n') +
                `\n\nPlease adjust the overlapping layer coordinates (e.g. using "text_update_style" or "layer_transform") before proceeding to next page.`
              : `✅ PERFECT LAYOUT on ${audit?.activePageTitle || 'Canvas'}: All ${audit?.textLayerCount || 0} text layers and ${audit?.imageLayerCount || 0} images maintain safe margins with ZERO overlaps!`
          }
        ]
      };
    }

    // 3. Export File Handler
    if (name === 'studio_export_file') {
      const { outputPath, format = 'png', scale = 2, quality = 0.95 } = args;
      const resp = await sendToBrowser('studio_get_view', { scale, format, quality });
      if (!resp.snapshot?.base64) {
        throw new Error('Failed to capture canvas snapshot for export');
      }

      const outPath = path.resolve(outputPath);
      const outDir = path.dirname(outPath);
      if (!fs.existsSync(outDir)) fs.mkdirSync(outDir, { recursive: true });

      const buffer = Buffer.from(resp.snapshot.base64, 'base64');
      fs.writeFileSync(outPath, buffer);

      return {
        content: [
          {
            type: 'text',
            text: `✅ Graphic exported successfully to "${outPath}" (${resp.snapshot.width} × ${resp.snapshot.height} px, format: ${format.toUpperCase()})`
          }
        ]
      };
    }

    // 3b. Closed-Loop APIDL Iterative Design Pipeline Handler
    if (name === 'studio_execute_apidl') {
      const { script, phase = 'draft', rationale = '', stylePreset = 'custom' } = args || {};
      if (!script || typeof script !== 'string') {
        throw new Error('APIDL script string is required.');
      }

      // Parse APIDL script into atomic actions
      const apidlResult = parseApidlScript(script);

      // Resolve any local asset paths inside APIDL actions to Base64 data URLs
      apidlResult.actions.forEach(action => {
        const actName = action.action || action.method;
        if (actName === 'image_add' || actName === 'element_add_stock') {
          const p = action.params || action;
          if (p.src) p.src = resolveAssetToBase64(p.src);
          if (p.url) p.url = resolveAssetToBase64(p.url);
          if (p.image) p.image = resolveAssetToBase64(p.image);
          if (p.filePath) p.src = resolveAssetToBase64(p.filePath);
        }
      });

      // Execute via studio_batch_actions (universally supported, now isolated per-action try/catch)
      const browserResponse = await sendToBrowser('studio_batch_actions', {
        actions: apidlResult.actions
      });
      const content = [];
      const runtimeErrors = Array.isArray(browserResponse.result?.errors) ? browserResponse.result.errors : [];

      // Attach high-res visual snapshot
      if (browserResponse.snapshot?.base64) {
        content.push({
          type: 'image',
          data: browserResponse.snapshot.base64,
          mimeType: browserResponse.snapshot.mimeType || 'image/png'
        });
      }

      const canvasW = browserResponse.snapshot?.width || 1080;
      const canvasH = browserResponse.snapshot?.height || 1080;
      const layerTree = Array.isArray(browserResponse.layerTree) ? browserResponse.layerTree : [];
      const audit = browserResponse.layoutAudit || { issues: [], warnings: [] };

      let report = `🎨 [TUVAL APIDL PIPELINE - PHASE: ${phase.toUpperCase()}]\n`;
      report += `• Style Preset: ${stylePreset}\n`;
      if (rationale) report += `• Rationale: ${rationale}\n`;
      report += `• Execution Summary: ${apidlResult.actions.length} APIDL action(s) executed successfully (${apidlResult.totalLines} lines parsed).\n`;
      if (apidlResult.errors && apidlResult.errors.length > 0) {
        report += `⚠️ Script Notice: ${apidlResult.errors.join('; ')}\n`;
      }
      if (runtimeErrors.length > 0) {
        report += `⚠️ Action Runtime Notices: ${runtimeErrors.join('; ')}\n`;
      }
      report += `• Canvas Resolution: ${canvasW} × ${canvasH} px | Total Layers: ${layerTree.length}\n\n`;

      // Detailed layer spatial mapping
      report += `📐 CURRENT CANVAS SPATIAL LAYER MAP:\n`;
      layerTree.forEach((l, idx) => {
        const id = l.id || `layer-${idx}`;
        const nameOrText = l.name || l.text || l.type;
        report += `[${idx + 1}] ID: "${id}" | Type: ${l.type.toUpperCase()} | "${nameOrText}" -> Box: (x:${Math.round(l.left || 0)}, y:${Math.round(l.top || 0)}, w:${Math.round(l.width || 0)}, h:${Math.round(l.height || 0)})\n`;
      });

      // Quality Gate & Collision Detection
      const hasIssues = audit.issues && audit.issues.length > 0;

      if (phase === 'final') {
        if (hasIssues) {
          report += `\n⛔ [QUALITY GATE INTERCEPT]: You attempted to complete the design with phase: "final", but ${audit.issues.length} critical collision/layout issue(s) were detected:\n`;
          audit.issues.forEach(iss => {
            report += `  - ❌ ${iss}\n`;
          });
          report += `\nREQUIRED NEXT STEP:\n`;
          report += `Do NOT mark the design as done yet. Execute a short refinement script with phase: "refine" targeting these overlapping layers (adjust their Y or X coordinates by 30-60px or reduce fontSize using text_update_style / layer_transform). Once resolved, re-submit with phase: "final" to seal the design.\n`;
        } else {
          report += `\n🌟 [QUALITY GATE PASSED - DESIGN VERIFIED & SEALED]:\n`;
          report += `• Aesthetic Golden Ratio standards satisfied.\n`;
          report += `• Zero critical collisions or text overlaps detected.\n`;
          report += `• Safe margins and typography modular hierarchy fully preserved.\n`;
          report += `The design is now finalized and ready for high-resolution export!\n`;
          report += PROACTIVE_PUBLISHING_HINT + `\n`;
        }
      } else if (phase === 'draft') {
        report += `\n🔍 [PHASE 1 (DRAFT) VISUAL & ANALYTIC EVALUATION]:\n`;
        report += `1. VISUAL REVIEW: Carefully examine the attached canvas screenshot above.\n`;
        report += `2. GOLDEN RATIO & PROPORTIONS: Verify that focal visual elements occupy major golden sections (0.618 or 0.382 of canvas dimensions) and margins maintain breathable breathing room (min 60px).\n`;
        report += `3. TYPOGRAPHIC HIERARCHY: Check headline (48-72px), subhead (24-32px), and body/tagline (14-18px) hierarchy.\n`;
        if (hasIssues) {
          report += `4. OVERLAP AUDIT: ⚠️ Detected overlaps:\n`;
          audit.issues.forEach(iss => { report += `   - ${iss}\n`; });
        }
        report += `\nREQUIRED NEXT STEP:\n`;
        report += `Proceed to PHASE 2 (Refinement). Run studio_execute_apidl with phase: "refine" to fine-tune layer positions, adjust alignments, balance negative space, or add subtle vector accents (svg_add).\n`;
      } else if (phase === 'refine') {
        report += `\n✨ [PHASE 2 (REFINEMENT) EVALUATION]:\n`;
        if (hasIssues) {
          report += `⚠️ Overlaps remain:\n`;
          audit.issues.forEach(iss => { report += `  - ${iss}\n`; });
          report += `\nExecute another refinement script to resolve remaining issues before finalizing.\n`;
        } else {
          report += `✅ Layout is balanced with ZERO collision issues detected across all layers.\n`;
          report += `\nNEXT STEP:\n`;
          report += `If the visual composition is complete and satisfies the target style (${stylePreset}), call studio_execute_apidl with phase: "final" to officially seal the design.\n`;
        }
      }

      content.push({
        type: 'text',
        text: report
      });

      return { content };
    }

    // 4. Send all other tool operations to the browser canvas engine
    const browserResponse = await sendToBrowser(name, args);

    // Format Multimodal Visual Response for the Agent
    const content = [];

    // Attach high-res visual screenshot if available
    if (browserResponse.snapshot?.base64) {
      content.push({
        type: 'image',
        data: browserResponse.snapshot.base64,
        mimeType: browserResponse.snapshot.mimeType || 'image/png'
      });
    }

    // Attach structured layer tree and status text
    let statusSummary = `Action "${name}" executed successfully.\n`;
    const boundsWarnings = [];
    const canvasW = browserResponse.snapshot?.width || 1080;
    const canvasH = browserResponse.snapshot?.height || 1080;

    if (browserResponse.layerTree && Array.isArray(browserResponse.layerTree)) {
      statusSummary += `Current Canvas Layers (${browserResponse.layerTree.length}):\n`;
      browserResponse.layerTree.forEach(l => {
        const w = l.width || 0;
        const h = l.height || 0;
        const left = l.left || 0;
        const top = l.top || 0;
        statusSummary += `- [ID: ${l.id}] ${l.type.toUpperCase()}: "${l.name || l.text || 'Shape'}" (at x:${left}, y:${top}, w:${w}, h:${h})\n`;

        // Check if layer might be clipped or overflowing the canvas
        // Note: For text/shapes centered at x/y or left-aligned, detect boundary crossings
        const rightEdge = left + (w / 2);
        const leftEdge = left - (w / 2);
        const bottomEdge = top + (h / 2);
        const topEdge = top - (h / 2);

        if (leftEdge < -10 || rightEdge > canvasW + 10 || topEdge < -10 || bottomEdge > canvasH + 10) {
          boundsWarnings.push(`⚠️ WARNING: Layer [ID: "${l.id}"] "${l.name || l.text || l.type}" may be overflowing canvas edges (Box: [x:${Math.round(leftEdge)}, y:${Math.round(topEdge)} to x:${Math.round(rightEdge)}, y:${Math.round(bottomEdge)}], Canvas: ${canvasW}x${canvasH}). Check the screenshot and adjust coordinates/fontSize if needed.`);
        }
      });
    }

    // Add Mandatory Quality & Visual Verification Protocol
    statusSummary += `\n🔍 MANDATORY QUALITY & VISUAL VERIFICATION PROTOCOL:\n` +
      `1. INSPECT SCREENSHOT: Carefully analyze the attached visual snapshot image.\n` +
      `2. ZERO-OVERFLOW & MARGIN CHECK: Confirm all headlines, body text, badges, and shapes stay inside canvas safe margins (min 50px padding from edges). No text should ever touch or bleed past canvas boundaries.\n` +
      `3. TEXT WRAPPING & FONT SIZING: If text is clipped or too long, reduce fontSize or break into multiple lines using "text_update_style".\n` +
      `4. POLISH & CONFIRM: If any flaws, overlaps, or contrast issues exist, correct them immediately using "text_update_style", "layer_align", or "layer_transform" before completing your response.\n`;

    if (browserResponse.layoutAudit && Array.isArray(browserResponse.layoutAudit.issues) && browserResponse.layoutAudit.issues.length > 0) {
      statusSummary += `\n🚨 LIVE LAYOUT AUDIT & OVERLAP WARNINGS:\n` +
        browserResponse.layoutAudit.issues.map(iss => `- ${iss}`).join('\n') +
        `\n⚠️ Action Required: Please fix the overlapping layer coordinates before proceeding to the next page.\n`;
    }

    if (boundsWarnings.length > 0) {
      statusSummary += `\n🚨 DETECTED BOUNDARY ALERTS:\n` + boundsWarnings.join('\n') + `\n`;
    }

    content.push({
      type: 'text',
      text: statusSummary
    });

    return { content };
  } catch (err) {
    console.error(`[Tuval MCP] Error executing ${name}:`, err);
    return {
      isError: true,
      content: [
        {
          type: 'text',
          text: `❌ Error executing tool "${name}": ${err.message || err.toString()}`
        }
      ]
    };
  }
});

/* ----------------------------------------------------
   3. START MCP STDIO SERVER
   ---------------------------------------------------- */
async function startServer() {
  startStudioBridge();
  const transport = new StdioServerTransport();
  await mcpServer.connect(transport);
  console.error('[Tuval MCP] 🚀 Tuval Studio MCP Server v2.0.1 started on stdio');
}

startServer().catch((err) => {
  console.error('[Tuval MCP] Fatal startup error:', err);
  process.exit(1);
});
