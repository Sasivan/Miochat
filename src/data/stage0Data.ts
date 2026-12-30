import foundationMd from '../../docs/architecture/FOUNDATION.md?raw';
import reuseMatrixMd from '../../docs/architecture/REUSE_MATRIX.md?raw';
import providerContractMd from '../../docs/architecture/PROVIDER_CONTRACT.md?raw';
import securityModelMd from '../../docs/architecture/SECURITY_MODEL.md?raw';
import costModelMd from '../../docs/architecture/COST_MODEL.md?raw';
import stage0ReportMd from '../../docs/stages/STAGE_0_REPORT.md?raw';
import stageRoadmapMd from '../../docs/stages/STAGE_ROADMAP.md?raw';
import repoInitMd from '../../docs/setup/REPO_INITIALIZATION.md?raw';
import thirdPartyNoticesMd from '../../THIRD_PARTY_NOTICES.md?raw';
import licenseText from '../../LICENSE?raw';

export interface RepoEvaluation {
  id: string;
  name: string;
  url: string;
  category: 'foundation' | 'reference' | 'tool' | 'gateway' | 'competing-app';
  release: string;
  commit: string;
  pushedAt: string;
  stars: number;
  license: string;
  licenseNote: string;
  stack: string;
  decision: 'Adopt' | 'Reuse Existing' | 'Concept Only' | 'Defer' | 'Reject';
  targetStage: string;
  rationale: string;
}

export const PINNED_UPSTREAM = {
  repo: 'libre-webui/libre-webui',
  url: 'https://github.com/libre-webui/libre-webui',
  release: 'v0.47.0',
  publishedDate: '2026-12-22',
  commitShort: '686b7ee98f18',
  commitFull: '686b7ee98f1830c1c61d3c714f832732411e38b5',
  license: 'Apache-2.0',
  inspectedDate: '2026-12-28',
  pluginsCount: 24,
  routesCount: 42,
  pagesCount: 19,
};

export const STAGE_GATES = [
  {
    id: 'S0A',
    title: 'Foundation & Repository Research',
    status: 'PASS' as const,
    summary:
      'All 8 ecosystem repositories and Sasivan/Mioai inspected live via GitHub API and raw source manifests.',
    evidence: 'Exact tags, commits, licenses, plugins/gemini.json, and Mioai router exports verified.',
  },
  {
    id: 'S0B',
    title: 'Architecture & Technology Decisions',
    status: 'PASS' as const,
    summary:
      'Five-boundary architecture, internal contracts, security threat matrix, and ₹0-first cost model finalized.',
    evidence: 'Zero duplicate chat apps, zero extra mandatory LLM providers, clean extension points defined.',
  },
  {
    id: 'S0C',
    title: 'Repository Initialization & Startup Test',
    status: 'PARTIAL' as const,
    summary:
      'Real npm ci (961 pkgs), full frontend+backend build, Admin onboarding, closed signup, SQLite AES-256-GCM restart persistence, and socket-free Compose passed.',
    evidence:
      'Browser UI screenshots (no browser binary), docker compose up (Docker not installed), and live Gemini call (untested without quota auth) remain open.',
  },
];

