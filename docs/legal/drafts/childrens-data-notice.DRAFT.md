# DRAFT — Sua Children's Data Notice, proposed revision (online lessons in Google Meet)

> **This file is not published and not served.** The API, the website and the apps read
> only `docs/legal/childrens-data-notice.md`. Nothing here takes effect until it is copied
> over that file with a new version.
>
> **Purpose:** decision 2026-12 has Sua set up a Google Meet room for every online
> arrangement (`MEETING_ROOM_PROVIDER=google`). The published notice says what we hold
> about a child and who sees it, but not that, in an online lesson, Google carries the
> child's video and voice for Sua. Before, the tutor's own video service carried the
> call and Sua was not part of it.
>
> **Publishing it asks every parent to agree again, once per child** (decision 3B: the
> re-accept screen lists the children whose consent is behind). Publish it **on the same
> day** as the Privacy Policy and Terms drafts, and switch `MEETING_ROOM_PROVIDER` to
> `google` that day — see step 8 in `privacy-policy.DRAFT.md`.
>
> **To publish** (after legal review):
>
> 1. Archive the current text: copy `docs/legal/childrens-data-notice.md` to
>    `docs/legal/archive/childrens-data/2026-01-01.md`.
> 2. Add the new version to `POLICY_VERSION_HISTORY.child_data` in `@sua/shared`.
>    `policy-archive.spec` fails the build if either step is missed.
> 3. Replace `childrens-data-notice.md` with the text below the line. Set its
>    front-matter `version` and the `**Version …**` line to the publication date.
> 4. Set `POLICY_VERSION_CHILD_DATA` to that date on Render, and in both env templates.
> 5. Add a `child_data@<date>` entry to `CHANGE_SUMMARIES` in
>    `mobile/packages/mobile-core/src/legal/reconsent.tsx` (draft wording at the end).

## What changed, and why

| § | Change | Why (what the code does) |
| --- | --- | --- |
| Online lessons (new) | The tutor sees and hears the child on video; **Google** carries the call for Sua; lessons are not recorded; no Google account needed; the room is closed when the arrangement ends or the tutor is suspended | `MeetingRoomService` (migration 0020) creates the room with recording, transcripts and notes off, and locks it on those events |
| Who can see it | Adds **Google**, for online lessons only | The call runs through Sua's Google Workspace account |

## Draft "What changed" text for the re-accept screen

> Online lessons now happen in a Google Meet room Sua sets up. Your child's tutor sees
> and hears them on video, Google carries the call for Sua, and lessons are not recorded.
> Your child does not need a Google account.

---

## Proposed text

