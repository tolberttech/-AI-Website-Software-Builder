import "dotenv/config";

const s = (k: string, d = "") => process.env[k] || d;
const n = (k: string, d: number) => (process.env[k] ? Number(process.env[k]) : d);

export const env = {
  databaseUrl: s("DATABASE_URL"),
  appUrl: s("APP_URL", "http://localhost:3000").replace(/\/$/, ""),
  encryptionKey: s("APP_ENCRYPTION_KEY"),
  gatewayPort: n("GATEWAY_PORT", 4001),
  previewDomain: s("PREVIEW_DOMAIN", "preview.localhost:4001"),
  sitesDomain: s("SITES_DOMAIN", "sites.localhost:4001"),
  scheme: s("PUBLIC_SCHEME", "http"),
  trustProxy: s("TRUST_PROXY") === "1",
  adminEmail: s("ADMIN_EMAIL").toLowerCase(),
  smtpUrl: s("SMTP_URL"),
  emailFrom: s("EMAIL_FROM", "AI Builder Africa <no-reply@example.com>"),
  google: { id: s("GOOGLE_CLIENT_ID"), secret: s("GOOGLE_CLIENT_SECRET") },
  stripe: { key: s("STRIPE_SECRET_KEY"), webhook: s("STRIPE_WEBHOOK_SECRET") },
  paystack: { key: s("PAYSTACK_SECRET_KEY"), base: s("PAYSTACK_BASE_URL", "https://api.paystack.co") },
  flutterwave: { key: s("FLUTTERWAVE_SECRET_KEY"), hash: s("FLUTTERWAVE_WEBHOOK_HASH"), base: s("FLUTTERWAVE_BASE_URL", "https://api.flutterwave.com/v3") },
  sandbox: {
    enabled: s("SANDBOX_ENABLED", "1") === "1",
    images: {
      NODE: s("SANDBOX_NODE_IMAGE", "node:22-alpine"),
      PYTHON: s("SANDBOX_PYTHON_IMAGE", "python:3.13-slim"),
      PHP: s("SANDBOX_PHP_IMAGE", "composer:2"),
    },
    pgImage: s("SANDBOX_PG_IMAGE", "postgres:17-alpine"),
    runtime: s("SANDBOX_RUNTIME"),
    cpus: s("SANDBOX_CPUS", "1"),
    idleMinutes: n("SANDBOX_IDLE_MINUTES", 20),
    socketDir: s("SANDBOX_SOCKET_DIR", "/tmp/aib-sockets"),
    installNetwork: s("SANDBOX_INSTALL_NETWORK", "bridge"),
    installProxy: s("SANDBOX_INSTALL_PROXY"),
    installCa: s("SANDBOX_INSTALL_CA"),
  },
  workerConcurrency: n("WORKER_CONCURRENCY", 3),
};

export const previewUrl = (token: string) => `${env.scheme}://${token}.${env.previewDomain}/`;
export const siteUrl = (slug: string) => `${env.scheme}://${slug}.${env.sitesDomain}/`;
