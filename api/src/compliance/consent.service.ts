import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { EntityManager, Repository } from 'typeorm';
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

  /**
   * Pass `manager` to save the consent inside the caller's transaction. A
   * consent and the record it authorises (a child's details, a Ghana Card)
   * must commit together: if they are saved separately, a failure between the
   * two leaves the data stored with no consent behind it — the one state the
   * consent exists to rule out.
   */
  record(input: RecordConsentInput, manager?: EntityManager): Promise<Consent> {
    const repo = manager ? manager.getRepository(Consent) : this.repo;
    const consent = repo.create({
      userId: input.userId,
      consentType: input.consentType,
      policyVersion: input.policyVersion,
      granted: true,
      sourceIp: input.sourceIp ?? null,
      onBehalfOfWard: input.onBehalfOfWard ?? null,
    });
    return repo.save(consent);
  }

  recordMany(inputs: RecordConsentInput[], manager?: EntityManager): Promise<Consent[]> {
    return Promise.all(inputs.map((input) => this.record(input, manager)));
  }

  findForUser(userId: string): Promise<Consent[]> {
    return this.repo.find({ where: { userId } });
  }
}
