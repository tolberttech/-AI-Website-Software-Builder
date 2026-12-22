import type { NextConfig } from "next";

const config: NextConfig = {
  poweredByHeader: false,
  output: "standalone",
  outputFileTracingIncludes: { "/api/*": ["./starters/**/*"] },
  serverExternalPackages: ["pg", "esbuild", "nodemailer"],
};
export default config;
