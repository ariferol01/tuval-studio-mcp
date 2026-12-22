/**
 * Tuval Studio MCP v2.0 — 14 Ecosystem Tools (Skills, Elements, Templates, Portfolio, Auth)
 * Enforces ADR-009: Public vs Private visibility (member-only) + hard Lorem Ipsum guard
 * when publishing PUBLIC templates.
 */
import { hubRequest, getHubBaseUrl, getHubToken, setHubSessionToken, loadLocalImageAsDataUri } from './hub-client.js';

export const ECOSYSTEM_TOOLS = [
  {
    name: 'skills_search',
    description: 'Search Tuval Skill Hub (system and community AI graphic design skills). Set include_private=true when authenticated to also see your private skills.',
    inputSchema: {
      type: 'object',
      properties: {
        query: { type: 'string' },
        source: { type: 'string', enum: ['all', 'system', 'user'] },
        category: { type: 'string' },
        tag: { type: 'string' },
        include_private: { type: 'boolean' },
        limit: { type: 'number' }
      }
    }
  },
  {
    name: 'skills_get',
    description: 'Fetch full instructions for a Tuval skill by slug or skill_key (e.g. "tuval/swiss-editorial-poster"). Increments MCP usage analytics.',
    inputSchema: {
      type: 'object',
      properties: { slug_or_key: { type: 'string' } },
      required: ['slug_or_key']
    }
  },
  {
    name: 'skills_list_popular',
    description: 'List top popular studio-grade skills from Tuval Skill Hub ordered by usage.',
    inputSchema: {
      type: 'object',
      properties: { limit: { type: 'number' } }
    }
  },
  {
    name: 'skills_publish',
    description: 'Publish a reusable AI design skill to Tuval Skill Hub as PUBLIC or PRIVATE (requires authenticated TUVAL_API_TOKEN or account_register_email). Ask the user first whether they want public or private!',
    inputSchema: {
      type: 'object',
      properties: {
        title: { type: 'string' },
        summary: { type: 'string' },
        instructions_md: { type: 'string' },
        category: { type: 'string', enum: ['editorial', 'bento', 'branding', 'catalog', 'social', 'svg-craft', 'workflow'] },
        tags: { type: 'array', items: { type: 'string' } },
        license: { type: 'string', enum: ['CC-BY-4.0', 'CC0', 'MIT', 'Tuval-Standard'] },
        visibility: { type: 'string', enum: ['public', 'private'] },
        preview_path_or_base64: { type: 'string', description: 'Local PNG/JPG/WebP path or data:image/... URI' },
        sample_project_json: { type: 'string' }
      },
      required: ['title', 'summary', 'instructions_md', 'preview_path_or_base64']
    }
  },
  {
    name: 'elements_browse_community',
    description: 'Browse XSS-sanitized Community Elements (svg_element, pattern, gradient_palette, template_blueprint). Set include_private=true to include your own private elements.',
    inputSchema: {
      type: 'object',
      properties: {
        asset_type: { type: 'string', enum: ['all', 'svg_element', 'pattern', 'gradient_palette', 'template_blueprint'] },
        query: { type: 'string' },
        category: { type: 'string' },
        include_private: { type: 'boolean' },
        limit: { type: 'number' }
      }
    }
  },
  {
    name: 'elements_publish',
    description: 'Publish a reusable SVG element, pattern, gradient palette, or grid blueprint to Community Elements as PUBLIC or PRIVATE. Always ask the user first before publishing!',
    inputSchema: {
      type: 'object',
      properties: {
        asset_type: { type: 'string', enum: ['svg_element', 'pattern', 'gradient_palette', 'template_blueprint'] },
        title: { type: 'string' },
        description: { type: 'string' },
        category: { type: 'string', enum: ['editorial', 'emblems', 'textures', 'palettes', 'blueprints', 'ui'] },
        tags: { type: 'array', items: { type: 'string' } },
        license: { type: 'string', enum: ['CC0', 'CC-BY-4.0', 'MIT', 'Tuval-Standard'] },
        visibility: { type: 'string', enum: ['public', 'private'] },
        payload_text: { type: 'string', description: 'SVG markup or JSON string for pattern/gradient_palette/template_blueprint' },
        preview_path_or_base64: { type: 'string' }
      },
      required: ['asset_type', 'title', 'payload_text']
    }
  },
  {
    name: 'templates_search',
    description: 'Search single- and multi-page editorial templates by query, source (system/user), category, tag, orientation (portrait/landscape/square), exact size (WxH), or multipage flag.',
    inputSchema: {
      type: 'object',
      properties: {
        query: { type: 'string' },
        source: { type: 'string', enum: ['all', 'system', 'user'] },
        category: { type: 'string' },
        tag: { type: 'string' },
        orientation: { type: 'string', enum: ['portrait', 'landscape', 'square'] },
        size: { type: 'string' },
        multipage: { type: 'boolean' },
        include_private: { type: 'boolean' },
        page: { type: 'number' },
        limit: { type: 'number' }
      }
    }
  },
  {
    name: 'templates_load_community',
    description: 'Load a Tuval template (by slug) directly onto the open browser Studio Editor canvas (supports multi-page spreads).',
    inputSchema: {
      type: 'object',
      properties: { slug: { type: 'string' } },
      required: ['slug']
    }
  },
  {
    name: 'templates_publish',
    description: 'Publish a single- or multi-page template as PUBLIC or PRIVATE. CRITICAL COPYRIGHT & PRIVACY RULE: when visibility="public", you MUST replace all real brand names, client copy, emails, phones, URLs, and copyrighted text with Lorem Ipsum / placeholder copy and pass anonymized_confirmed=true. For private templates, real text is preserved.',
    inputSchema: {
      type: 'object',
      properties: {
        title: { type: 'string' },
        description: { type: 'string', description: 'SEO description (min 20 chars for public templates)' },
        category: { type: 'string', enum: ['editorial', 'bento', 'branding', 'catalog', 'pitch', 'social', 'web'] },
        tags: { type: 'array', items: { type: 'string' } },
        skill_slug: { type: 'string', description: 'Optional companion AI skill slug' },
        visibility: { type: 'string', enum: ['public', 'private'] },
        anonymized_confirmed: { type: 'boolean', description: 'REQUIRED true when visibility="public" after replacing real copy with Lorem Ipsum / placeholders' },
        template_data: { type: 'object', description: 'JSON v2 template with pages[] or layers[]' },
        preview_path_or_base64: { type: 'string' }
      },
      required: ['title', 'description', 'template_data']
    }
  },
  {
    name: 'portfolio_publish',
    description: 'Publish a finished design showcase to the user profile (/@username) as PUBLIC or PRIVATE, with optional remixable project JSON.',
    inputSchema: {
      type: 'object',
      properties: {
        title: { type: 'string' },
        description: { type: 'string' },
        category: { type: 'string' },
        tags: { type: 'array', items: { type: 'string' } },
        visibility: { type: 'string', enum: ['public', 'private'] },
        cover_path_or_base64: { type: 'string' },
        project_json: { type: 'string' },
        skill_slug: { type: 'string' }
      },
      required: ['title', 'cover_path_or_base64']
    }
  },
  {
    name: 'portfolio_list_mine',
    description: 'List the authenticated creator profile portfolio items (public and private).',
    inputSchema: {
      type: 'object',
      properties: { limit: { type: 'number' } }
    }
  },
  {
    name: 'account_status',
    description: 'Check whether this MCP session is authenticated to Tuval Studio (and retrieve handle/profile URL).',
    inputSchema: { type: 'object', properties: {} }
  },
  {
    name: 'account_register_email',
    description: 'Create a new Tuval creator account via email/password and automatically activate its Personal Access Token (tuval_pat_*) for this session.',
    inputSchema: {
      type: 'object',
      properties: {
        email: { type: 'string' },
        password: { type: 'string' },
        name: { type: 'string' },
        username: { type: 'string' }
      },
      required: ['email', 'password', 'name']
    }
  },
  {
    name: 'account_login_link',
    description: 'Get /login, /register, Google OAuth, and /account URLs so you can direct the user to sign in or create a Personal Access Token.',
    inputSchema: { type: 'object', properties: {} }
  }
];

