/**
 * Money-engine contracts (Phase 4): double-entry ledger, escrow holds, teacher
 * wallet, payouts. Money is always integer minor units (pesewas); every movement
 * is one balanced ledger transaction (entries sum to zero).
 */
import type { ContractStatus, LedgerAccountType, PaymentChannel, PayoutStatus } from './enums';

export interface LedgerEntryDto {
  id: string;
  accountId: string;
  accountType: LedgerAccountType;
  amountMinor: number; // +credit / -debit
  currency: string;
  createdAt: string;
}

export interface LedgerTransactionDto {
  id: string;
  reference: string;
  description: string | null;
  sessionId: string | null;
  createdAt: string;
  entries: LedgerEntryDto[];
}

export interface WalletDto {
  accountId: string;
  currency: string;
  /**
   * The raw ledger balance. A payout's debit only posts when the transfer
   * SUCCEEDS, so money already on its way to MoMo is still counted here.
   */
  balanceMinor: number;
  /** Already requested and not yet settled or failed (`requested`/`processing`). */
  pendingPayoutMinor: number;
  /**
   * What can actually be withdrawn right now: `balanceMinor - pendingPayoutMinor`.
   * This is the figure the server enforces, so it is the only honest one to show
   * a tutor — offering the raw balance invites a withdrawal that is refused with
   * "Insufficient wallet balance" for money they can plainly see.
   */
  availableMinor: number;
  /**
   * True while Sua has switched automatic payouts off. A withdrawal is still
   * accepted and set aside; it waits for an operator to check it before it is
   * sent. Never carries a reason — that is internal.
   */
  withdrawalsUnderReview?: boolean;
  transactions: LedgerTransactionDto[];
}

/**
 * Teacher earnings pipeline (read-only). Separates settled/withdrawable money
 * (`availableMinor`, the ledger balance) from what's still coming — delivered but
 * unsettled, upcoming, and this month's projection. All net (after commission),
 * integer pesewas. See `EarningsService.getEarnings`.
 */
export interface TeacherEarningsDto {
  currency: string;
  /** Settled, in the teacher_wallet ledger account — withdrawable now. */
  availableMinor: number;
  /** Delivered but not yet settled (closed/logged/verified) → net. */
  inFlightMinor: number;
  /** Scheduled/reminded/teacher_arrived/open → net (projected, not yet delivered). */
  upcomingMinor: number;
  /** Net of every earning session in the current calendar month (incl. settled). */
  thisMonthProjectedMinor: number;
  /** Net share of escrow already funded + unreleased, capped at the pipeline it backs. */
  escrowSecuredMinor: number;
}

export interface EscrowHoldDto {
  id: string;
  contractId: string;
  amountMinor: number;
  releasedMinor: number;
  refundedMinor: number;
  currency: string;
  periodStart: string | null;
  periodEnd: string | null;
  createdAt: string;
}

export interface PayoutDto {
  id: string;
  teacherId: string;
  amountMinor: number;
  currency: string;
  channel: PaymentChannel;
  momoNumber: string;
  status: PayoutStatus;
  isAuto: boolean;
  attemptCount: number;
  lastError: string | null;
  requestedAt: string;
  completedAt: string | null;
  /**
   * Being, or already, paid by hand from Sua's own mobile money number rather
   * than through the payment gateway. A claimed payout is never sent automatically.
   */
  paidByHand?: boolean;
  /** The gateway's transfer id, or the MoMo transaction id recorded for a hand payment. */
  providerRef?: string | null;
}

/** A payout as an operator sees it: the tutor named, not a UUID. */
export interface AdminPayoutDto extends PayoutDto {
  teacherName: string | null;
}

/**
 * Whether Sua sends tutor withdrawals automatically.
 *
 * Off means nothing is SENT automatically: requests are still accepted and set
 * aside, and an operator checks each one before it goes out (or pays it by hand).
 * Money that already moved is still recorded either way.
 */
export interface PayoutControlDto {
  automatic: boolean;
  /** When the current setting was chosen; null if it has never been changed. */
  since: string | null;
  byUserId: string | null;
  byName: string | null;
  reason: string | null;
}

export interface PausePayoutsRequest {
  reason: string;
}

export interface ResumePayoutsRequest {
  note?: string;
}

export interface MarkPayoutPaidRequest {
  /** The mobile money transaction id of the transfer sent by hand. */
  providerRef: string;
  note?: string;
}

export interface CancelPayoutRequest {
  /** Internal: recorded for the audit trail, never shown to the tutor. */
  reason: string;
}

export interface PayoutPreferenceDto {
  autoWithdraw: boolean;
  thresholdMinor: number;
  momoNumber: string | null;
  momoChannel: PaymentChannel;
}

// --- requests ---

export interface RequestPayoutRequest {
  amountMinor: number;
  momoNumber?: string;
  channel?: PaymentChannel;
}

export interface UpdatePayoutPreferenceRequest {
  autoWithdraw?: boolean;
  thresholdMinor?: number;
  momoNumber?: string;
  momoChannel?: PaymentChannel;
}

