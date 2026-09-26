import type { EmergencyContactId } from '@sua/shared';
import type { Env } from '../config/env.schema';

/**
 * The fixed half of an emergency contact: who they are and when to call them.
 *
 * Only the NUMBER is env-driven, because the number is the part that rots. The
 * name "DOVVSU" does not change; its hotline can. Splitting them this way means
 * a correction is one env var, and nobody has to re-deploy — or worse, edit a
 * versioned legal document and un-sign every tutor who signed the old one.
 *
 * A `Record` over the id union rather than an array: a new id then FAILS TO
 * COMPILE until it has copy, instead of silently rendering a bare number. Same
 * structural guard the scheduler catalogue and the notification renderers use.
 */
export const EMERGENCY_CONTACT_COPY: Record<
  EmergencyContactId,
  { name: string; detail: string; envVar: keyof Env }
> = {
  police: {
    name: 'Police emergency',
    detail: 'Anything happening now. The fastest route to someone who can attend.',
    envVar: 'EMERGENCY_POLICE_NUMBERS',
  },
  dovvsu: {
    name: 'DOVVSU',
    // Describes the unit by what its name states, rather than claiming hours or
    // coverage we have not confirmed.
    detail: "The Ghana Police Service's Domestic Violence and Victim Support Unit.",
    envVar: 'EMERGENCY_DOVVSU_NUMBERS',
  },
  child_helpline: {
    name: 'Helpline of Hope',
    detail: 'National helpline for children and families at risk.',
    envVar: 'EMERGENCY_CHILD_HELPLINE_NUMBERS',
  },
  domestic_violence: {
    name: 'Domestic Violence Call Centre',
    detail: 'For abuse or violence in the home.',
    envVar: 'EMERGENCY_DOMESTIC_VIOLENCE_NUMBERS',
  },
};