export const REPO_EVALUATIONS: RepoEvaluation[] = [
  {
    id: 'libre-webui',
    name: 'libre-webui/libre-webui',
    url: 'https://github.com/libre-webui/libre-webui',
    category: 'foundation',
    release: 'v0.47.0',
    commit: '686b7ee98f18',
    pushedAt: '2026-12-28',
    stars: 125,
    license: 'Apache-2.0',
    licenseNote: 'Permissive, no CLA, zero built-in telemetry.',
    stack: 'TypeScript (React + Express + SQLite/PG)',
    decision: 'Adopt',
    targetStage: 'Stage 0',
    rationale:
      'Primary application foundation. Ships native gemini.json plugin, MCP SDK, Strands harness, artifacts, RBAC, and isolated Work containers.',
  },
  {
    id: 'mioai',
    name: 'Sasivan/Mioai (FusionRelay)',
    url: 'https://github.com/Sasivan/Mioai',
    category: 'reference',
    release: 'main',
    commit: 'c4de099419b8',
    pushedAt: '2026-12-26',
    stars: 0,
    license: 'Missing (404)',
    licenseNote: 'No LICENSE file found. Zero verbatim code copied.',
    stack: 'JavaScript ESM (Node >=20)',
    decision: 'Concept Only',
    targetStage: 'Stages 1–3',
    rationale:
      'Reference for continuous round-robin key rotation, cooldowns, failover hierarchy, fusion panel concepts, NVIDIA NIM endpoint preset, and heuristic task ratings.',
  },
  {
    id: 'mcp-sdk',
    name: 'modelcontextprotocol/typescript-sdk',
    url: 'https://github.com/modelcontextprotocol/typescript-sdk',
    category: 'tool',
    release: 'v2.6.0',
    commit: '09a097deb995',
    pushedAt: '2026-12-24',
    stars: 14015,
    license: 'Apache-2.0 / MIT',
    licenseNote: 'Transitioning from MIT to Apache-2.0; docs CC-BY-4.0.',
    stack: 'TypeScript',
    decision: 'Reuse Existing',
    targetStage: 'Stage 5',
    rationale:
      'Already declared in Libre WebUI backend/package.json (@modelcontextprotocol/sdk & client). No separate installation required.',
  },
  {
    id: 'monaco',
    name: 'microsoft/monaco-editor',
    url: 'https://github.com/microsoft/monaco-editor',
    category: 'tool',
    release: 'v0.58.0',
    commit: '0418f2436ebd',
    pushedAt: '2026-12-28',
    stars: 47096,
    license: 'MIT',
    licenseNote: 'Permissive MIT license.',
    stack: 'TypeScript / JS',
    decision: 'Defer',
    targetStage: 'Stage 4',
    rationale:
      'Not bundled in v0.47.0 (uses react-syntax-highlighter + refractor). Lazy-load in Canvas enhancement stage to avoid bloating Stage 0.',
  },
  {
    id: 'playwright',
    name: 'microsoft/playwright',
    url: 'https://github.com/microsoft/playwright',
    category: 'tool',
    release: 'v1.66.1',
    commit: '854ed017757d',
    pushedAt: '2026-12-28',
    stars: 103699,
    license: 'Apache-2.0',
    licenseNote: 'Permissive Apache-2.0 license.',
    stack: 'TypeScript / Node + Browsers',
    decision: 'Reuse Existing',
    targetStage: 'Stage 4',
    rationale:
      'Already declared in Libre WebUI frontend/package.json (@playwright/test ^1.66.1) with 86 E2E specs in frontend/e2e/. Zero new install needed.',
  },
  {
    id: 'promptfoo',
    name: 'promptfoo/promptfoo',
    url: 'https://github.com/promptfoo/promptfoo',
    category: 'tool',
    release: '0.128.0',
    commit: '15b41af8dd50',
    pushedAt: '2026-12-28',
    stars: 28950,
    license: 'MIT',
    licenseNote: 'Permissive MIT license.',
    stack: 'TypeScript / Node CLI',
    decision: 'Defer',
    targetStage: 'Stage 3',
    rationale:
      'Complements Libre WebUI’s existing routes/evaluations.ts for structured model benchmark harnesses as an optional CLI tool.',
  },
  {
    id: 'litellm',
    name: 'BerriAI/litellm',
    url: 'https://github.com/BerriAI/litellm',
    category: 'gateway',
    release: 'v1.115.1',
    commit: '5b900033d152',
    pushedAt: '2026-12-28',
    stars: 66291,
    license: 'MIT / Commercial',
    licenseNote: 'Core is MIT; litellm/enterprise/ uses a commercial license.',
    stack: 'Python + Rust hot-path',
    decision: 'Reject',
    targetStage: 'Avoided',
    rationale:
      'Adds Python/Rust runtime footprint and duplicates Libre WebUI’s native JSON plugin gateway. Unnecessary for Gemini + NVIDIA.',
  },
  {
    id: 'librechat',
    name: 'danny-avila/LibreChat',
    url: 'https://github.com/danny-avila/LibreChat',
    category: 'competing-app',
    release: 'v0.8.9',
    commit: '991b5a5fd23f',
    pushedAt: '2026-12-27',
    stars: 48688,
    license: 'MIT',
    licenseNote: 'Permissive MIT license.',
    stack: 'TypeScript (Node + MongoDB)',
    decision: 'Reject',
    targetStage: 'Avoided',
    rationale:
      'Complete competing AI chat application requiring MongoDB. Installing alongside Libre WebUI violates single-foundation discipline.',
  },
  {
    id: 'open-webui',
    name: 'open-webui/open-webui',
    url: 'https://github.com/open-webui/open-webui',
    category: 'competing-app',
    release: 'v0.14.3',
    commit: '8f8ff29b4c6e',
    pushedAt: '2026-12-28',
    stars: 162338,
    license: 'Open WebUI License',
    licenseNote: 'Modified BSD-3 with branding-preservation clause above 50 users.',
    stack: 'Python + Svelte',
    decision: 'Reject',
    targetStage: 'Avoided',
    rationale:
      'Complete competing AI chat application with custom branding/white-label restrictions above 50 users unless paying for Enterprise.',
  },
];

