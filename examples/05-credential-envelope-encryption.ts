/**
 * MarketDeck Showcase — Example 05: AES-256-GCM Provider Credential Envelope Encryption
 *
 * Origin: Sanitized excerpt from `src/server/security/provider-credentials.ts`.
 *
 * Demonstrates:
 * - Authenticated encryption (AES-256-GCM) with fresh 12-byte CSPRNG IVs and 16-byte auth tags.
 * - Strict AAD binding to `[provider, owner, externalId, keyVersion]` to prevent cross-user,
 *   cross-provider, or cross-version ciphertext swapping.
 * - Multi-version key rotation (`INVESTMENT_CREDENTIAL_ENCRYPTION_PREVIOUS_KEYS`) with fail-closed
 *   startup validation ensuring exact 32-byte keys.
 *
 * Omitted Dependencies:
 * - `"server-only"` Next.js compile-time guard and internal `InvestmentError` hierarchy (inlined).
 * - Database storage and Plaid/SnapTrade HTTP client integration.
 */

import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";

export class InvestmentError extends Error {
  constructor(
    public readonly status: number,
    public readonly code: string,
    message: string,
  ) {
    super(message);
  }
}

type Environment = Record<string, string | undefined>;

export class ProviderCredentials {
  private readonly keys = new Map<string, Buffer>();
  readonly version: string;

  constructor(
    env: Environment = process.env,
    private readonly provider: "snaptrade" | "plaid" = "plaid",
  ) {
    this.version = env.INVESTMENT_CREDENTIAL_ENCRYPTION_KEY_VERSION ?? "";
    this.add(this.version, env.INVESTMENT_CREDENTIAL_ENCRYPTION_KEY);

    try {
      const previous: unknown = JSON.parse(
        env.INVESTMENT_CREDENTIAL_ENCRYPTION_PREVIOUS_KEYS ?? "{}",
      );
      if (!previous || typeof previous !== "object" || Array.isArray(previous)) {
        throw new Error("Invalid previous keys map");
      }
      for (const [version, key] of Object.entries(previous)) {
        if (version === this.version) throw new Error("Duplicate active key version");
        this.add(version, key);
      }
    } catch {
      throw new InvestmentError(
        503,
        "CREDENTIAL_CONFIG",
        "Provider credential key configuration needs review.",
      );
    }
  }

  private add(version: string, key: unknown): void {
    if (
      !/^[1-9]\d*$/.test(version) ||
      typeof key !== "string" ||
      !/^[A-Za-z0-9+/]{43}=$/.test(key) ||
      Buffer.from(key, "base64").length !== 32
    ) {
      throw new InvestmentError(
        503,
        "CREDENTIAL_CONFIG",
        "Provider credential key configuration needs review.",
      );
    }
    this.keys.set(version, Buffer.from(key, "base64"));
  }

  private aad(owner: string, external: string, version: string): Buffer {
    return Buffer.from(
      JSON.stringify(["marketdeck-provider", this.provider, owner, external, version]),
    );
  }

  seal(secret: string, owner: string, external: string): { ciphertext: string; version: string } {
    if (typeof secret !== "string" || secret.length < 16 || secret.length > 4096) {
      throw new InvestmentError(502, "INVALID_PROVIDER_DATA", "Provider returned invalid credentials.");
    }

    const iv = randomBytes(12);
    const cipher = createCipheriv("aes-256-gcm", this.keys.get(this.version)!, iv);
    cipher.setAAD(this.aad(owner, external, this.version));

    const encrypted = Buffer.concat([cipher.update(secret, "utf8"), cipher.final()]);
    return {
      ciphertext: [
        "v1",
        iv.toString("base64url"),
        cipher.getAuthTag().toString("base64url"),
        encrypted.toString("base64url"),
      ].join("."),
      version: this.version,
    };
  }

  open(ciphertext: string, version: string, owner: string, external: string): string {
    try {
      const [format, nonce, tag, encrypted, ...extra] = ciphertext.split(".");
      const key = this.keys.get(version);
      if (format !== "v1" || extra.length || !key || !nonce || !tag || !encrypted) {
        throw new Error("Malformed envelope");
      }

      const iv = Buffer.from(nonce, "base64url");
      const authTag = Buffer.from(tag, "base64url");
      if (iv.length !== 12 || authTag.length !== 16) throw new Error("Invalid IV or tag length");

      const decipher = createDecipheriv("aes-256-gcm", key, iv);
      decipher.setAAD(this.aad(owner, external, version));
      decipher.setAuthTag(authTag);

      return Buffer.concat([
        decipher.update(Buffer.from(encrypted, "base64url")),
        decipher.final(),
      ]).toString("utf8");
    } catch {
      throw new InvestmentError(
        503,
        "CREDENTIAL_RECOVERY",
        "Provider credentials require private recovery.",
      );
    }
  }
}