export const ECOSYSTEM_TOOL_NAMES = new Set(ECOSYSTEM_TOOLS.map(t => t.name));

export const PROACTIVE_PUBLISHING_HINT =
  `\n✨ ECOSYSTEM PUBLISHING REMINDER (Ask the user — never auto-publish!):\n` +
  `- If this design turned out sleek/reusable, ask the user whether they'd like to save it as a **Skill** (\`skills_publish\`), **Template** (\`templates_publish\`), **Portfolio showcase** (\`portfolio_publish\`), or publish any custom reusable SVG/pattern/palette to **Community Elements** (\`elements_publish\`).\n` +
  `- Ask whether they prefer **PUBLIC** (discoverable) or **PRIVATE** (member-only; requires account).\n` +
  `- **Copyright/Privacy Rule:** If publishing a **PUBLIC Template**, replace ALL real client/brand names, personal info, emails, phones, and copyrighted text with **Lorem Ipsum / placeholder copy** before calling \`templates_publish\` with \`anonymized_confirmed: true\`. For PRIVATE templates, real copy can stay intact.`;

function okJson(obj) {
  return { content: [{ type: 'text', text: JSON.stringify(obj) }] };
}

function errJson(msg, extra = {}) {
  return { isError: true, content: [{ type: 'text', text: JSON.stringify({ ok: false, error: msg, ...extra }) }] };
}