export const ARCHITECTURE_BOUNDARIES = [
  {
    id: 'A',
    title: 'Application Foundation',
    ownership: 'Preserved (Libre WebUI v0.47.0)',
    items: [
      'Sidebar, navigation, themes, i18n, and responsive layout',
      'Conversation history, composer, attachments, and model picker',
      'Artifact rendering panels (Mermaid, KaTeX, Three, D3, Plotly, Recharts)',
      '18 frontend pages including Chat, Work, Strands, Evaluations, and System',
    ],
  },
  {
    id: 'B',
    title: 'Provider Integration',
    ownership: 'Existing + Stage 1–2 Extensions',
    items: [
      'Native Google Gemini plugin (existing plugins/gemini.json, x-goog-api-key)',
      'NVIDIA NIM plugin (Stage 1: plugins/nvidia.json, OpenAI-compatible)',
      'Generic OpenAI-compatible adapter (existing api_mode: chat_completions)',
      'Isolated key-pool rotation & cooldown failover (Stage 2, FusionRelay concepts)',
    ],
  },
  {
    id: 'C',
    title: 'Model Intelligence',
    ownership: 'Extends Existing Backend Routes',
    items: [
      'Capability registry extending pluginCapabilityRegistryService.ts',
      'Decision routing extending routes/decisions.ts (gemini-decision-1)',
      'Task-focus rating metadata (heuristic seed → measured calibration)',
      'Benchmark evaluations extending routes/evaluations.ts (+ optional Promptfoo)',
    ],
  },
  {
    id: 'D',
    title: 'Workspace & Tools',
    ownership: 'Reused + Deferred Enhancements',
    items: [
      'Hybrid RAG (BM25 + vector search ranked in memory, encrypted at rest)',
      'MCP tool ecosystem (bundled @modelcontextprotocol/sdk & client)',
      'Embedded Strands agent harness with human-in-the-loop approvals',
      'Work terminal (@xterm/xterm) & screen (@novnc/novnc); Monaco deferred to Stage 4',
    ],
  },
  {
    id: 'E',
    title: 'Infrastructure & Security',
    ownership: '₹0-First Local Default',
    items: [
      'Local SQLite persistence (better-sqlite3) in DATA_DIR=./data',
      'Optional scale path: self-hosted PostgreSQL, Redis, and S3-compatible blobs',
      'AES-256-GCM encryption at rest & HttpOnly JWT sessions (no browser API keys)',
      'No default Docker socket mount; socket-proxy documented if Work enabled',
    ],
  },
];

