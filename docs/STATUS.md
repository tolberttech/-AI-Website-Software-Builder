# Status against the specification

"Tested" means an automated test in this repository covers it. "Stand-in" means the test used a local imitation of the
outside service, because no live account was available.

| Area | What exists | Tested |
|---|---|---|
| AI engine | Plan, clarify, build, check, repair (three attempts at most), explain | Yes, with a stand-in AI. **Never run against a live model.** |
| Ten agents | Project Manager plus nine specialists; only the needed ones run | Yes, stand-in AI |
| Websites | 15 templates, AI generation, contact forms, SEO tags, custom domains | Yes. Domain ownership checks against real DNS: no |
| Applications | React + Express + PostgreSQL starter with registration, roles, a dashboard and tests; AI extends it | Yes, in real sandboxes |
| Visual editor | Text, colours, spacing, images, links, duplicate/move/delete, per-device styles, undo/redo | Yes, in a browser |
| Previews | Isolated address per project, build log, errors, device sizes, version restore | Yes |
| Code editor | Files, search, highlighting, explain, find and fix, zip in and out | Yes |
| Runtimes | Node, Python, PHP | Node: automated. Python (with Flask) and PHP (without packages): run once by hand. PHP packages: not tested |
| Databases | PostgreSQL per project, migrations, backup before migrating, confirmation before destructive changes | Yes |
| Integrations | 14 services; credentials encrypted, sandbox may reach only enabled services | Storage and isolation: yes. Live calls: no |
| Publishing | Own subdomain and domains for websites; Netlify (websites); Vercel; GitHub; rollback | Own hosting: yes. Others: stand-in |
| Plans | Free, Starter $15, Professional $39, Business $99, Enterprise; limits, credits, local prices | Yes |
| Payments | Stripe, Paystack, Flutterwave; every payment is confirmed with the provider | Stand-in |
| Admin | Users, plans, prices, payments, AI cost, projects, errors, support, audit log | Yes |
| Security | See ARCHITECTURE sections 5 and 6 | Yes for access between users, roles, CSRF, rate limits and sandbox isolation. No outside security audit |
| Phones and tablets | All pages | Yes, no sideways scrolling at 390 and 820 pixels |

## Decisions the specification left open

* Annual price is ten times the monthly price. Credits and other limits per plan are proposals; change them under Admin > Plans.
* One credit equals one US cent of AI provider cost. The rate is a setting.
* Jobs are queued in PostgreSQL and files are stored in PostgreSQL. This avoids running Redis and object storage. Move files to
  object storage when the database grows past what you want to back up daily.

## Not built

* **Hosting for full applications on our own servers.** Applications run in previews; to go live they go to Vercel or GitHub,
  with their own PostgreSQL.
* **Automatic renewal with Paystack and Flutterwave.** Customers pay for each period. Only Stripe renews by itself.
* Refund of unused time when a customer changes plan with Paystack or Flutterwave: the new plan starts at once.
* Generated images, live editing by several people at once, invoices with tax, and interface languages other than English.
* Alerts. Errors are listed in the admin area; nothing is sent to an outside monitoring service.
* Virus scanning of uploads.

## Known limits

* Storage integrations reach AWS S3, Cloudflare R2, DigitalOcean, Backblaze and Wasabi from previews. Self-hosted Supabase or storage is blocked there.
* A collaborator with edit rights can write code that reads the project's environment variables. Give edit rights only to people you would trust with those values.
* An application's preview database is for development. It is not part of the platform backup.
* AI model prices were entered from public information in December 2026. OpenAI cache-write and Gemini cache prices are estimates.