/**
 * How much of a month to pay (decision 2026-11). A month can be paid in two
 * halves: `half` is offered only as the month's first payment, and only when it
 * pays for at least the next unpaid lesson in full. After any payment the
 * choice is the rest, which is `full` — everything still owed.
 */
export const ESCROW_PAYMENT_PARTS = ['full', 'half'] as const;
export type EscrowPaymentPart = (typeof ESCROW_PAYMENT_PARTS)[number];

/** Half of what is still owed, rounded UP so two halves never fall a pesewa short. */
export function halfOfMinor(outstandingMinor: number): number {
  return Math.ceil(outstandingMinor / 2);
}

export interface FundEscrowRequest {
  /** Calendar month to fund, 'YYYY-MM'. Defaults to the current month. */
  period?: string;
  /** Defaults to `full`. */
  part?: EscrowPaymentPart;
}

export interface FundEscrowResponse {
  /** Null when the month was covered entirely by carried-forward credit. */
  paymentId: string | null;
  reference: string | null;
  authorizationUrl: string | null;
  /** What is actually due now, after credit. */
  amountMinor: number;
  /** Money carried forward from lessons that were paid for but never happened. */
  creditAppliedMinor?: number;
  /** True when nothing needs paying — credit covered the whole month. */
  settled?: boolean;
  /** What this charge is: the whole of what is owed, or half of it. */
  part?: EscrowPaymentPart;
  periodStart: string;
  periodEnd: string;
}

// --- reconciliation ---

export interface ReconciliationAccountDto {
  accountId: string;
  accountType: LedgerAccountType;
  ownerId: string | null;
  currency: string;
  balanceMinor: number;
  computedMinor: number;
  driftMinor: number;
}

export interface ReconciliationReportDto {
  ok: boolean;
  checkedAt: string;
  accounts: ReconciliationAccountDto[];
}

// --- monthly escrow billing -------------------------------------------------

/** The billing picture for one contract's current month. */
export interface ContractEscrowDto {
  contractId: string;
  /** 'YYYY-MM' */
  period: string;
  /** What this month's scheduled sessions come to. */
  dueMinor: number;
  /** Funded for THIS period. */
  fundedMinor: number;
  /**
   * What the family still has to pay for this month — the amount the Pay button
   * charges. Counts every way money reaches the month: what was paid for it,
   * credit carried forward, and lessons that will no longer happen. Optional only
   * so an older API answers without it; a client falls back to `dueMinor`.
   */
  outstandingMinor?: number;
  /**
   * Earlier months with lessons already taught that escrow cannot pay for, oldest
   * first — a month paid short, or never paid (decision 2026-11, 1C). Each is
   * paid separately, so every month's money stays in that month.
   */
  earlierBalances?: EarlierBalanceDto[];
  /** Still held across all periods (funded, not yet released or refunded). */
  heldMinor: number;
  currency: string;
  funded: boolean;
  /**
   * When the parent is asked to pay: lead days before the first lesson the money
   * in does not cover (the month's first lesson when nothing is paid; after a
   * half payment, the lesson the rest pays for).
   */
  dueOn: string | null;
  /**
   * What "Pay half" charges — set only while it is on offer: no payment made for
   * the month yet, and half pays for at least the next unpaid lesson in full.
   * Null otherwise. Optional so an older API answers without it.
   */
  halfMinor?: number | null;
  /** A payment is in for this month and some of it is still owed: the choice is "Pay the rest". */
  paidInPart?: boolean;
  /** The first lesson this month the money in does not cover (ISO), or null. */
  firstUncoveredAt?: string | null;
  firstSessionOn: string | null;
  /**
   * Money is still owed and a lesson this month has been called off for it since
   * the family last paid. Not "the month has started": a family that paid half
   * has had lessons this month, and owes the rest only before the next one.
   */
  overdue: boolean;
  /** Paid for but never delivered — carried forward against the next month. */
  creditMinor: number;
  /**
   * Delivered sessions with no funded hold behind them. Since every lesson is paid
   * for before it happens (decision 2026-11) this only counts work from before
   * that rule, or a lesson whose payment was later refunded.
   */
  unfundedSessions: number;
  unfundedMinor: number;
  /**
   * The next lesson still on the timetable (ISO), whether the money already in
   * covers it, and when it is called off if it is still unpaid then
   * (`LESSON_PAYMENT_CUTOFF_HOURS` before it starts). All null when nothing is
   * coming up. Optional so an older API can answer without them.
   */
  nextLessonAt?: string | null;
  nextLessonPaid?: boolean | null;
  callOffAt?: string | null;
  /**
   * Derived, never stored: lessons are being called off because they are not
   * paid for, and the next one is not paid for either. Paying lets the next
   * lesson go ahead.
   */
  paused: boolean;
  /**
   * While `paused`: the day the arrangement ends if nothing is paid —
   * `UNPAID_ARRANGEMENT_END_DAYS` after the first lesson that was called off.
   * Null otherwise.
   */
  endsOn?: string | null;
  /**
   * The contract's own status. Both parties can read this endpoint, so it is the
   * one place a shared screen can tell whether an arrangement is live, ended, or
   * frozen by a safeguarding review — which changes what ending it actually does.
   */
  contractStatus: ContractStatus;
  /**
   * The OTHER party's name — set only by the list endpoint (`GET /me/escrow`), so a
   * prompt can name a person instead of a contract UUID. Both parties read this
   * endpoint, so for a parent it is the tutor and for a tutor it is the parent;
   * it was called `teacherName`, which silently read as the wrong person on the
   * tutor's own screen. Same term the inbox already uses for the same idea.
   */
  counterpartName?: string | null;
  /** Ward FIRST names only — the minimum a parent needs to recognise the contract. */
  wardNames?: string[];
}

