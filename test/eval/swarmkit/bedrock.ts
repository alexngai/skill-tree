/**
 * Bedrock auth for the disclosure adapter's `claude -p` (so live runs use Bedrock cross-region capacity
 * instead of the host Max plan). Reads AWS creds from `~/.aws/credentials` and builds the env the Claude
 * CLI needs under `CLAUDE_CODE_USE_BEDROCK=1`. Values are never printed.
 */
import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

/** Friendly aliases → Bedrock inference-profile ids (the ids skill-tree's eval has used). */
export const BEDROCK_MODELS: Record<string, string> = {
  haiku: "us.anthropic.claude-haiku-4-5-20251001-v1:0",
  sonnet: "us.anthropic.claude-sonnet-4-5-20250929-v1:0",
};

/** Resolve a model arg to a Bedrock id (pass an alias `haiku`/`sonnet`, or a raw `us.anthropic.…` id). */
export function bedrockModel(alias: string): string {
  return BEDROCK_MODELS[alias] ?? alias;
}

/** Read a key from a profile section of an INI-style `~/.aws/credentials`. */
function awsKey(text: string, profile: string, key: string): string | undefined {
  const section = text.split(/^\[/m).find((s) => s.startsWith(`${profile}]`)) ?? "";
  return section.match(new RegExp(`^${key}\\s*=\\s*(.+)$`, "m"))?.[1]?.trim();
}

/** The env to inject into `claude -p` for Bedrock auth. `region`/`profile` default to us-east-1/default. */
export function bedrockEnv(opts: { region?: string; profile?: string } = {}): Record<string, string> {
  const region = opts.region ?? process.env.AWS_REGION ?? "us-east-1";
  const profile = opts.profile ?? process.env.AWS_PROFILE ?? "default";
  const text = readFileSync(join(homedir(), ".aws", "credentials"), "utf8");
  const id = awsKey(text, profile, "aws_access_key_id");
  const secret = awsKey(text, profile, "aws_secret_access_key");
  const token = awsKey(text, profile, "aws_session_token");
  if (!id || !secret) throw new Error(`no AWS creds in ~/.aws/credentials [${profile}]`);
  const env: Record<string, string> = {
    CLAUDE_CODE_USE_BEDROCK: "1",
    AWS_REGION: region,
    AWS_ACCESS_KEY_ID: id,
    AWS_SECRET_ACCESS_KEY: secret,
  };
  if (token) env.AWS_SESSION_TOKEN = token;
  return env;
}