export const CONTRACT_SPECS = [
  {
    id: 'gemini-plugin',
    label: 'Upstream Gemini Plugin',
    source: 'plugins/gemini.json (verified in v0.47.0)',
    code: `{
  "id": "gemini",
  "name": "Google Gemini",
  "type": "completion",
  "endpoint": "https://generativelanguage.googleapis.com/v1beta/models/{model}:generateContent",
  "auth": {
    "header": "x-goog-api-key",
    "prefix": "",
    "key_env": "GEMINI_API_KEY"
  },
  "model_map": ["gemini-2.5-flash", "gemini-2.5-pro", "gemini-flash-latest", "..."],
  "capabilities": {
    "decision": {
      "endpoint": "https://generativelanguage.googleapis.com/v1beta/decisions",
      "model_map": ["gemini-decision-1"],
      "config": { "api": "gemini" }
    }
  }
}`,
  },
  {
    id: 'provider-adapter',
    label: 'Provider Adapter',
    source: 'Target contract for Stages 1–2',
    code: `export type ProviderProtocol = 'gemini-native' | 'openai-compatible';

export interface ProviderCredentialSlot {
  id: string;                 // Opaque ID only — never raw secret
  providerId: string;         // 'gemini' | 'nvidia' | custom
  label: string;
  status: 'active' | 'cooldown' | 'disabled';
  cooldownUntil?: string;     // ISO-8601
  lastErrorCode?: number;     // 429 | 401 | 403 | 5xx
  consecutiveFailures: number;
}

export interface ProviderAdapter {
  readonly id: string;
  readonly protocol: ProviderProtocol;
  discoverModels(signal?: AbortSignal): Promise<ModelCapabilityRecord[]>;
  chat(req: InternalChatRequest, slot: ProviderCredentialSlot, signal?: AbortSignal): Promise<InternalChatResponse>;
  streamChat(req: InternalChatRequest, slot: ProviderCredentialSlot, signal?: AbortSignal): AsyncIterable<InternalChatChunk>;
  checkHealth(slot: ProviderCredentialSlot, signal?: AbortSignal): Promise<{ ok: boolean; latencyMs?: number; errorCode?: number }>;
}`,
  },
  {
    id: 'capability',
    label: 'Capability Schema',
    source: 'Extends pluginCapabilityRegistryService.ts',
    code: `export type ModelModality =
  | 'text' | 'vision' | 'audio-in' | 'audio-out'
  | 'image-gen' | 'embedding' | 'decision';

export interface ModelCapabilityRecord {
  id: string;                   // "\${providerId}:\${remoteModelId}"
  providerId: string;
  remoteModelId: string;
  displayName: string;
  family?: string;              // 'gemini' | 'gemma' | 'nemotron' | 'llama'
  modalities: ModelModality[];
  supportsStreaming: boolean;
  supportsToolCalls: boolean;
  supportsReasoning: boolean;
  contextWindowTokens?: number;
  costTier: 'free-quota' | 'local' | 'metered';
  scoreSource: 'upstream' | 'heuristic' | 'measured';
}`,
  },
  {
    id: 'chat',
    label: 'Chat Contract',
    source: 'Aligned with /api/chat and /v1/chat/completions',
    code: `export type RoutingStrategy =
  | 'explicit' | 'auto' | 'decision' | 'balanced'
  | 'smartest' | 'fastest' | 'reliable' | 'priority' | 'round-robin';

export interface InternalChatRequest {
  conversationId: string;
  userId: string;
  messages: Array<{
    role: 'system' | 'user' | 'assistant' | 'tool';
    content: string | Array<{ type: 'text'; text: string } | { type: 'attachment_ref'; attachmentId: string }>;
    toolCallId?: string;
  }>;
  model?: string;               // Required when strategy === 'explicit'
  strategy?: RoutingStrategy;
  stream: boolean;
  tools?: ToolDefinition[];
  metadata?: { allowFallback?: boolean; maxFallbackAttempts?: number };
}`,
  },
  {
    id: 'tools',
    label: 'Tool & Approval',
    source: 'Aligned with toolGatewayService.ts & MCP SDK',
    code: `export type ToolRiskLevel = 'read-only' | 'workspace-write' | 'shell-exec' | 'network-egress';

export interface ToolDefinition {
  name: string;
  source: 'native' | 'plugin' | 'openapi' | 'mcp';
  description: string;
  inputSchema: Record<string, unknown>;
  riskLevel: ToolRiskLevel;
  requiresApproval: boolean;    // True by default for write/shell/network
}

export interface ToolCallResult {
  callId: string;
  status: 'completed' | 'denied' | 'timeout' | 'error';
  output?: unknown;
  errorMessage?: string;        // Sanitized; zero secrets or host paths
  durationMs: number;
}`,
  },
  {
    id: 'artifact',
    label: 'Attachment & Artifact',
    source: 'Aligned with routes/artifacts.ts & uploads',
    code: `export interface AttachmentRecord {
  id: string;
  userId: string;
  conversationId: string;
  originalName: string;         // Sanitized via sanitize-filename
  mimeType: string;
  sizeBytes: number;
  sha256: string;
  storageKey: string;           // DATA_DIR path or optional S3 key
  encryptedAtRest: boolean;     // AES-256-GCM
  indexingStatus: 'none' | 'pending' | 'indexed' | 'failed';
}

export interface ArtifactRecord {
  id: string;
  title: string;
  kind: 'code' | 'markdown' | 'html' | 'svg' | 'mermaid' | 'chart' | 'data';
  version: number;
  previewSandbox: 'iframe-sandbox' | 'static' | 'none';
}`,
  },
];