export async function handleEcosystemTool(name, args = {}, loadTemplateInBrowser = null) {
  try {
    switch (name) {
      case 'skills_search': {
        const res = await hubRequest('GET', '/api/skills', null, {
          q: args.query,
          source: args.source || 'all',
          category: args.category,
          tag: args.tag,
          include_private: args.include_private ? 1 : '',
          limit: args.limit || 20
        });
        return res.ok ? okJson(res.data) : errJson(res.data?.error || 'Failed to search skills');
      }
      case 'skills_get': {
        const key = encodeURIComponent(String(args.slug_or_key || '').trim());
        const res = await hubRequest('GET', `/api/skills/${key}`, null, { track: 'mcp_fetch', client: 'mcp-v2' });
        return res.ok ? okJson(res.data) : errJson(res.data?.error || 'Skill not found');
      }
      case 'skills_list_popular': {
        const res = await hubRequest('GET', '/api/skills', null, { sort: 'popular', limit: args.limit || 12 });
        return res.ok ? okJson(res.data) : errJson(res.data?.error || 'Failed to fetch popular skills');
      }
      case 'skills_publish': {
        if (!getHubToken()) {
          return errJson('Authentication required for publishing skills (especially private). Call account_login_link or account_register_email first.');
        }
        const previewData = loadLocalImageAsDataUri(args.preview_path_or_base64);
        const res = await hubRequest('POST', '/api/skills', {
          title: args.title,
          summary: args.summary,
          instructions_md: args.instructions_md,
          category: args.category || 'editorial',
          tags: args.tags || [],
          license: args.license || 'CC-BY-4.0',
          visibility: args.visibility === 'private' ? 'private' : 'public',
          preview_data: previewData,
          sample_project_json: args.sample_project_json || ''
        });
        return res.ok ? okJson(res.data) : errJson(res.data?.error || 'Failed to publish skill');
      }
      case 'elements_browse_community': {
        const res = await hubRequest('GET', '/api/elements', null, {
          asset_type: args.asset_type || 'all',
          q: args.query,
          category: args.category,
          include_private: args.include_private ? 1 : '',
          limit: args.limit || 24
        });
        return res.ok ? okJson(res.data) : errJson(res.data?.error || 'Failed to browse elements');
      }
      case 'elements_publish': {
        if (!getHubToken()) {
          return errJson('Authentication required for publishing elements. Call account_login_link or account_register_email first.');
        }
        const previewData = args.preview_path_or_base64 ? loadLocalImageAsDataUri(args.preview_path_or_base64) : '';
        const res = await hubRequest('POST', '/api/elements', {
          asset_type: args.asset_type,
          title: args.title,
          description: args.description || '',
          category: args.category || 'editorial',
          tags: args.tags || [],
          license: args.license || 'CC0',
          visibility: args.visibility === 'private' ? 'private' : 'public',
          payload_text: args.payload_text,
          preview_data: previewData
        });
        return res.ok ? okJson(res.data) : errJson(res.data?.error || 'Failed to publish element');
      }
      case 'templates_search': {
        const qObj = {
          q: args.query,
          source: args.source || 'all',
          category: args.category,
          tag: args.tag,
          orientation: args.orientation,
          size: args.size,
          include_private: args.include_private ? 1 : '',
          page: args.page || 1,
          limit: args.limit || 16
        };
        if (typeof args.multipage === 'boolean') qObj.multipage = args.multipage ? 1 : 0;
        const res = await hubRequest('GET', '/api/templates', null, qObj);
        return res.ok ? okJson(res.data) : errJson(res.data?.error || 'Failed to search templates');
      }
      case 'templates_load_community': {
        if (typeof loadTemplateInBrowser !== 'function') {
          return errJson('Browser studio connection is required to load a template onto the canvas.');
        }
        return await loadTemplateInBrowser(String(args.slug || '').trim());
      }
      case 'templates_publish': {
        if (!getHubToken()) {
          return errJson('Authentication required for publishing templates (required for both public and private). Call account_login_link or account_register_email first.');
        }
        const vis = args.visibility === 'private' ? 'private' : 'public';
        if (vis === 'public') {
          if (args.anonymized_confirmed !== true) {
            return errJson(
              'PUBLIC_TEMPLATE_ANONYMIZATION_REQUIRED: Before publishing a PUBLIC template, replace ALL real brand names, client copy, personal names, emails, phone numbers, URLs, and copyrighted text in template_data with Lorem Ipsum / placeholder copy. Then re-call templates_publish with anonymized_confirmed: true. (If you want to keep real text intact, set visibility: "private".)',
              { code: 'ANONYMIZATION_REQUIRED' }
            );
          }
          if (!args.description || String(args.description).trim().length < 20) {
            return errJson('Public templates require an SEO description of at least 20 characters for search visibility.');
          }
        }
        const previewData = args.preview_path_or_base64 ? loadLocalImageAsDataUri(args.preview_path_or_base64) : '';
        const res = await hubRequest('POST', '/api/templates', {
          title: args.title,
          description: args.description || '',
          category: args.category || 'editorial',
          tags: args.tags || [],
          skill_slug: args.skill_slug || '',
          visibility: vis,
          template_data: args.template_data,
          preview_data: previewData
        });
        return res.ok ? okJson(res.data) : errJson(res.data?.error || 'Failed to publish template');
      }
      case 'portfolio_publish': {
        if (!getHubToken()) {
          return errJson('Authentication required for publishing to portfolio. Call account_login_link or account_register_email first.');
        }
        const coverData = loadLocalImageAsDataUri(args.cover_path_or_base64);
        const res = await hubRequest('POST', '/api/portfolio', {
          title: args.title,
          description: args.description || '',
          category: args.category || 'general',
          tags: args.tags || [],
          visibility: args.visibility === 'private' ? 'private' : 'public',
          cover_data: coverData,
          project_json: args.project_json || '',
          skill_slug: args.skill_slug || ''
        });
        return res.ok ? okJson(res.data) : errJson(res.data?.error || 'Failed to publish portfolio design');
      }
      case 'portfolio_list_mine': {
        if (!getHubToken()) {
          return errJson('Authentication required. Call account_login_link or account_register_email first.');
        }
        const res = await hubRequest('GET', '/api/portfolio', null, { scope: 'mine', include_private: 1, limit: args.limit || 24 });
        return res.ok ? okJson(res.data) : errJson(res.data?.error || 'Failed to list portfolio items');
      }
      case 'account_status': {
        const res = await hubRequest('GET', '/api/auth/me');
        if (!res.ok) {
          return okJson({ ok: true, authenticated: false, api_base: getHubBaseUrl(), hint: 'Use account_login_link or account_register_email to connect.' });
        }
        return okJson({ ok: true, authenticated: true, api_base: getHubBaseUrl(), ...res.data });
      }
      case 'account_register_email': {
        const res = await hubRequest('POST', '/api/auth/register', {
          email: args.email,
          password: args.password,
          name: args.name,
          username: args.username || '',
          issue_token: true,
          token_name: 'Tuval MCP v2 Session'
        });
        if (!res.ok) return errJson(res.data?.error || 'Registration failed');
        if (res.data?.token) {
          setHubSessionToken(res.data.token);
        }
        // Do not echo raw token unnecessarily — confirm active session & prefix only
        return okJson({
          ok: true,
          authenticated: true,
          user: res.data?.user,
          token_prefix: res.data?.token_prefix || '',
          note: 'Account created and PAT activated for this MCP session.'
        });
      }
      case 'account_login_link': {
        const res = await hubRequest('GET', '/api/auth/login-url');
        return res.ok ? okJson(res.data) : errJson(res.data?.error || 'Could not fetch login URLs');
      }
      default:
        return errJson(`Unknown ecosystem tool: ${name}`);
    }
  } catch (err) {
    return errJson(err?.message || String(err));
  }
}

