# AI Builder Africa

Describe a website or application in plain words and get working software: planned, written, checked, previewed and
published. Operated by Tolbert Innovation Hub (TIH).

* [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md): how it is put together, and why
* [docs/STATUS.md](docs/STATUS.md): what exists, how each part was tested, and what is not built

## Run it on your computer

You need Node 22+, PostgreSQL 16+ and Docker 28+.

```sh
npm ci
cp .env.example .env        # set DATABASE_URL, APP_ENCRYPTION_KEY and one AI provider key
npx prisma generate
npm run db:deploy && npm run db:seed
npm run dev                 # http://localhost:3000
npm run worker              # second terminal: AI runs, builds, deployments
npm run gateway             # third terminal: previews and published sites
```

Register with the address in `ADMIN_EMAIL` and open the confirmation link to become the first administrator. Without
`SMTP_URL`, emails are printed in the terminal of the web process.

Without an AI key everything except the AI chat works: templates, both editors, previews, builds and publishing.

## Tests

```sh
npm run build               # the end-to-end tests use the production build
npm test                    # everything
npx vitest run --project unit
npx vitest run --project e2e
```

The end-to-end tests start web, worker and gateway, use real PostgreSQL, real Docker sandboxes and a real browser, and
**erase the database `aib_test`** (override with `TEST_DATABASE_URL`) on every run. AI providers, payment companies and hosting companies are replaced by local
stand-ins, so passing tests do not prove that your live keys work.

## Put it on a server

One Linux server with Docker 28+, ports 80 and 443 open, 4 CPUs and 8 GB of memory to begin with. Each running
application uses up to the memory of its owner's plan, plus 256 MB for its database.

1. **DNS.** Use two registrable domains, so that code written by customers never shares a site with your sign-in:
   * `app.example.com` → the server
   * `*.preview.example-sites.com` and `*.sites.example-sites.com` → the server
2. **Settings.** `cp .env.example .env` and set at least:

   | Setting | Value |
   |---|---|
   | `APP_URL`, `APP_HOST` | `https://app.example.com`, `app.example.com` |
   | `PREVIEW_DOMAIN`, `SITES_DOMAIN` | `preview.example-sites.com`, `sites.example-sites.com` |
   | `APP_ENCRYPTION_KEY` | `openssl rand -base64 32`. Keep a copy somewhere safe. |
   | `POSTGRES_PASSWORD` | letters and numbers only: it becomes part of a URL |
   | `ADMIN_EMAIL`, `ACME_EMAIL`, `SMTP_URL`, `EMAIL_FROM` | your addresses and mail server |
   | An AI key | `ANTHROPIC_API_KEY`, `OPENAI_API_KEY` or `GEMINI_API_KEY` |

3. **Start.** `docker compose up -d --build`. The database is migrated and seeded before the other parts start.
4. **Webhooks.** In each payment company's dashboard set `https://app.example.com/api/webhooks/stripe`, `/paystack` or
   `/flutterwave`. For Stripe choose `checkout.session.completed`, `invoice.paid` and `customer.subscription.*`.
5. **Google sign-in** (optional). Redirect address: `https://app.example.com/api/auth/google/callback`.

HTTPS certificates are issued automatically, and only for live previews, published sites and verified domains.

### Before you open it to the public

* Install [gVisor](https://gvisor.dev/docs/user_guide/install/) and set `SANDBOX_RUNTIME=runsc`. Plain containers share the server's kernel.
* The worker controls Docker, which equals root on its server. For real traffic run it, with the gateway, on a
  separate server from the web process and the database.
* Dependency installation uses Docker's default network. Block that network from your internal addresses and from the
  cloud metadata address `169.254.169.254` with a firewall rule in the `DOCKER-USER` chain.
* Check the AI model prices under Admin > AI models against the providers' price pages. Credits and costs are calculated from them.
* Add the sites domain to the [Public Suffix List](https://publicsuffix.org/), so published sites cannot set cookies for each other.

### Backups

The `backup` service writes a dump of the platform database to `/var/backups/aib` every day and keeps 14. That includes
projects, files and versions. Copy the folder to another machine. The dumps are useless for stored secrets without `APP_ENCRYPTION_KEY`.
Data inside customers' preview databases is not included.

```sh
docker compose stop web worker gateway
docker compose exec -T db pg_restore -U aib -d aib --clean --if-exists < /var/backups/aib/FILE.dump
docker compose up -d
```

### Update

```sh
git pull && docker compose up -d --build
```
