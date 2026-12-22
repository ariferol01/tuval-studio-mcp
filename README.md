# Tuval Studio MCP Server 🎨
### The Graphic Design MCP, AI Design MCP & PDF Generator MCP for AI Agents

[![npm version](https://img.shields.io/npm/v/@ariferol01/tuval-studio-mcp.svg)](https://www.npmjs.com/package/@ariferol01/tuval-studio-mcp)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](https://opensource.org/licenses/MIT)
[![Node.js](https://img.shields.io/badge/Node.js-18+-green.svg)](https://nodejs.org/)
[![Model Context Protocol](https://img.shields.io/badge/MCP-Registry-purple.svg)](https://modelcontextprotocol.io)

**Tuval Studio MCP** is the official **MCP server** for **Tuval Studio** ([tuval.site](https://tuval.site)).

It empowers desktop **AI agents** — including **CodeDL**, **Claude Desktop**, **Cursor**, **Codex**, **Antigravity**, **Windsurf**, **Cline**, **Roo-Code**, and **OpenCode** — with an autonomous, vision-guided design engine for:
- 🎨 **Graphic Design MCP & AI Design MCP:** Automated vector composition, typography, mesh gradients, and smart layout audits.
- 📄 **PDF Generator MCP & Catalog Generator:** Multi-page PDF catalog generation, magazine layouts, brochures, and pitch decks.
- 📊 **Presentation Generator & Slide Decks:** High-resolution multi-page slide creation with synchronized typography and consistent visual branding.
- 📱 **Social Media Design:** 1-click marketing banners, Instagram stories, YouTube thumbnails, and ads with zero text overflow.

> Looking for a **design MCP**, **PDF MCP**, **catalog MCP**, or **graphic design MCP**? Tuval Studio MCP connects your AI agent directly to an interactive, client-side browser canvas with 100% privacy and real-time visual feedback!

---

## 🌟 Core Features

- **⚡ Powered by APIDL Engine ([apidlai.com](https://apidlai.com)):** Breakthrough closed-loop design orchestration developed by [apidlai.com](https://apidlai.com). Converges in 2–3 iterative phases (`draft` -> `refine` -> `final`) with automated Quality Gate audits, slashing token costs by **~92%** and accelerating execution by **10x** compared to traditional single-call MCP tools.
- **🚀 Zero-Cloud & 100% Private:** Operates entirely in your local browser through a high-speed local WebSocket bridge (`ws://127.0.0.1:8765`). Zero account or server storage required.
- **📚 Multi-Page PDF Catalog Engine:** Autonomous creation, management, and export of multi-page magazines, lookbooks, product brochures, and pitch decks with `pdf_export_catalog`.
- **👁️ Multimodal Vision-in-the-Loop:** Every action returns high-res visual snapshots (Base64 PNG) and layer coordinates so AI agents inspect, critique, and perfect their designs visually.
- **🛡️ Zero-Overflow & Boundary Guard:** Built-in validation protocol ensuring all typography, buttons, and badges maintain safe margins (min 50px) with no clipping.
- **✨ Full Graphic Suite:** Multi-layer vector manipulation, custom Google Fonts (Sora, Inter, Playfair, Cinzel, Syne, etc.), mesh gradients, geometric pattern textures, and 1-click AI background removal.
- **💻 Local File Loading:** Load and composite any local photo, asset, or logo from your computer hard drive directly onto the canvas.

---

## ⚡ Quick Setup for AI Agents

Add the configuration below to your AI agent's MCP settings file:

### 1. Claude Desktop (`claude_desktop_config.json`)
```json
{
  "mcpServers": {
    "tuval-studio": {
      "command": "npx",
      "args": ["-y", "@ariferol01/tuval-studio-mcp@latest"]
    }
  }
}
```

### 2. CodeDL, Cursor, Codex, Antigravity, Windsurf, Cline & Roo-Code
```json
{
  "mcpServers": {
    "tuval-studio": {
      "command": "npx",
      "args": ["-y", "@ariferol01/tuval-studio-mcp@latest"]
    }
  }
}
```

> **How it works:** Open [Tuval Studio](https://tuval.site/editor) in your browser tab. When your AI agent executes design commands, it connects instantly to your active canvas tab!

---

## 🛠️ Complete MCP Tool Catalog (55 Tools)

### 1. Document & Multi-Page PDF Engine
| Tool | Description |
| :--- | :--- |
| `pages_list` | Lists all pages in the document with indices, dimensions, and active status. |
| `pages_add` | Creates a new page (blank or cloned template) for catalog & brochure workflows. |
| `pages_switch` | Switches the active canvas viewport to a specific page index or `pageId`. |
| `pages_duplicate` | Clones the current page layout and all layers to maintain visual consistency. |
| `pages_delete` | Deletes a page from the document. |
| `pages_reorder` | Moves / reorders a page from one position to another in the multi-page filmstrip. |
| `pdf_export_catalog` | Compiles all pages (or active page) into a print-ready, high-resolution multi-page PDF document. |

### 2. Canvas, Artboard, History & Templates
| Tool | Description |
| :--- | :--- |
| `studio_check_status` | Checks connection status and instructs agent to open `https://tuval.site/editor`. |
| `canvas_create_new` | Initializes a blank canvas with custom width, height, and background color. |
| `canvas_set_dimensions` | Applies standard dimensions or social presets (`1080x1080`, `1080x1920`, `1280x720`, `1200x630`). |
| `canvas_set_background` | Sets solid background color or alpha transparency (preserves current dimensions). |
| `canvas_set_gradient` | Applies mesh gradients (`cyber`, `sunset`, `emerald`, `space`, `gold`, `candy`, `noir`). |
| `canvas_set_pattern` | Applies geometric textures (`dots`, `grid`, `carbon`, `diagonal`, `isometric`, `topography`, `circuit`). |
| `canvas_load_template` | Loads curated design templates (`bento-product-showcase`, `neon-sale-story`, `social-launch`, `youtube-thumbnail`, etc.). |
| `templates_list` | Lists all 15 built-in templates across categories and dimensions. |
| `canvas_clear` | Clears all objects from the current canvas. |
| `history_undo` / `history_redo` | Steps backward or forward through the 50-step canvas undo/redo history. |

### 3. Typography, Vector Shapes, SVG & Brush
| Tool | Description |
| :--- | :--- |
| `text_add` | Adds text with Google Fonts (`Sora`, `Inter`, `Playfair Display`, `Bebas Neue`, `Cinzel`, `Syne`, etc.). |
| `text_update_style` | Updates font family, font size, color, letter spacing, line height, text align, and content. |
| `shape_add` | Inserts geometric shapes (`rect`, `rrect`, `circle`, `triangle`, `star`, `heart`). |
| `shape_update_style` | Modifies shape fill color (`fillColor`), border stroke (`strokeColor`), corner radius, and opacity. |
| `svg_add` / `sticker_add` | Places custom raw `<svg>` markup or built-in stickers (`starburst-sale`, `quality-seal`, `verified-shield`, etc.). |
| `assets_list_stickers` | Lists curated built-in SVG sticker keys and categories. |
| `assets_list_patterns` | Lists all built-in geometric pattern background keys. |
| `brush_draw` | Draws freehand strokes (`pencil`, `spray`, `circle`, `eraser`) with size, color, opacity, and points. |

### 4. Images, Media, Filters & Local Assets
| Tool | Description |
| :--- | :--- |
| `assets_load_from_path` | Validates a local file path on the user's computer, reports size & MIME type for `image_add`. |
| `assets_list_local` | Scans and lists local images and logos available in the workspace assets directory. |
| `assets_list_stock_pngs` | Lists curated royalty-free transparent PNG cutouts and stock photography keys. |
| `elements_search` | Searches built-in SVG vector elements and live Openverse stock photos. |
| `element_add_stock` | Inserts a free stock image onto the canvas by URL with `scaleToWidth` support. |
| `image_add` | Inserts an image from URL, local file path, or Base64 (supports `{ isBackground: true }`). |
| `image_crop` | Crops images by bounding box coordinates or aspect ratio. |
| `image_remove_bg_auto` | 1-click client-side edge-analysis background remover. |
| `image_remove_bg_magic` | Magic wand background extraction with configurable color tolerance & feather. |
| `filter_apply_preset` | Applies color grading (`Warm Film`, `Cyberpunk`, `Moody Noir`, `Vintage 70s`, `Pastel Soft`, `Vivid HDR`, `Film Grain`, `Normal`). |
| `filter_adjust_values` | Fine-tunes brightness, contrast, saturation, hue, blur, noise, sepia, and grayscale sliders. |

### 5. Layer Management, APIDL Pipeline, Layout Audit & Export
| Tool | Description |
| :--- | :--- |
| `layers_get_all` | Returns the active canvas layer tree with IDs, types, and bounding boxes. |
| `layer_reorder` | Moves layers in stack (`bring_to_front`, `send_to_back`, `bring_forward`, `send_backward`). |
| `layer_align` | Aligns layers to canvas center, left, right, top, or bottom. |
| `layer_transform` | Adjusts position, rotation angle, flip X/Y, opacity, and blend modes. |
| `layer_set_state` | Toggles layer visibility, lock state, or renames the layer. |
| `layer_set_gradient` | Applies a linear gradient fill to an existing text or shape layer. |
| `layer_set_shadow` | Adds or clears drop shadow (`soft`, `float`, `glow`, `none` or custom blur/offset/color). |
| `layer_duplicate` / `layer_delete` | Duplicates or removes specific layers. |
| `design_audit_layout` | Automated safe-margin and text-overlap collision audit. |
| `studio_get_view` | Captures high-res canvas snapshot (PNG/JPEG/WebP/SVG) & layer tree for visual AI audit. |
| `studio_batch_actions` | Executes sequential multi-step commands in one round-trip with per-action error isolation. |
| `studio_execute_apidl` | **Iterative Closed-Loop APIDL Pipeline**: Executes APIDL scripts, resolves local assets, returns multimodal visual state + collision audit, enforces Golden Ratio standards, and converges in 2–3 phases (`draft` → `refine` → `final`). |
| `studio_export_file` | Exports the active canvas directly to a local file (`png`, `jpeg`, `webp`, `svg`). |
| `project_set_title` | Renames the design project. |
| `project_save_local` | Saves the current project state to browser IndexedDB storage. |
| `project_export_download` | Triggers browser download for PNG, JPG, SVG, or project JSON. |

### 6. Ecosystem Tools v2.0 (Skills, Community Elements, Templates, Portfolio & Auth)
| Tool | Description |
| :--- | :--- |
| `skills_search` | Searches system & community AI graphic design skills (supports `include_private: true` when authenticated). |
| `skills_get` | Loads full Markdown instructions for a skill by slug or `skill_key` and tracks MCP usage analytics. |
| `skills_list_popular` | Lists top editorial-grade skills ordered by usage. |
| `skills_publish` | Publishes a reusable skill as `public` or `private` (requires account/PAT; ask user first). |
| `elements_browse_community` | Browses XSS-sanitized SVG elements, patterns, gradient palettes, and blueprints. |
| `elements_publish` | Publishes a reusable element as `public` or `private` (requires account/PAT). |
| `templates_search` | Searches single- and multi-page templates by source, category, tag, orientation, exact size (`WxH`), and multipage flag. |
| `templates_load_community` | Loads a community/system template by slug directly onto the open browser canvas. |
| `templates_publish` | Publishes a template as `public` or `private`. **PUBLIC templates require Lorem Ipsum / anonymized placeholder copy (`anonymized_confirmed: true`) and a 20+ char SEO description.** |
| `portfolio_publish` / `portfolio_list_mine` | Publishes or lists your portfolio designs (public or private). |
| `account_status` / `account_register_email` / `account_login_link` | Checks auth status, creates an email account + PAT, or gets `/login` & `/account` URLs. |

---

## 🎯 Example Prompts for AI Agents (CodeDL, Claude, Cursor, Codex, Antigravity)

### 1. Multi-Page Product Catalog & PDF Generation
> *"Use Tuval Studio MCP to create a 4-page modern Scandinavian furniture catalog. Design an editorial cover on Page 1, a product grid with pricing on Pages 2 and 3, and contact/order details on Page 4. Inspect each page with vision audit for safe margins and export the final multi-page PDF."*

### 2. Social Media Design & Banner Generation
> *"Design a high-contrast Cyberpunk social media ad banner (1080x1080) for a product launch. Apply dark gradient backgrounds, bold typography, neon callout badges, and verify with design_audit_layout that no text overflows boundaries."*

### 3. Presentation Generator & Pitch Decks
> *"Build a 5-slide pitch deck presentation in Tuval Studio. Maintain brand colors, modern typography hierarchy, clean card layouts, and export the entire deck as a print-ready PDF."*

---

## 🔍 Tags & Keywords
`Tuval Studio MCP` · `MCP server` · `graphic design MCP` · `AI design MCP` · `PDF generator MCP` · `PDF MCP` · `design MCP` · `catalog MCP` · `catalog generator` · `presentation generator` · `social media design` · `AI agents` · `CodeDL` · `Claude` · `Cursor` · `Codex` · `Antigravity`

---

## 📄 License

MIT © [Tuval Studio](https://tuval.site)