export const SECURITY_CONTROLS = [
  {
    threat: 'API key exposure in browser bundle',
    protection: 'Server-side pluginCredentialsService.ts injects x-goog-api-key / Bearer headers.',
    stage0Status: 'Verified in docs & upstream code',
  },
  {
    threat: 'Host compromise via Docker socket',
    protection: 'Upstream docker-compose.dev.yml mounts /var/run/docker.sock by default — remove mount unless enabling Work.',
    stage0Status: 'Verified in docker-compose.dev.yml & socket-proxy.yml',
  },
  {
    threat: 'Weak or leaked JWT_SECRET',
    protection: 'Upstream server refuses boot with short or example secrets; ≥32 random bytes required.',
    stage0Status: 'Verified in backend/.env.example',
  },
  {
    threat: 'Unrestricted agent / shell execution',
    protection: 'All write/shell/network tools pause for human approval via toolApprovalService.ts.',
    stage0Status: 'Enforced in contract',
  },
  {
    threat: 'SSRF via custom endpoints / web fetch',
    protection: 'ipaddr.js + workEgressProxy.ts block private network egress by default.',
    stage0Status: 'Verified in upstream dependency & service list',
  },
  {
    threat: 'Secrets committed to Git',
    protection: 'Only placeholder .env.example committed; .env, .env.production, and data/ ignored.',
    stage0Status: 'Checked',
  },
];

export const COST_ITEMS = [
  { item: 'Libre WebUI v0.47.0 Foundation', license: 'Apache-2.0', monthlySoftwareCost: '₹0', notes: 'Self-hosted, no telemetry, no enterprise key wall.' },
  { item: 'SQLite Persistence (better-sqlite3)', license: 'MIT', monthlySoftwareCost: '₹0', notes: 'Local DATA_DIR=./data; avoids managed DB SaaS.' },
  { item: 'MCP SDK + Strands Harness', license: 'Apache-2.0 / MIT', monthlySoftwareCost: '₹0', notes: 'Already bundled in upstream backend.' },
  { item: 'Google Gemini Credentials', license: 'Existing Access', monthlySoftwareCost: '₹0 extra', notes: 'Uses existing GEMINI_API_KEY; 0 calls made in Stage 0.' },
  { item: 'NVIDIA NIM Credentials (Stage 1)', license: 'Existing Access', monthlySoftwareCost: '₹0 extra', notes: 'Uses existing NVIDIA_API_KEY; OpenAI-compatible.' },
  { item: 'Cloud Hosting / VPS (Optional Later)', license: 'Infrastructure', monthlySoftwareCost: 'Paid if used', notes: 'Not assumed free; local workstation is Stage 0 default.' },
];

export const DELIVERABLE_DOCS = [
  { id: 'foundation', title: 'FOUNDATION.md', path: 'docs/architecture/FOUNDATION.md', group: 'Architecture', content: foundationMd },
  { id: 'reuse', title: 'REUSE_MATRIX.md', path: 'docs/architecture/REUSE_MATRIX.md', group: 'Architecture', content: reuseMatrixMd },
  { id: 'contract', title: 'PROVIDER_CONTRACT.md', path: 'docs/architecture/PROVIDER_CONTRACT.md', group: 'Architecture', content: providerContractMd },
  { id: 'security', title: 'SECURITY_MODEL.md', path: 'docs/architecture/SECURITY_MODEL.md', group: 'Architecture', content: securityModelMd },
  { id: 'cost', title: 'COST_MODEL.md', path: 'docs/architecture/COST_MODEL.md', group: 'Architecture', content: costModelMd },
  { id: 'report', title: 'STAGE_0_REPORT.md', path: 'docs/stages/STAGE_0_REPORT.md', group: 'Stage Records', content: stage0ReportMd },
  { id: 'roadmap', title: 'STAGE_ROADMAP.md', path: 'docs/stages/STAGE_ROADMAP.md', group: 'Stage Records', content: stageRoadmapMd },
  { id: 'init', title: 'REPO_INITIALIZATION.md', path: 'docs/setup/REPO_INITIALIZATION.md', group: 'Setup & Legal', content: repoInitMd },
  { id: 'notices', title: 'THIRD_PARTY_NOTICES.md', path: 'THIRD_PARTY_NOTICES.md', group: 'Setup & Legal', content: thirdPartyNoticesMd },
  { id: 'license', title: 'LICENSE (Apache 2.0)', path: 'LICENSE', group: 'Setup & Legal', content: licenseText },
];

