import { POLICY_TYPES, type PolicyType } from './compliance';

/**
 * Where each published legal document lives, and how to read its front matter.
 *
 * Shared because two things now publish these files — the API (`/legal/:type`)
 * and the public site — and they must agree on the filename, the title and the
 * declared version. A second copy of any of that is how a site ends up
 * publishing a different version of the privacy policy than the one users'
 * consent records are stamped with, which is an Act 843 problem rather than a
 * formatting one.
 *
 * Paths are relative to `docs/legal/` in the repository root.
 */
export const POLICY_FILES: Record<PolicyType, string> = {
  terms: 'terms-of-service.md',
  privacy: 'privacy-policy.md',
  child_safety: 'child-safety-policy.md',
};

export interface ParsedPolicyFile {
  title: string;
  /** The version the text itself declares, from its front matter. */
  declaredVersion: string;
  /** The document with its front matter removed. */
  body: string;
}

/**
 * Split `--- title: … version: … ---` front matter from the body.
 *
 * A document with no front matter still parses — it simply declares no version,
 * which the API's boot-time drift check reports rather than guessing at.
 */
export function parsePolicyFile(raw: string, fallbackTitle = ''): ParsedPolicyFile {
  const fm = /^---\r?\n([\s\S]*?)\r?\n---\r?\n/.exec(raw);
  const meta = fm ? fm[1] : '';
  const body = fm ? raw.slice(fm[0].length) : raw;
  return {
    title: /title:\s*(.+)/.exec(meta)?.[1].trim() ?? fallbackTitle,
    declaredVersion: /version:\s*(.+)/.exec(meta)?.[1].trim() ?? '',
    body: body.trim(),
  };
}

/** Every published document, in the order they should be listed. */
export const PUBLISHED_POLICIES: PolicyType[] = [...POLICY_TYPES];
