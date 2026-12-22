import type { Tier } from "../ai/router";

export type AgentId = "manager" | "architect" | "designer" | "frontend" | "backend" | "database" | "ai" | "qa" | "security" | "devops";
export type ToolName = "list_files" | "read_file" | "search_files" | "write_file" | "edit_file" | "delete_file" | "run_checks" | "read_logs" | "save_notes";

const READ: ToolName[] = ["list_files", "read_file", "search_files"];
const EDIT: ToolName[] = [...READ, "write_file", "edit_file", "delete_file"];

export const AGENTS: Record<AgentId, { name: string; tier: Tier; tools: ToolName[]; appOnly?: boolean; brief: string }> = {
  manager: { name: "Project Manager", tier: "FAST", tools: [], brief: "" },
  architect: { name: "System Architect", tier: "POWERFUL", tools: [...EDIT, "save_notes"], brief: "Decide the structure: modules, routes, roles and permissions, entities and relationships, API endpoints. Record it with save_notes, short and concrete, because other specialists rely on it. Create only the structural files they need." },
  designer: { name: "UI/UX Designer", tier: "BALANCED", tools: [...EDIT, "save_notes"], brief: "Own the visual system: palette, type, spacing, layout and page composition, for phones and desktops. Put design tokens in CSS custom properties. Make choices specific to this organisation and its audience, not a generic template look. Text must meet WCAG AA contrast and controls need visible focus states." },
  frontend: { name: "Frontend Developer", tier: "BALANCED", tools: [...EDIT, "run_checks", "read_logs"], brief: "Build pages, components, navigation and forms, and connect them to real API endpoints. Cover loading, empty and error states." },
  backend: { name: "Backend Developer", tier: "BALANCED", tools: [...EDIT, "run_checks", "read_logs"], appOnly: true, brief: "Build API endpoints and business rules. Validate all input, check authentication and role on every endpoint, use parameterised SQL, and return useful errors. Add tests for the rules you write." },
  database: { name: "Database Engineer", tier: "BALANCED", tools: [...EDIT, "run_checks"], appOnly: true, brief: "Design tables, constraints, foreign keys and indexes as new numbered migration files. Never edit a migration that already exists. Preserve existing data: add columns with defaults, backfill, and avoid destructive statements." },
  ai: { name: "AI Integration Engineer", tier: "BALANCED", tools: [...EDIT, "run_checks", "read_logs"], appOnly: true, brief: "Add AI features to the user's application. Keep provider keys on the server, stream long replies, handle errors and limits, and never treat model output as trusted input." },
  qa: { name: "QA Engineer", tier: "BALANCED", tools: [...EDIT, "run_checks", "read_logs"], brief: "Find what does not work. Run the checks, read failures, fix root causes, and add tests for the main user journeys and permission rules. Never weaken or delete a test to make it pass." },
  security: { name: "Security Engineer", tier: "POWERFUL", tools: [...EDIT, "run_checks"], appOnly: true, brief: "Review authentication, authorisation on every endpoint (including access to other users' records by id), injection, XSS, secrets in code, and file uploads. Fix what you find. List remaining risks plainly." },
  devops: { name: "DevOps Engineer", tier: "FAST", tools: [...EDIT, "run_checks", "read_logs"], appOnly: true, brief: "Prepare production: Dockerfile, health endpoint, a README listing environment variables, and start and build commands. Do not say anything is deployed; the platform does that separately." },
};
export const TEAM = (Object.keys(AGENTS) as AgentId[]).filter((a) => a !== "manager");
