// An in-memory Cloudflare Access for tests and the local server: a team with its own RSA key, its
// public keys at <team>/cdn-cgi/access/certs, and tokens signed like the ones Access puts in the
// Cf-Access-Jwt-Assertion header. Each fake team has its own random domain, so the Worker's cache
// of team keys never mixes two of them.

import type { FetchLike } from "../src/github.ts";

const b64url = (bytes: Uint8Array) => Buffer.from(bytes).toString("base64url");
const b64json = (value: unknown) => b64url(new TextEncoder().encode(JSON.stringify(value)));

export interface FakeAccess {
  /** The Worker's settings that name this team and the editor's application. */
  env: { ACCESS_TEAM_DOMAIN: string; ACCESS_AUD: string };
  issuer: string;
  audience: string;
  /** How many times the team's public keys were read. */
  certsReads(): number;
  /** Answers <team>/cdn-cgi/access/certs; anything else goes to `next`. */
  fetch(next?: FetchLike): FetchLike;
  /** A token as Access signs it; `claims` overrides any claim, `kid` the key id in the header. */
  token(email: string, claims?: Record<string, unknown>, options?: { kid?: string; alg?: string }): Promise<string>;
}

export async function fakeAccess(): Promise<FakeAccess> {
  const pair = await crypto.subtle.generateKey(
    { name: "RSASSA-PKCS1-v1_5", modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: "SHA-256" },
    true,
    ["sign", "verify"],
  );
  const kid = crypto.randomUUID().replace(/-/g, "");
  const team = `team-${kid.slice(0, 8)}.cloudflareaccess.com`;
  const issuer = `https://${team}`;
  const audience = kid + kid;
  const jwk = await crypto.subtle.exportKey("jwk", pair.publicKey);
  let reads = 0;
  return {
    env: { ACCESS_TEAM_DOMAIN: team, ACCESS_AUD: audience },
    issuer,
    audience,
    certsReads: () => reads,
    fetch: (next) => async (url, init) => {
      if (url === `${issuer}/cdn-cgi/access/certs`) {
        reads++;
        return Response.json({ keys: [{ kid, kty: "RSA", alg: "RS256", use: "sig", e: jwk.e, n: jwk.n }] });
      }
      if (!next) return new Response("not found", { status: 404 });
      return next(url, init);
    },
    async token(email, claims = {}, options = {}) {
      const now = Math.floor(Date.now() / 1000);
      const head = b64json({ alg: options.alg ?? "RS256", kid: options.kid ?? kid, typ: "JWT" });
      const body = b64json({
        aud: [audience],
        email,
        exp: now + 3600,
        iat: now,
        nbf: now,
        iss: issuer,
        type: "app",
        sub: "x",
        ...claims,
      });
      const signature = await crypto.subtle.sign(
        "RSASSA-PKCS1-v1_5",
        pair.privateKey,
        new TextEncoder().encode(`${head}.${body}`),
      );
      return `${head}.${body}.${b64url(new Uint8Array(signature))}`;
    },
  };
}
