# DRAFT — Sua Privacy Policy, proposed revision (decision 2B)

> **This file is not published and not served.** The API and the website read
> only `docs/legal/privacy-policy.md`. Nothing here takes effect until it is copied
> over that file with a new version, which forces every user to accept again.
>
> **Purpose:** one corrected version, reviewed by a lawyer together with the open
> checklist, and published **before the pilot opens** — when almost nobody has to
> re-accept. Decision 2B, approved 2026-11.
>
> **To publish** (after legal review):
>
> 1. Archive the current text: copy `docs/legal/privacy-policy.md` to
>    `docs/legal/archive/privacy/2026-09-10.md`.
> 2. Add the new version to `POLICY_VERSION_HISTORY` in `@sua/shared`.
>    `policy-archive.spec` fails the build if either step is missed.
> 3. Replace `privacy-policy.md` with the text below the line. Set its front-matter
>    `version` and the `**Version …**` line to the publication date.
> 4. Set `POLICY_VERSION_PRIVACY` to that date on Render, and in both env templates.
> 5. Add a `privacy@<date>` entry to `CHANGE_SUMMARIES` in
>    `mobile/packages/mobile-core/src/legal/reconsent.tsx`. That is the "What changed"
>    text people see on the re-accept screen. Draft wording is at the end of this file.
> 6. Only after it is published: set the three `APNS_*` keys on Render, so iPhone push
>    can go live (Apple is named below).
> 7. **Publish it together with the revised Children's Data Notice**
>    (`docs/legal/drafts/childrens-data-notice.DRAFT.md`) and the Terms, so people
>    are asked to agree once.
> 8. **On the same day**, once it is published: set `MEETING_ROOM_PROVIDER=google` on
>    Render, so Sua starts creating Google Meet rooms for online lessons (Google Meet is
>    named below). Not before: until it is published, the policy does not name Google
>    Meet and the API warns at boot. Not long after: until the setting is on, the text
>    below says Sua provides rooms that tutors are in fact still providing. Run
>    `meet:test` first (see `docs/SUA-DEPLOYMENT.md`).

## What changed, and why

Every change below brings the text up to what the platform already does, or does
after decisions 1C, 3B, 4B, 5A, 6B and 7B. None of them adds a new purpose. The one
exception is Google Meet for online lessons (decision 2026-12), which adds Google as a
processor for the calls themselves; it takes effect the day this is published.

