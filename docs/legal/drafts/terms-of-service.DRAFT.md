# DRAFT — Sua Terms of Service, proposed revision (rolling monthly arrangements)

> **This file is not published and not served.** The API and the website read only
> `docs/legal/terms-of-service.md`. Nothing here takes effect until it is copied over
> that file with a new version, which asks every user to accept again.
>
> **Purpose:** the Terms still describe the term-and-trial model and the one-week
> "unpaid lessons pause" rule. Since decision 2026-11 the code does something else:
> arrangements roll month to month with no trial, every lesson is paid for before it
> happens, and there is no cancellation fee. Review this **together with the Privacy
> Policy draft** (`privacy-policy.DRAFT.md`) and publish both at once, so people
> accept again only once.
>
> **To publish** (after legal review):
>
> 1. Archive the current text: copy `docs/legal/terms-of-service.md` to
>    `docs/legal/archive/terms/2026-09-10.md`.
> 2. Add the new version to `POLICY_VERSION_HISTORY` in `@sua/shared`.
>    `policy-archive.spec` fails the build if either step is missed.
> 3. Replace `terms-of-service.md` with the text below the line. Set its front-matter
>    `version` and the `**Version …**` line to the publication date.
> 4. Set `POLICY_VERSION_TERMS` to that date on Render, and in both env templates.
> 5. Add a `terms@<date>` entry to `CHANGE_SUMMARIES` in
>    `mobile/packages/mobile-core/src/legal/reconsent.tsx` (draft wording at the end).
>
> Two-part payment (paying a month in two halves) has shipped, so section 5 below
> already carries it.
>
> Online lessons in a **Google Meet room Sua sets up** (decision 2026-12) are in
> section 6 below. Publish on the same day as `MEETING_ROOM_PROVIDER=google` is
> switched on — see step 8 in the Privacy Policy draft.

## What changed, and why

| § | Change | Why (what the code does) |
| --- | --- | --- |
| 5 | **Every lesson is paid for before it happens**; money covers lessons in date order | `EscrowService.unpaidUpcoming` asks the same plan settlement pays from |
| 5 | Replaces "lessons continue, then pause after about a week unpaid" with: **called off 3 hours before** if still unpaid, both sides told, nothing charged | `EscrowLifecycleService.callOffUnpaid` (`LESSON_PAYMENT_CUTOFF_HOURS` = 3) |
| 5 | **Ends after 14 days** of called-off lessons with nothing paid; money left is refunded | `endIfUnpaid` (`UNPAID_ARRANGEMENT_END_DAYS` = 14) |
| 6 | Removes "a device the parent has paired for their child" | Device check-in is off (decision 5A) and the API refuses it |
| 6 | **Online lessons happen in the Google Meet room Sua sets up**, nowhere else; the link is not to be shared and lessons are not to be recorded | `MeetingRoomService` (migration 0020): a room per online arrangement, locked when it ends or the tutor is suspended. Moving a lesson to another app takes it outside Sua's payment protection and safeguarding |
| 7 | **Month to month**, no minimum term and **no trial** | Confirmation starts the arrangement `active` with no trial and no end date |
| 7 | **Stop after this month** without the other side agreeing; undo until then | `ContractStopService` |
| 7 | **No cancellation fee** (the one-lesson fee after the trial is gone) | `AmendmentsService.applyCancellation` always settles with no penalty |
| 10 | Says contact details are hidden from reviews, and that anyone can **report a review** and a person decides | `maskPii` on review text (write and read); `ReviewModerationService` — reports never hide a review by themselves (Apple guideline 1.2) |

## Questions for the reviewer

1. The 3-hour call-off and the 14-day end are new obligations on the family. Are they
   fair and clear enough under Ghana's consumer-protection rules, and should the
   figures appear in the Terms or only "as shown in the app"?
2. Section 7 lets either side stop at the end of the month without notice beyond the
   rest of the month. Is that enough notice for a tutor's income, or should a tutor's
   stop need longer?
3. The booking fee is still non-refundable once a tutor is matched. With no minimum
   term, a family could pay it and stop after a month. Is that acceptable?
4. Section 6 requires online lessons to happen only in Sua's room and forbids
   recording a lesson. Joining Google Meet also means using Google's service. Should
   the Terms refer people to Google's own terms for that, or is naming Google as a
   processor in the Privacy Policy enough?

## Draft "What changed" text for the re-accept screen