/** An earlier month that still owes for lessons already taught. */
export interface EarlierBalanceDto {
  /** 'YYYY-MM' */
  period: string;
  amountMinor: number;
}

/** A row in the admin unfunded-contracts queue. */
export interface UnfundedContractDto {
  contractId: string;
  parentId: string;
  teacherId: string;
  period: string;
  dueMinor: number;
  fundedMinor: number;
  /** Still to pay for this month (see `ContractEscrowDto.outstandingMinor`). */
  outstandingMinor: number;
  /** Owed for earlier months, summed (see `ContractEscrowDto.earlierBalances`). */
  earlierBalanceMinor: number;
  currency: string;
  overdue: boolean;
  paused: boolean;
  unfundedSessions: number;
  unfundedMinor: number;
  /**
   * How much MORE escrow is needed before every outstanding lesson can be paid.
   *
   * A superset of `unfundedMinor`: that counts only lessons NO hold covers. This
   * also counts a lesson whose hold holds less than its value — unpayable, and
   * invisible until settlement refuses it. Reported so ops can chase it.
   */
  shortfallMinor: number;
}

/**
 * Sua's cash position at the payment gateway.
 *
 * Teacher payouts are gateway transfers drawn from this balance, so it is the
 * hard ceiling on what the platform can pay out. Every figure is integer minor
 * units (pesewas).
 */
export interface TreasuryPositionDto {
  currency: string;
  /**
   * What the gateway says it holds. `null` when it could not be established —
   * which is NOT zero, and must never be read as "no money". `readError` says why.
   */
  balanceMinor: number | null;
  readAt: string;
  readError: string | null;
  /**
   * What the books say should be there: `−momo_clearing`. Because every ledger
   * transaction balances, this equals everything Sua is holding — escrow, tutors'
   * wallets, refunds owed and Sua's own revenue.
   */
  expectedMinor: number;
  /** balance − expected. `null` when the balance could not be read. */
  driftMinor: number | null;
  /** Escrow + tutor wallets + refunds owed. Excludes Sua's own revenue. */
  owedToOthersMinor: number;
  /** What every tutor could withdraw today, if they all asked at once. */
  withdrawableNowMinor: number;
  escrowHeldMinor: number;
  refundsOwedMinor: number;
  /** Sua's own earnings sitting in the same balance — headroom, not an obligation. */
  platformRevenueMinor: number;
  /**
   * Tutor payouts sent by hand from Sua's own mobile money number BEFORE such
   * payments were booked as Sua's own money (2026-11-14). Those were booked as if
   * they left the gateway, so it still holds this much more than the books
   * expect. Moving that much from the gateway to the company number closes it —
   * and that move must NOT be recorded as a movement, since the books already
   * think the money left. Hand payouts since then are booked
   * `teacher_wallet −X / platform_revenue +X` and never show here.
   */
  legacyHandPaidMinor: number;
  /**
   * The gateway's fees booked so far as an expense, on incoming charges and on
   * outgoing payouts. Compare them with the gateway's own dashboard: a total that
   * stays at zero after real money has moved means the fee could not be read
   * (nothing is booked rather than a guess), and the drift will show it.
   */
  chargeFeesBookedMinor: number;
  payoutFeesBookedMinor: number;
}

/**
 * Money Sua itself moves in or out of the gateway balance — its earnings taken
 * out to the company bank account or mobile money number, or a top-up put in so
 * withdrawals don't fail. Recorded so the treasury's unexplained figure keeps
 * meaning something: unrecorded, every such move looks like money gone missing
 * (or money nobody can account for).
 */
export const TREASURY_MOVEMENT_DIRECTIONS = ['out', 'in'] as const;
export type TreasuryMovementDirection = (typeof TREASURY_MOVEMENT_DIRECTIONS)[number];

export interface RecordTreasuryMovementRequest {
  /**
   * Minted by the client once per intended move (when the dialog opens). A
   * retry or a double-click with the same id records the move once.
   */
  requestId: string;
  direction: TreasuryMovementDirection;
  amountMinor: number;
  /** The gateway's (or bank's) reference for the move, so it can be found again. */
  externalRef: string;
  /** Why the money moved. */
  note: string;
}

export interface TreasuryMovementDto {
  /** The ledger transaction that recorded it. */
  id: string;
  direction: TreasuryMovementDirection;
  amountMinor: number;
  currency: string;
  externalRef: string | null;
  note: string | null;
  recordedBy: string | null;
  recordedByName: string | null;
  recordedAt: string;
}