| § | Change | Why (what the code does) |
| --- | --- | --- |
| 2 Everyone | Adds the **IP address** recorded when you accept a document or sign a declaration, and the short-lived address-keyed rate-limit counter | `consents.source_ip` and `safety_declarations.signature_ip` are stored as evidence of consent; the policy never mentioned IP addresses at all |
| 2 Everyone | Adds the **copy the app keeps on your phone** | The apps keep your profile (a parent's includes their address), your children's details and your lesson list on the device for up to 24 hours so they open instantly. Deleted at sign-out (`query/persist.ts`) |
| 2 Parents | Adds a child's optional **age** and **school name** | Both are collected on the Add-a-child form (`wards.age`, `wards.school_name`); §2 listed only name and class |
| 2 Children | **Removes device pairing**; describes the one-time join link instead | Pairing was withdrawn from the Parent app, and is now refused by the API as well (decision 5A). The student join link for online lessons is what exists |
| 2 Children | Says what a tutor sees: a child's **first name and class** | True since the per-session model; the Children's Data Notice already says it |
| 2 Sessions, 3, 4 | **Online lessons run in a Google Meet room Sua creates**: Google carries the lesson's video and sound and keeps a meeting log for Sua's account; Sua does not record lessons | Decision 2026-12: Sua creates a room for each online arrangement from its Google Workspace account and locks it when the arrangement ends or the tutor is suspended (`MEETING_ROOM_PROVIDER=google`, migration 0020). Before, the tutor's own room was used and Sua was not involved in the call |
| 4 | **Google (Firebase)** receives the notification text, not only the token | A push carries a title, a body and data that can include a child's first name, the other party's name and a lesson time (`pushData`) |
| 4 | **Hubtel**'s row says the SMS text can include the same | Reminder SMS read e.g. "Sua: Kojo's in-person lesson with Ama is today at 4:00pm." |
| 4 | Names **Apple** for iPhone push | Required before the `APNS_*` keys are set; until then iPhones get no push |
| 4 | Names the hosting providers: **Render**, **Supabase**, **Upstash**, and the file-storage provider | "Cloud storage and hosting providers" did not say who. See the review note on storage |
| 7 | **Withdrawing consent** says what it means | Withdrawing the Terms or Privacy Policy is closing the account (4B). Withdrawing a child's data consent is removing the child (3B). The API refuses a bare withdrawal of either and names that route |
| 8 | Keeps "identity documents are **encrypted**", now with "by Sua" | True since 2026-11-20: the app sends each document to Sua, which encrypts it (AES-256-GCM, the same key as the Ghana Card number) before storing it, and decrypts it only for the staff reviewing it. Documents uploaded before then are encrypted by a one-off run (`kyc:encrypt`). The 2026-09-10 text already said documents were encrypted; until 2026-11-20 that was not yet true. See review note 7 |
| 8 | Keeps "access to safeguarding reports is logged" | It was not true until now: opening a welfare report's account wrote no log. It does now (`welfare_report.opened`) |
| 9 | Says that a revised **Children's Data Notice** is accepted again, per child | Decision 3B |

**Deliberately not changed:** the profile-photo and pin-correction rows. Both are
covered by the existing review notes at the end of the published policy. Keep them on
the checklist.

---

## Proposed text

```markdown
---
title: Privacy Policy
version: YYYY-MM-DD
---

# Sua Privacy Policy

**Version YYYY-MM-DD**

Sua is a verified home-tutoring marketplace for Ghana, operated by Nesisoft. This policy explains what personal data we collect, why, who we share it with, and the rights you have under Ghana's **Data Protection Act, 2012 (Act 843)**.

We have written it to describe what the Sua platform actually does. If something here does not match your experience, tell us — that is a bug in one or the other.

## 1. Who we are

Nesisoft is the data controller for personal data processed through Sua. You can reach us through the Sua app or at the contact details published on our website.

## 2. What we collect, and why

### Everyone

| Data | Why we need it |
| --- | --- |
| Mobile number | It is how you sign in. We send a one-time code by SMS; we do not use passwords. |
| Name | So the other party knows who they are dealing with. |
| Account role (parent or tutor) | Determines what you can see and do. |
| Device push token | To notify you about sessions, payments and messages. |
| Notifications and in-app messages | To deliver the service and to review a dispute or safeguarding concern. |
| **IP address when you accept a document or sign a declaration** | Recorded with that acceptance, as evidence of what you agreed to and when. |
| **IP address, for a minute at a time** | To limit how often one address can call Sua, which protects sign-in from abuse. The counter expires within a minute. |

**A copy on your phone.** To open quickly, the Sua app keeps a copy of your profile (for a parent, that includes the address you gave us), your children's details and your lesson list on your phone for up to 24 hours. It never keeps your messages, your payment records, other people's contact details or where a lesson takes place there. Signing out deletes it.

### Parents

| Data | Why we need it |
| --- | --- |
| **Approximate area** (a coarse geographic code, about 5km) | To match you with tutors nearby. This is all that is used in search, and all any tutor can see before you are matched. |
| **Lesson location** (the exact spot you pin on the map) | Only if you book **in-person** lessons — so your tutor can find you. You choose the spot; we never take it in the background. It is shown **only to the tutor you are matched with**, only while that arrangement is live, and every time they view it we record that they did. If that tutor has been to you and thinks the pin is slightly wrong, they can propose a corrected spot: we hold their proposal until **you** accept or decline it, and your pin does not move unless you accept. See §3a. |
| Your children's name and class, and — if you choose to give them — their age and school | So a tutor knows who they are teaching and at what level. A tutor sees only a child's **first name** and class. |
| Payment records (references, amounts, status) | To take payment, hold it in escrow and refund it. |

### Tutors

| Data | Why we need it |
| --- | --- |
| Ghana Card number | To verify your identity. **Stored encrypted**; never shown back to you or to anyone else in full. |
| Identity and qualification documents | To verify you are who you say you are and are qualified to teach. **Encrypted by Sua** and held in private storage; only Sua verification staff can open them. |
| Referees' names and phone numbers | To carry out reference checks. |
| Subjects, levels, rates, availability, approximate area | To appear in search and to be booked. |
| **Your profile photo** (optional) | So families can see who they are inviting into their home. You choose whether to add one, you can remove it at any time, and families see your initials until you do. Every photo is checked by Sua staff before any family sees it; while a new one is being checked, the one already approved stays up. It is shown on your public tutor profile and in search results — the same places your name already appears. |
| Each version of the Child Safety policy you sign, and when | So we can show which version of the rules you agreed to. |
| Mobile money number | To pay you. |

### Sessions

| Data | Why we need it |
| --- | --- |
| Check-in and check-out times and device information | To confirm a lesson actually happened before money moves. |
| **Location at check-in** | A one-off signal that the tutor was at the lesson. **It is deleted automatically after 90 days** and is never used to track anyone. |
| Session logs (topics covered, homework, engagement) | So parents can see progress. |
| **Online lessons** | An online lesson happens in a **Google Meet room Sua sets up** for that arrangement. Google carries the video and sound of the call. **Sua does not record lessons**, and Meet's own recording is not available in these rooms (the Terms also forbid anyone recording a lesson). Google keeps a meeting log for Sua's account — who joined, under what name, from what kind of device, and for how long — which Sua can use to look into a disputed lesson. The room is closed when the arrangement ends, or at once if a tutor is suspended. |

### Children

Children do not have Sua accounts. What we hold about a child is provided by their parent or guardian, who gives **separate, explicit consent** for it, for each child, when they add the child. We hold only what the service needs: their name and class, their age and school if the parent chooses to give them, and their attendance and progress in lessons. If the notice that describes this changes, we ask the parent to agree again for each child.

In-person lessons are checked in from the parent's phone, not the child's. For an online lesson, a parent can send their child a one-time link that opens that one lesson and nothing else; it is tied to the parent's account, and the parent is told when it is used. In an online lesson the tutor sees and hears your child, and the call is carried by Google Meet. Your child does not need a Google account: Meet asks for a name, and a first name is enough — it is shown to everyone in the call.

## 3. Things we deliberately do not do

- We do not sell your personal data, ever, to anyone.
- We do not use your data for advertising or profiling.
- We do not track your location. The only location we hold is the approximate area **you** set, the lesson spot **you** pin yourself (plus any correction your own tutor has proposed and you have not yet answered), and a one-off check-in signal (see above). Neither app follows you around, and nothing runs in the background.
- We do not show your location or phone number to anyone you have not been matched with. Browsing tutors see a coarse area and nothing more.
- We do not show phone numbers or email addresses **in chat**. Messages are automatically redacted before they are stored, so the written record stays clean and reviewable. Numbers are shared once — deliberately and visibly — when a booking is confirmed (§3a).
- We do not record lessons. Meet's recording is not available in the rooms Sua sets up for online lessons, and the Terms forbid tutors and families recording a lesson.
- We do not read your messages routinely. An administrator can open a conversation **only** to investigate a dispute or a safeguarding concern, and every such access is logged.

## 3a. What your tutor can see, and when

[unchanged from version 2026-09-10]

## 3b. Why staying inside Sua protects you

[unchanged from version 2026-09-10]

## 4. Who we share data with

We share the minimum necessary with the providers that make the service work:

| Provider | What they receive | Why |
| --- | --- | --- |
| **Paystack** | Payment and payout details, including your mobile money number | To take payments and pay tutors |
| **Hubtel** | Your mobile number and the message text, which can include a child's first name, the other party's name and a lesson time | To send one-time codes and important SMS alerts |
| **Google (Firebase)** | Your device push token and the notification — its title and text, which can include a child's first name, the other party's name and a lesson time | To deliver push notifications to Android phones |
| **Apple** | The same, for iPhones | To deliver push notifications to iPhones |
| **Google (Google Workspace — Google Meet)** | For online lessons: the video and sound of the call while it happens, the name each person joins under (or their Google account, if they are signed in), and a meeting log of who joined, from what kind of device, and for how long | To run online lessons in a room Sua controls, so Sua can close it when an arrangement ends or a tutor is suspended |
| **Render** | Everything the platform processes, as it passes through | Hosts the Sua service and website |
| **Supabase** | The Sua database — the records described in §2 | Database hosting |
| **Upstash** | Sign-in codes and the phone numbers they are for, sign-in sessions, and short-lived rate-limit counters | Temporary data the service needs to run; it expires on its own |
| **[File-storage provider]** | Tutors' identity documents (encrypted by Sua, so the provider cannot read them) and profile photos, in private storage | File storage |

We also share data where the law requires it, or where it is necessary to protect a child from harm.

Some of these providers process data outside Ghana. Where that happens, we rely on the provider's contractual data-protection commitments.

## 5. Safeguarding

[unchanged from version 2026-09-10]

## 6. How long we keep things

[unchanged from version 2026-09-10, plus:]

- **The copy on your phone:** up to 24 hours, and deleted when you sign out.
- **Google's meeting log for online lessons:** kept by Google for Sua's account for the period Google Workspace sets; Sua does not copy it into its own records except to look into a disputed lesson.
- **Rate-limit counters:** about a minute.

## 7. Your rights under Act 843

You can:

- **See your data.** The app can produce a full export of what we hold about you.
- **Correct it.** Edit your details in the app, or ask us.
- **Delete your account.** You can do this yourself in the app. We will tell you if something has to be settled first — for example money still in your wallet, or a lesson arrangement still running.
- **Withdraw a consent** you previously gave. Sua cannot run an account without your agreement to our Terms and this policy, so withdrawing either means closing your account, and the app takes you through that. To withdraw consent for one child's details, remove that child in the app; a child who has had lessons stays on record until their arrangements end and your account is closed.
- **Complain.** To us first, and to Ghana's Data Protection Commission if we do not put it right.

## 8. Keeping data safe

Ghana Card numbers, identity documents and the written account of a safeguarding concern are **encrypted** by Sua before they are stored. Identity documents are kept in **private storage**: never public, and opened only through links that expire within minutes, issued to the staff reviewing them, and every opening is logged. Access to sensitive records is restricted to the staff who need it, and administrator access to conversations and to safeguarding reports is logged. Sign-in is by one-time code, so there is no password to steal.

No system is perfectly secure. If a breach affects your personal data, we will act on it and notify you and the Data Protection Commission as required.

## 9. Changes

If we change this policy in a way that affects you, we will tell you in the app and ask you to agree again where the law requires it. Each version is dated, and we record which version you agreed to. The same applies, for each child, to the notice about your children's data.

---

> **⚠️ NOT YET LEGALLY REVIEWED.** [the existing checklist, plus the points below]
```

## For the reviewer — please confirm

1. **File storage.** Replace `[File-storage provider]` with the provider actually
   configured (`STORAGE_ENDPOINT` on Render). Cloudflare R2 is the recommendation in
   the deployment runbook, but R2 is not confirmed as live.
2. **Sentry is not listed** because error monitoring is not switched on. The API
   warns at boot if `SENTRY_DSN` is set while this policy does not name Sentry.
   Turning it on needs Sentry added here first.
3. **IP addresses as personal data.** The new rows treat an IP address as personal
   data and give the purpose for each use. Please confirm the wording and the lawful
   basis.
4. **Cross-border transfers.** Render, Supabase, Upstash, Firebase, Apple and
   (probably) the storage provider process data outside Ghana. The existing sentence
   relies on each provider's contractual commitments. Please confirm that is enough
   under Act 843, and whether any registration with the Data Protection Commission
   needs to list them.
5. **Withdrawal (§7).** Treating "withdraw consent to the Terms or Privacy Policy" as
   closing the account assumes those rest on contract rather than consent alone.
   Please confirm, since it decides whether a bare withdrawal must remain possible.
6. **The phone copy (§2).** For up to 24 hours the app keeps on the device a parent's
   own profile (name, phone number and the address they gave), their children's full
   names, ages, classes and schools, and the lesson list (tutor names, times and any
   online-lesson link). It is in the app's cache folder, which phone backups do not
   copy, and is deleted at sign-out. Please confirm this disclosure is enough,
   especially for the children's details.

7. **Identity documents are now encrypted by Sua (since 2026-11-20).** The published
   2026-09-10 text already said so (§4 "Encrypted documents", §8 "identity documents
   … are encrypted"), but until 2026-11-20 only the Ghana Card *number* was; the files
   relied on the storage provider's own encryption at rest. Now each document is sent
   to Sua, encrypted with the same key as the Ghana Card number, and only then stored;
   it is decrypted only when a member of verification staff opens it, and each opening
   is logged. Documents uploaded earlier are encrypted by a one-off run. What this
   does **not** protect against: someone who gains control of Sua's own servers, where
   the key is kept. Please confirm the wording does not claim more than that. Separately,
   the published Identity Verification Notice says documents are "uploaded straight into
   private storage"; they now pass through Sua first (to be encrypted). That understates
   the protection rather than overstating it, so it is left for the notice's next
   revision rather than forcing every tutor to re-consent now.

8. **Google Meet for online lessons (decision 2026-12).** Sua becomes the organiser of
   every online lesson, through its Google Workspace account. Please confirm:
   - that Google Workspace's data-processing terms are enough to name Google as a
     processor here, for calls that include children, and for processing outside Ghana;
   - the retention of Google's meeting log (Workspace keeps Meet audit records for a
     period Google sets; confirm it in the admin console and state it here if it
     should be stated);
   - the safety trade-off: the room lets anyone with the link in without asking,
     because nobody from Sua is in the call to admit people and Business Starter has
     no co-hosts. The link is shown only to the two parties (and the child's one-time
     join page), never in an SMS or a notification, and the room is closed the moment
     the arrangement ends or the tutor is suspended. An admin can replace a room whose
     link was shared;
   - whether the Child Safety policy should also say "online lessons only in the Sua
     room". It is in the Terms now; changing the Child Safety policy asks every tutor to
     re-sign within 14 days, so it is proposed for that policy's next revision.

## Draft "What changed" text for the re-accept screen

> We've rewritten our Privacy Policy to say more precisely what Sua does: it now
> names every company that handles your data (including Apple, for iPhone
> notifications), says that a notification can include a child's first name, explains
> the copy the app keeps on your phone, and says what withdrawing your agreement means.
> It also says that online lessons now happen in a Google Meet room Sua sets up, which
> Sua can close when an arrangement ends — and that lessons are not recorded.