export const SETUP_CHECKLIST = [
  { id: 'pin', label: 'Clone Libre WebUI and checkout commit 686b7ee98f1830c1c61d3c714f832732411e38b5 (v0.47.0)', verifiedInContainer: true },
  { id: 'remote', label: 'Rename origin to upstream and add your new workspace repository as origin', verifiedInContainer: true },
  { id: 'branch', label: 'Create dev branch from pinned main baseline without touching Sasivan/Mioai', verifiedInContainer: true },
  { id: 'install', label: 'Run actual npm ci (961 pkgs, native better-sqlite3 rebuild EXIT:0, 0 lockfile edits)', verifiedInContainer: true },
  { id: 'build', label: 'Run full frontend (Vite 4.87s) + backend (tsc EXIT:0) build with zero secret leaks', verifiedInContainer: true },
  { id: 'admin', label: 'Verify first-user Admin signup (200) and closed subsequent signup (403) via backend API', verifiedInContainer: true },
  { id: 'persist', label: 'Verify conversation persists encrypted in SQLite data.sqlite across full SIGTERM restart', verifiedInContainer: true },
  { id: 'socket', label: 'Remove default /var/run/docker.sock mount (saved docs/setup/docker-compose.dev.no-socket.yml)', verifiedInContainer: true },
  { id: 'browser-ui', label: 'Browser UI click-through, responsive screenshots & HttpOnly cookie check (no browser in sandbox)', verifiedInContainer: false },
  { id: 'docker-up', label: 'Run docker compose -f docs/setup/docker-compose.dev.no-socket.yml up (Docker CLI not installed)', verifiedInContainer: false },
  { id: 'gemini-live', label: 'Optional minimal Gemini chat call (NOT TESTED — awaiting quota confirmation & authorization)', verifiedInContainer: false },
  { id: 'license-check', label: 'Preserve verbatim Apache-2.0 LICENSE and THIRD_PARTY_NOTICES.md', verifiedInContainer: true },
];

export const ROADMAP_STAGES = [
  {
    stage: 'Stage 0',
    title: 'Foundation, Research & Initialization',
    state: 'Current · Stop Gate',
    summary: 'Pin Libre WebUI v0.47.0, audit 8 repos + Mioai, define contracts, security, cost model, and setup runbook.',
  },
  {
    stage: 'Stage 1',
    title: 'Core Providers (Gemini & NVIDIA NIM)',
    state: 'Pending Approval',
    summary: 'Verify native plugins/gemini.json and add plugins/nvidia.json (OpenAI-compatible) with minimal branding config.',
  },
  {
    stage: 'Stage 2',
    title: 'Multi-Key Pool & Failover Gateway',
    state: 'Planned',
    summary: 'Persisted round-robin key rotation, cooldowns on 429/401/403/5xx, and bounded failover in backend/src/services/gateway/.',
  },
  {
    stage: 'Stage 3',
    title: 'Model Intelligence & Evaluations',
    state: 'Planned',
    summary: 'Capability registry, decision routing via gemini-decision-1, optional Promptfoo CLI benchmarks, opt-in Fusion.',
  },
  {
    stage: 'Stage 4',
    title: 'Enhanced Canvas & Sandboxed Workspace',
    state: 'Planned',
    summary: 'Lazy-loaded monaco-editor (MIT), hardened iframe artifact sandboxes, and Playwright E2E regression tests.',
  },
  {
    stage: 'Stage 5',
    title: 'Custom Agents, MCP Workflows & Skills',
    state: 'Planned',
    summary: 'Extend bundled @strands-agents/sdk and @modelcontextprotocol/sdk with strict human-in-the-loop approvals.',
  },
  {
    stage: 'Stage 6',
    title: 'Production Hardening & Backup Drills',
    state: 'Planned',
    summary: 'HTTPS reverse proxy, recovery:check/backup drills, and optional self-hosted PostgreSQL/Redis/S3 scaling guide.',
  },
];
