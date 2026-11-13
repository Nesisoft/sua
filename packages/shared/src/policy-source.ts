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
  kyc_processing: 'identity-verification-notice.md',
  child_data: 'childrens-data-notice.md',
};

/**
 * The URL-safe name of each document: its page on the public site
 * (`legal/<slug>.html`) and its folder in the archive. The API addresses a
 * document by its type instead (`/legal/child_safety`).
 */
export const POLICY_SLUGS: Record<PolicyType, string> = {
  terms: 'terms',
  privacy: 'privacy',
  child_safety: 'child-safety',
  kyc_processing: 'identity-verification',
  child_data: 'childrens-data',
};

/** The environment variable that sets each document's version (named in warnings). */
export const POLICY_VERSION_ENV: Record<PolicyType, string> = {
  terms: 'POLICY_VERSION_TERMS',
  privacy: 'POLICY_VERSION_PRIVACY',
  child_safety: 'POLICY_VERSION_CHILD_SAFETY',
  kyc_processing: 'POLICY_VERSION_KYC_PROCESSING',
  child_data: 'POLICY_VERSION_CHILD_DATA',
};

/**
 * Every version of each document that has ever been published, oldest first.
 * The LAST entry is the one in force; every earlier one must have its text in
 * `docs/legal/archive/<slug>/<version>.md`.
 *
 * This list is what stops a revision from silently destroying the text people
 * agreed to. A consent row records the version someone accepted, so that text
 * has to stay readable after it is replaced. Bumping a document means: copy the
 * outgoing text into the archive, add the new version here, then change the
 * document — `policy-archive.spec` fails until all three agree.
 */
export const POLICY_VERSION_HISTORY: Record<PolicyType, readonly string[]> = {
  terms: ['2026-01-01', '2026-09-10'],
  privacy: ['2026-01-01', '2026-09-10'],
  child_safety: ['2026-01-01'],
  kyc_processing: ['2026-01-01'],
  child_data: ['2026-01-01'],
};

/** The version in force, per the history above. */
export function latestPolicyVersion(type: PolicyType): string {
  const history = POLICY_VERSION_HISTORY[type];
  return history[history.length - 1];
}

/** Every version that has been replaced, oldest first. */
export function supersededPolicyVersions(type: PolicyType): string[] {
  return POLICY_VERSION_HISTORY[type].slice(0, -1);
}

/**
 * A policy version is an ISO date. Anything else is refused outright, because a
 * requested version becomes part of a file path — this is the only thing
 * standing between `?version=../../api/.env` and the disk.
 */
export function isPolicyVersion(value: unknown): value is string {
  return typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value);
}

/** Where a superseded version's text lives, relative to `docs/legal/`. */
export function archivedPolicyFile(type: PolicyType, version: string): string {
  if (!isPolicyVersion(version)) throw new Error(`Not a policy version: ${JSON.stringify(version)}`);
  return `archive/${POLICY_SLUGS[type]}/${version}.md`;
}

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
