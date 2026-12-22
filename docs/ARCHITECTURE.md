# AI Builder Africa - architecture and roadmap

Operated by Tolbert Innovation Hub (TIH). This file explains how the platform is put
together and why. `docs/STATUS.md` maps the product specification to what exists.

## 1. Requirements that shaped the design

| Requirement | Consequence |
|---|---|
| Generated code is untrusted | It never runs in the web process. A separate worker runs it in locked-down containers. |
| Previews are arbitrary HTML/JS | They are served by a separate gateway, on another origin, so they cannot read platform cookies. |
| "Never claim success falsely" | Run, build and deployment status come only from exit codes, health checks and provider APIs, never from model text. |
| Edits must be targeted and cheap | Agents get a file list and read/search/edit tools, not the codebase. Models are routed by task difficulty. |
| Many markets and currencies | Plans, prices, models and limits are database rows edited in the admin area. |

## 2. Processes

```
 browser ──► web (Next.js: UI + /api)  ─────► PostgreSQL ◄──── worker (AI runs, builds, deploys)
    │                                            ▲                   │ docker CLI
    └─ iframe ─► gateway (previews, published ───┘                   ▼
                 sites, custom domains) ──unix socket──► per-project sandbox containers
```

* **web** has no container access. It writes jobs to Postgres and streams progress over SSE.
* **worker** claims jobs from the queue, one per project at a time. It is the only process with Docker access.
  A Postgres queue avoids running Redis; `src/server/jobs.ts` is the one file to replace if that is outgrown.
* **gateway** serves static previews and published sites from storage and proxies running apps.

## 3. Data model

See `prisma/schema.prisma`. File contents are content-addressed (`Blob`), so versions are
manifests of `{path: hash}`: a snapshot, restore or duplicate copies no file data. Every change is also a
`ChangeSet`, which powers undo/redo across AI, code and visual edits. A partial unique
index allows only one active AI run per project.

## 4. AI orchestration

1. **Project Manager** reads the request, file list, project notes and recent chat, and submits a structured
   plan: answer, clarify, or a task list with a specialist for each task.
2. `enforcePlan` (plain code) caps the number of agents by complexity, removes specialists that a static site
   cannot need, and adds security review to complex applications.
3. Each specialist runs a tool loop with only its permitted tools. They share state through project
   notes, earlier task summaries and the files.
4. **Verification** is deterministic: static checks, then install, build, test, start and health check in the
   sandbox. Failures go to a repair loop (at most three attempts). If it still fails, the run is reported as failed.

Providers sit behind `src/server/ai`: Anthropic through its SDK; OpenAI, Gemini and other compatible services
through the OpenAI SDK. Models have a tier (`FAST`, `BALANCED`, `POWERFUL`), price and priority. On a
provider outage the router moves to the next model. Every call records tokens, cost and credits.

## 5. Sandbox

Each project gets its own Docker network, app container, database container and volumes.

* The network is internal with an isolated gateway: no route to the internet, host, metadata service or other projects.
* Containers are non-root, `--cap-drop ALL`, `no-new-privileges`, read-only root, with memory, CPU, PID and time limits.
* Only dependency installation has network access, and it runs no project code: lifecycle scripts are off, and URL/git
  dependencies, foreign lockfile URLs and package-manager config files are rejected first.
* A trusted relay container exposes the app on a unix socket. It can also provide an outbound proxy limited to
  the hosts of integrations the owner enabled.
* `SANDBOX_RUNTIME=runsc` switches to gVisor, recommended for public production use.

## 6. Security

scrypt passwords, hashed session tokens, HttpOnly cookies, Origin checks on writes, Postgres rate limits, zod
validation, AES-256-GCM for stored secrets, one access check for every project route (`requireProject`), audit log for admin
actions. The AI sees names of environment variables, never values.

## 7. Roadmap

1. Foundation: schema, auth, files, versions, billing limits
2. AI providers, orchestration, tools
3. Sandbox, verification, previews
4. Workspace UI: chat, code, visual editor
5. Integrations, deployment, domains, payments
6. Admin, support, tests, hardening
7. Later: see "Not built" in `docs/STATUS.md`
