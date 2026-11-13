import { Controller, Get, Header, NotFoundException, Param, Query } from '@nestjs/common';
import { POLICY_TYPES, type PolicyType } from '@sua/shared';
import { PoliciesService } from './policies.service';
import { renderPolicyPage } from './policy-page';

function assertPolicyType(type: string): PolicyType {
  if (!(POLICY_TYPES as readonly string[]).includes(type)) {
    // 404 rather than 400 — an unknown policy simply does not exist.
    throw new NotFoundException('Policy not available');
  }
  return type as PolicyType;
}

/**
 * Unauthenticated by design (no `@UseGuards` — auth is per-controller here).
 * Someone deciding whether to sign up must be able to read the terms first, and
 * both app stores require a privacy policy reachable without an account.
 */
@Controller('policies')
export class PoliciesController {
  constructor(private readonly policies: PoliciesService) {}

  @Get()
  list() {
    return this.policies.list();
  }

  /** `?version=YYYY-MM-DD` reads a superseded version — the text someone actually agreed to. */
  @Get(':type')
  get(@Param('type') type: string, @Query('version') version?: string) {
    return this.policies.get(assertPolicyType(type), version || undefined);
  }
}

/**
 * The same documents as a plain web page. App-store listings need a URL, not an
 * API response, and there is no marketing site to host one.
 */
@Controller('legal')
export class LegalPageController {
  constructor(private readonly policies: PoliciesService) {}

  @Get()
  @Header('content-type', 'text/html; charset=utf-8')
  index(): string {
    return renderPolicyPage(null, this.policies.list());
  }

  @Get(':type')
  @Header('content-type', 'text/html; charset=utf-8')
  page(@Param('type') type: string, @Query('version') version?: string): string {
    return renderPolicyPage(
      this.policies.get(assertPolicyType(type), version || undefined),
      this.policies.list(),
    );
  }
}