> Arrangements now run month to month, with no minimum term, no trial and no
> cancellation fee. Every lesson is paid for before it happens: a lesson still unpaid
> 3 hours before it starts is called off, and you are not charged for it.
> Online lessons happen in a Google Meet room Sua sets up for you.

---

# Sua Terms of Service

**Version YYYY-MM-DD**

These terms govern your use of Sua, a verified home-tutoring marketplace for Ghana operated by Nesisoft. By creating an account you agree to them.

## 1. What Sua is

Sua connects families with verified private tutors, handles scheduling and attendance, and holds payment safely until a lesson has actually been delivered.

**Sua is a marketplace, not a school and not an employer.** Tutors are independent providers, not our staff. We verify them, we set the rules they must follow, and we remove them when they break those rules — but the teaching itself is between the tutor and the family.

## 2. Who can use it

You must be 18 or over to hold an account. **Children do not have accounts.** A parent or guardian adds a child to their own account and remains responsible for them.

You must give accurate information. Tutors must complete identity and qualification checks before they can be booked.

## 3. Tutor verification

Before a tutor appears in search we check their identity against their Ghana Card, review their qualifications, take references, and require them to sign a child-safety declaration.

Verification means we have carried out these checks in good faith. **It is not a guarantee of any tutor's conduct or teaching quality.** Families should stay involved: be present or nearby for in-person lessons where you can, and tell us immediately if anything concerns you.

## 4. Booking and the booking fee

When you book, you pay a **booking fee** to have Sua find and confirm a match. The amount is shown before you pay.

The booking fee is **non-refundable** once paid. If you cancel a booking before a tutor is matched, we do not return it as cash — we **keep it as credit on your account** and apply it to your next booking. If we fail to find you a tutor, we refund it.

## 5. Paying for lessons — escrow

Lessons are paid for **a month at a time, in advance**, and the money is held in **escrow**. It is not the tutor's until a lesson has been delivered and confirmed.

- You are asked to pay a few days before the month's first lesson.
- You can pay a month in **two halves**. The first half pays for the month's first lessons, in date order; the rest is due 3 days before the first lesson the first half does not cover. A month is paid in at most two payments.
- **Every lesson is paid for before it happens.** Money you have paid covers your lessons in date order. A lesson is not paid for if the money in does not cover it.
- After a lesson is logged, there is a short window in which you can raise a problem. If you do not, the money is released to the tutor.
- **Sua takes a commission** from each released payment. The rate is fixed when your arrangement is confirmed and does not change during it.

### If a lesson is not paid for

A lesson that is still not paid for **3 hours before it starts is called off**. We tell you and your tutor, so the tutor does not travel to it. You are **not charged** for a called-off lesson. Paying lets the next lesson go ahead.

If lessons keep being called off and nothing is paid for **14 days** after the first one, the arrangement **ends**. Any money left in it is refunded to you, and the tutor is paid for every lesson they taught.

## 6. Attendance

A lesson is opened by **both sides confirming** they are present — the tutor and the parent. This is what protects everyone: a family is never charged for a lesson that did not happen, and a tutor is never denied payment for one that did.

- **If nobody is home**, the tutor may record it. A part of the lesson fee is released to them as compensation for the wasted trip. The amount is shown in the app.
- **If the tutor does not arrive**, you are not charged for that lesson.

**Online lessons** happen in a **Google Meet room Sua sets up** for your arrangement. It appears on each online lesson in the app, for the tutor and the family, and on the one-time link a parent can send their child. A child does not need a Google account.

- **Use only that room.** Moving a lesson to another app or call takes it outside Sua: no verified attendance, no payment protection, no dispute route and no safeguarding.
- **Do not share the link.** Anyone who has it can join. If it has been shared with someone it should not have been, tell us and we will replace the room.
- **Do not record a lesson**, by any means, unless everyone in it — and, for a child, their parent — has agreed.
- We close the room when the arrangement ends, and at once if a tutor is suspended.

## 7. Changing or ending an arrangement

Either side can propose a change — the schedule, the delivery mode, or the rate. **A change takes effect only when the other side agrees.** A rate change never applies to a month already paid for.

An arrangement **runs month to month**. There is no minimum term and no trial period, and it carries on until one side stops it.