```markdown
---
title: Children's Data Notice
version: YYYY-MM-DD
---

# Sua Children's Data Notice

**Version YYYY-MM-DD**

Children do not have Sua accounts. Everything we hold about a child comes from their parent or
guardian, who gives consent on the child's behalf when they add them in the Sua Parent app. This
notice explains exactly what that consent covers: what we hold about your child, who can see it,
and how to have it removed.

It sits alongside our Privacy Policy, which covers your own data and your rights.

This notice was first published on 13 November 2026.

## What we hold about your child

| What | Why |
| --- | --- |
| **Name** | So the tutor knows who they are teaching. |
| **Class level** (for example, JHS 2) | Tutors are matched and priced by level, so a child cannot be booked without one. |
| **Age** and **school** (both optional) | To help a tutor pitch lessons at the right level. |
| **Lessons attended** | To confirm each lesson happened before the tutor is paid. |
| **The tutor's lesson notes** (topics covered, homework set, how engaged your child was) | So you can follow your child's progress. These are collected into a monthly progress report. |

That is all. We **never ask for a photo of your child**, we do not contact your child directly,
and your child never signs in to Sua. If your child joins an online lesson from a link you send
them, they do not sign in either: the lesson is recorded against your account, and you are told
that they joined.

## Online lessons

An online lesson happens in a **Google Meet room Sua sets up** for your arrangement. In it, the
tutor **sees and hears your child** on video, and **Google** carries the call for Sua.

- **We do not record lessons**, and Meet's own recording is not available in these rooms.
- **Your child does not need a Google account.** Meet asks for a name, which everyone in the
  call can see — your child's first name is enough.
- Google keeps a short log for Sua's account of who joined, under what name, and for how long.
  We use it only to look into a lesson that is disputed or a safeguarding concern.
- **We close the room** when the arrangement ends, and at once if a tutor is suspended, so it
  cannot be used to reach your child afterwards.
- Do not share the link: anyone who has it can join. If it has been shared, tell us through
  Help and we will replace the room.

## Who can see it

- **The tutor you are matched with** sees your child's **first name** and **class level**, and
  the lessons and notes for that arrangement. They do not see your child's age, school or
  surname anywhere in the app.
- **Nobody browsing Sua** sees anything about your child. Tutors looking for families see a
  coarse area and nothing more.
- **Sua staff** can see what is needed to run the service, settle a dispute, or look into a
  safeguarding concern.
- Lesson reminders and some other messages — including text messages — may mention your child's
  first name. Text messages are delivered by the SMS provider named in the Privacy Policy.
- **Google** carries online lessons for Sua (see above), and receives your child's video, voice
  and the name they join under while a lesson is happening.

We do not sell your child's data, use it for advertising, or build a profile of your child.

## If someone is worried about your child

A tutor or a parent can report a concern about a child's welfare through the app. The written
account is **encrypted** and is opened only by the staff reviewing it. We may share a concern
with the police, social services or another competent authority where a child's safety
requires it, and we do not always tell the family first — in a genuine child-protection
situation, doing so can put a child at greater risk.

## How long we keep it, and how to have it removed

- **You can remove a child** from the Children screen in the app at any time before they have
  been booked for lessons. Their details are deleted. We keep the record that you gave consent —
  that is proof you were asked — but it no longer points at your child.
- **Once a child has been booked**, their details stay with those lesson and payment records,
  which must continue to add up for accounting and for any dispute, so the child can no longer
  be removed on their own. Deleting your account erases them, as below.
- **When you delete your account**, your child's name, age and school are erased from their
  record. Lesson notes, messages and notifications from your time on Sua are kept with the
  anonymised lesson records, and may still mention your child's first name.

You can correct your child's details yourself in the app. If you want to withdraw your consent
or ask about anything here, contact us through Help in the app or on our website.

---

> **⚠️ NOT YET LEGALLY REVIEWED.** [the checklist below, plus:] Confirm that a child being seen and
> heard by video through Google Meet, organised from Sua's Google Workspace account, is covered by
> the parent's consent as worded here; that Google Workspace's data-processing terms are enough for
> calls that include children, processed outside Ghana; and whether the room's "anyone with the
> link can join" setting (needed because nobody from Sua is in the call to let people in) is an
> acceptable risk given the controls above.
>
> **⚠️ NOT YET LEGALLY REVIEWED.** This notice was drafted to describe what the Sua platform
> actually does with a child's data. It has **not** been reviewed by a qualified Ghanaian
> lawyer and must be before the pilot. Confirm in particular: who may give consent for a child
> under Act 843 and the Children's Act, 1998 (Act 560) — and whether an older child should be
> asked as well; whether a child's lesson notes and progress reports need a shorter retention
> period than the accounting records they sit beside; whether erasure should also remove a
> child's first name from the lesson notes, messages and notifications it currently leaves in
> place (it clears only the child's own record today); and the circumstances in which a concern
> may or must be shared with an authority without telling the family.
>
> **Also confirm — consents recorded before this notice existed.** Parents have been asked to
> consent on their child's behalf since version 2026-01-01, with the one-line statement *"I
> consent, on my child's behalf, to Sua processing the minimal data needed to match and
> deliver tutoring."* This notice was published on 13 November 2026 under that same version so
> it sets out, in full, the processing those consents were given for, and it does not ask
> anyone to consent again. If a reviewer takes the view that a consent given before the full
> notice was published is not informed consent, the remedy is to publish this notice under a
> new version and build a way for parents to renew it (there is none today) — weigh that
> against consent fatigue, which is itself an Act 843 concern.
>
> **Also note — the Privacy Policy understates two things this notice states.** Its §2
> "Parents" table lists a child's "first and last name, and school class", but the app also
> asks for an optional **age** and **school**. And its §2 "Children" paragraph says a parent
> can pair a child's own device and revoke it — the pairing screen was withdrawn from the
> Parent app (2026-11) because a paired device could open a lesson that nobody present could
> close. Correcting either is a change to the Privacy Policy's wording.
```
