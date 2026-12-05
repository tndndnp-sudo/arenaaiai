/**
 * Runtime edition config for illsuion gpt Admin.
 * Bundled ONLY in illsuion-gpt-admin.apk (excluded from user APK).
 * Password is verified via pure-JS salted SHA-256 (zero plaintext secret in bundle).
 */
window.__ILLSUION_CONFIG__ = {
  appName: "illsuion gpt Admin",
  edition: "admin",
  isAdmin: true,
  version: "2.7.1",
  versionCode: 11,
  defaultRepo: "tndndnp-sudo/arenaaiai",
  defaultBranch: "arena/18f50696-arenaaiai",
  defaultDbPath: "db/knowledge_base.json",
  versionPath: "db/version.json",
  maxGptTokens: 10000,
  adminSalt: "illsuion-gpt-v2:",
  adminPassHash: "de30077945ffe4adf4e309791ed245317b6e979d573cd08d2e1c8aac45d13201",
};
