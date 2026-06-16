import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import type { ConsentType } from '@sua/shared';
import { Consent } from '../database/entities';

export interface RecordConsentInput {
  userId: string;
  consentType: ConsentType;
  policyVersion: string;
  sourceIp?: string | null;
  onBehalfOfWard?: string | null;
}

/**
 * Records explicit, version-tracked consent (Act 843). Reused across phases:
 * terms + privacy at registration (Phase 0), kyc_processing (Phase 1), and
 * child_data on a ward's behalf (Phase 2).
 */
@Injectable()
export class ConsentService {
  constructor(
    @InjectRepository(Consent)
    private readonly repo: Repository<Consent>,
  ) {}

  record(input: RecordConsentInput): Promise<Consent> {
    const consent = this.repo.create({
      userId: input.userId,
      consentType: input.consentType,
      policyVersion: input.policyVersion,
      granted: true,
      sourceIp: input.sourceIp ?? null,
      onBehalfOfWard: input.onBehalfOfWard ?? null,
    });
    return this.repo.save(consent);
  }

  recordMany(inputs: RecordConsentInput[]): Promise<Consent[]> {
    return Promise.all(inputs.map((input) => this.record(input)));
  }

  findForUser(userId: string): Promise<Consent[]> {
    return this.repo.find({ where: { userId } });
  }
}