- **Stopping after this month.** Either side can choose to stop at the end of the current month, without the other agreeing. Lessons carry on until then, and the other side is told. Whoever chose it can change their mind until that day.
- **Stopping now.** Either side can ask to end the arrangement straight away, and the other side is asked to agree.
- **There is no cancellation fee**, whoever ends it and whenever. Money for every lesson that has not happened is refunded to the family, and lessons already delivered are paid for.
- Sua ends an arrangement whose lessons have gone unpaid for 14 days, as set out in section 5.

Refunds are returned to you by mobile money. This can take a few working days.

## 8. Disputes

If something goes wrong with a lesson, either side can raise it within the window shown in the app. Payment for that lesson is **frozen** while we look at it.

We review what the system recorded — check-in times, the session log, and the conversation between you — and decide. We may refund in full, refund in part, or release payment to the tutor. **Our decision is final within the platform**, which does not affect any legal rights you have outside it.

## 9. Conduct and child safety

This section is not negotiable.

**Tutors must:** behave professionally at all times; never be alone with a child in a way that a parent has not agreed to; never contact a child privately outside Sua; never use physical discipline; and report any concern about a child's welfare to Sua immediately through the app.

**Families must:** provide a safe place to learn, treat tutors with respect, and pay for lessons delivered.

**Everyone must:** keep bookings, lessons and payment inside Sua.

Our chat automatically hides phone numbers and email addresses, so the written
record stays clean and reviewable. When a booking is **confirmed** we share the
two parties' phone numbers with each other, and — for in-person lessons — the
family's lesson location with the tutor, because a tutor has to be able to find
the door and either side has to be able to call if something changes. That
sharing ends when the arrangement ends.

**Do not take the arrangement off Sua.** If you met through Sua, keep the
booking and the payment here for as long as you are working together. This is
not only about our fee — off-platform, the family has no escrow, no refund
route, no verified check-in and no way to raise a safeguarding concern with us,
and the tutor has no guarantee of being paid, no compensation for a wasted trip,
and no record that they were ever there. If a tutor asks a parent to pay them
directly, the parent should tell us. Persistently taking families off-platform
can cost a tutor their place on Sua.

**Contact details are for arranging lessons.** Use the number and location you
are given to run the lessons you agreed — not to market other services, not to
pass to anyone else, and not to contact a family after your arrangement has
ended. Misusing them is a breach of these Terms and, where a child is involved,
a safeguarding matter.

**Taking lessons off the platform to avoid commission is a breach of these terms.** It also removes every protection Sua provides: escrow, verified attendance, dispute resolution, and safeguarding.

We can suspend or remove any account, immediately and without notice, where a child's safety is in question.

## 10. Reviews

Parents can review a tutor after lessons have been delivered. Reviews must be honest and about the teaching. We may remove a review that is abusive, defamatory, or contains personal information. Phone numbers and email addresses are hidden from reviews automatically.

Anyone can report a review they think breaks these rules. A person at Sua looks at every report and decides whether the review stays up; a report does not take a review down by itself. If we take down a review you wrote, we tell you.

## 11. Money we hold

Money in escrow or in a tutor's Sua wallet is held for you; it is not a bank deposit and it does not earn interest. Tutors can withdraw their balance to mobile money.

## 12. Our responsibility

We provide Sua with reasonable care and skill, but not on the basis that it will never be unavailable or never make a mistake.

**We are not responsible for the teaching itself**, for the conduct of any user, or for anything that happens in a family's home. Where we are liable to you, our liability is limited to the fees you have paid to Sua in the three months before the claim.

Nothing here limits liability that cannot be limited by Ghanaian law — including for death or personal injury caused by negligence, or for fraud.

## 13. Your account

You can delete your account in the app. We will tell you if something has to be settled first — money still in your wallet, or a lesson arrangement still running.

We may suspend or close an account that breaches these terms.

## 14. Changes to these terms

We may update these terms. If a change materially affects you, we will tell you in the app and ask you to agree. Each version is dated, and we record which version you agreed to.

## 15. Law

These terms are governed by the laws of the Republic of Ghana, and the courts of Ghana have jurisdiction.

---

> **⚠️ NOT YET LEGALLY REVIEWED.** This document was drafted to describe how the Sua platform actually behaves. It has **not** been reviewed by a qualified Ghanaian lawyer and must be before the pilot. Confirm in particular: the operating entity's registered details, whether holding customer funds in escrow requires authorisation from the Bank of Ghana, the enforceability of the liability cap and of the "decision is final" dispute wording, consumer-protection requirements, and the tutors' independent-contractor status.
