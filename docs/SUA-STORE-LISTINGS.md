# Sua — Store listings and store forms

Everything to paste into **Google Play Console** and **App Store Connect** for **Sua Parent** and **Sua Tutor**:
the listing text, Google's **Data safety** form, Apple's **App Privacy** answers, the content and age ratings, and
the other declarations each console asks for.

> Companion to [SUA-STORE-SUBMISSION.md](SUA-STORE-SUBMISSION.md), which covers accounts, builds and submission.
> The reviewer note (demo accounts and sign-in code) is in its §5.

**Every answer here was worked out from what the code does**, as of 2026-12-18, rather than from what a tutoring app
usually does. If the product changes what it collects, change this file in the same pull request. The parts most
likely to go stale are marked ⚠️.

---

## 0. What is still needed before you can paste this

| Item | Where it comes from | Status |
| --- | --- | --- |
| Support email | Already live: `SUPPORT_EMAIL` on Render, shown at `https://sua.nesisoft.com/help.html` | ✅ |
| Privacy Policy URL | `https://sua.nesisoft.com/legal/privacy.html` | ✅ |
| **Account-deletion URL** (Google requires it) | `https://sua.nesisoft.com/delete-account.html` — live. It promises a request made without the app is finished **within 30 days** (confirmed 2026-12-18); the steps are in [SUA-DEPLOYMENT.md](SUA-DEPLOYMENT.md) §11 | ✅ |
| Screenshots | §6: none exist yet | ❌ |
| Play feature graphic (1024×500) and Play icon (512×512) | §6 | ❌ |
| Copyright holder's legal name | **Nesisoft** (confirmed 2026-12-18) | ✅ |
| Demo accounts + `APP_REVIEW_CODE` | [SUA-STORE-SUBMISSION.md](SUA-STORE-SUBMISSION.md) §5 | ❌ |

**Make both apps available in Ghana only.** Sua serves Ghana, its payments, SMS and phone numbers are Ghanaian, and
it is the honest answer to "where can this be used". It also keeps the listings clear of rules that only bite where
the apps are distributed (for example the EU's trader-status declaration on the App Store).

---

## 1. Sua Parent — listing text

Character counts are given against each store's limit; they were checked when this file was written.

### Google Play

**App name** (30): `Sua Parent – Find a Tutor` (25)

**Short description** (80):

```
Book verified home and online tutors for your child, by class and close to you.
```

(79)

**Full description** (4000) — the same text works for the App Store description:

```
Sua helps Ghanaian families find a verified tutor for their child, book regular lessons, and pay safely.

FIND A TUTOR YOU CAN TRUST
• Every tutor is checked before families can see them: Ghana Card, qualifications, two referees, and a signed child-safety declaration.
• Search by your child's class, from Primary to SHS, and see who teaches near you.
• See each tutor's subjects, experience, languages, rates and reviews from other parents.

BOOK LESSONS THAT FIT YOUR WEEK
• Choose the days and time that suit you, within the tutor's availability.
• In person at home, or online by video.
• One lesson can cover up to three subjects at your child's level.
• Book for more than one child with the same tutor, with a discount for brothers and sisters.

PAY SAFELY THROUGH SUA
• Pay with mobile money (MTN, Telecel, AirtelTigo) or card, through Paystack.
• You pay for each month's lessons in advance, in one payment or in two halves.
• Your money is held by Sua and only goes to the tutor after the lesson has happened.
• Something wrong with a lesson? Report it, and payment to the tutor waits while Sua looks into it.
• Stop at the end of any month. There is no long contract.

KNOW EACH LESSON HAPPENED
• The tutor checks in at your door with a QR code that you scan, so there is a record of when they arrived and when they left.
• Online, your child can join with a link — no account needed.
• Get a progress report every month, built from the tutor's notes on each lesson.

STAY IN CONTROL
• Message your tutor in the app.
• Your exact location is only shared with the tutor you book, and only while lessons are running.
• Report a concern about your tutor, or about a child's safety, at any time.
• Download your data or delete your account from the app.

Sua is run by Nesisoft in Accra. Help: sua.nesisoft.com/help.html
```

(about 1,830 characters)

**Category:** Education. **Tags:** Education, Tutoring (pick from Play's list).

**Contact details:** email = the support email · website = `https://sua.nesisoft.com` · phone = optional (the support
number, if you want it public).

### App Store

| Field | Text | Length |
| --- | --- | --- |
| Name (30) | `Sua Parent` | 10 |
| Subtitle (30) | `Verified home tutors in Ghana` | 29 |
| Promotional text (170) | `Find a verified tutor for your child, book weekly lessons at home or online, and pay safely — the tutor is only paid once the lesson has happened.` | 146 |
| Keywords (100) | `tutor,tutoring,home tutor,lessons,teacher,Ghana,JHS,SHS,BECE,WASSCE,maths,homework,Accra,Kumasi` | 95 |
| Description (4000) | The Play full description above | |
| Primary category | Education | |
| Secondary category | Lifestyle (optional) | |
| Support URL | `https://sua.nesisoft.com/help.html` | |
| Marketing URL | `https://sua.nesisoft.com` | |
| Privacy Policy URL | `https://sua.nesisoft.com/legal/privacy.html` | |
| Copyright | `2026 Nesisoft` | |

Apple searches the name, subtitle and keywords together, so the keywords leave out words already in those two
("Sua", "Parent", "verified", "home", "Ghana" appears once to match the region).

---

## 2. Sua Tutor — listing text

### Google Play

**App name** (30): `Sua Tutor – Teach & Get Paid` (28)

**Short description** (80):

```
Get verified, get booked by families near you, and get paid to mobile money.
```

(76)

**Full description** (4000):

```
Sua Tutor is for teachers and tutors in Ghana who want regular home and online tutoring work, with families who pay through Sua.

GET VERIFIED ONCE
• Sign up with your phone number.
• Add your Ghana Card, a certificate and two referees, and sign Sua's child-safety declaration.
• Sua checks everything and tells you when you are approved — or exactly what is missing.

SET YOUR OWN TERMS
• Choose the class levels you teach, from Primary to SHS, and your rate for each, within Sua's price bands.
• Set the days and hours you are free each week. Families can only book you inside them.
• Teach in person, online, or both, and choose the area you travel to.
• Add a profile photo and the subjects you are strongest in.

GET BOOKED AND TEACH
• Families who book you are matched by Sua, and the lessons appear in your timetable.
• Check in at the door with a QR code the parent scans, so there is a record you were there.
• Write short notes after each lesson. They go into the family's monthly progress report.
• Message the family in the app.

GET PAID
• Every lesson is paid for by the family before it happens, and held by Sua.
• After the lesson, once the family's time to raise a problem has passed, the money moves to your Sua wallet.
• Withdraw to your mobile money number whenever you like, or switch on automatic withdrawals.
• If you travel to a lesson and nobody is home, you are paid part of the fee for the trip.
• See what is coming in: this month's lessons, money waiting for a lesson to finish, and money ready to withdraw.

SAFE FOR EVERYONE
• You only see a family's exact location once their booking is confirmed.
• If something worries you about a child's welfare, report it in the app.

Sua is run by Nesisoft in Accra. Help: sua.nesisoft.com/help.html
```

(about 1,770 characters)

**Category:** Education. **Contact details:** as for Sua Parent.

### App Store

| Field | Text | Length |
| --- | --- | --- |
| Name (30) | `Sua Tutor` | 9 |
| Subtitle (30) | `Tutoring work, paid to MoMo` | 27 |
| Promotional text (170) | `Get verified once, set your own levels, rates and hours, and teach families near you or online. Lessons are paid in advance and you withdraw to mobile money.` | 157 |
| Keywords (100) | `tutoring jobs,teaching,teacher,tutor,Ghana,lessons,JHS,SHS,BECE,WASSCE,earn,mobile money,Accra` | 94 |
| Description (4000) | The Play full description above | |
| Categories, URLs, copyright | As for Sua Parent | |

### Words to keep out of both listings

- **No prices.** Tutors' rates sit inside price bands and the booking fee and commission come from `fee_rules`;
  any figure printed in a listing goes stale the first time an operator edits one, and a wrong price in a store
  listing is a consumer-protection problem.
- **No "Sua sets up the video room"** until `MEETING_ROOM_PROVIDER=google` is switched on. Today the tutor provides
  the link, so the listings say "online by video". ⚠️ Change both descriptions on the day Google rooms go live.
- **No "best", "#1", "guaranteed"**, and no other company's name. Both stores reject them.

---

## 3. Google Play — Data safety form

### Answers that apply to both apps

| Question | Answer |
| --- | --- |
| Does your app collect or share any of the required user data types? | **Yes** |
| Is all of the user data collected by your app encrypted in transit? | **Yes** — the apps talk only to the API and the file store over HTTPS |
| Which account creation methods does your app support? | Phone number with a one-time code (no password) |
| Do you provide a way for users to request that their data is deleted? | **Yes** |
| Delete account URL | `https://sua.nesisoft.com/delete-account.html` |
| Committed to the Play Families Policy? | **No** — the apps are for adults (Terms: 18+); children have no accounts |
| Independent security review | **No** |

**"Shared" is No for every data type below.** Google's definition of sharing excludes data sent to service
providers acting for you (Paystack, Hubtel, Google Firebase, Supabase, Upstash, Render, the file store), disclosures
the law requires, and transfers the user starts and expects — which is what happens when a parent books a tutor and
that tutor then sees the child's first name and the lesson location. Sua sells nothing and shows no ads.

**No data type is "processed ephemerally"** except where noted: what Sua receives it stores.

### Sua Parent

| Play category → type | Collected? | Required or optional | Purposes | What it is in Sua |
| --- | --- | --- | --- | --- |
| Location → Approximate location | Yes | Optional | App functionality | The ~5km area used to find nearby tutors. Encoded on the phone, so only the area cell is sent |
| Location → Precise location | Yes | Optional | App functionality | The lesson location the parent pins, for in-person lessons only. Shown only to the booked tutor |
| Personal info → Name | Yes | Required | App functionality, Account management | The parent's name and their children's names |
| Personal info → Phone number | Yes | Required | App functionality, Account management, Fraud prevention, security and compliance | Sign-in, lesson and payment SMS |
| Personal info → Address | Yes | Optional | App functionality | The address on the parent's profile |
| Personal info → User IDs | Yes | Required | App functionality, Account management | The Sua account id |
| Personal info → Other info | Yes | Required | App functionality | A child's class (required), age and school (optional) |
| Financial info → Purchase history | Yes | Required | App functionality | Payments, booking credit and refunds. Card and mobile money details are entered on Paystack's page, not in the app |
| Messages → Other in-app messages | Yes | Optional | App functionality, Fraud prevention, security and compliance | Chat with the tutor. Staff can read a conversation only to look into a dispute or a safeguarding concern, and every read is logged |
| App activity → Other user-generated content | Yes | Optional | App functionality, Fraud prevention, security and compliance | Reviews, dispute statements, concerns reported |
| App activity → Other actions | Yes | Required | App functionality | Lesson check-in and check-out times |
| App activity → In-app search history | Yes | Required | App functionality | The filters of a tutor search (class, subjects, area). Not stored in the database, but the request appears in server logs |
| Device or other IDs | Yes | Required | App functionality, Fraud prevention, security and compliance | The push-notification token, and the IP address recorded when the user accepts the Terms and Privacy Policy |

**Not collected by Sua Parent:** email address, photos, videos, audio, files, calendar, contacts, health, web
history, installed apps, crash logs, diagnostics. (The app asks for photo-library access in its iOS permission text,
but no screen in Sua Parent uploads a photo.)

### Sua Tutor

| Play category → type | Collected? | Required or optional | Purposes | What it is in Sua |
| --- | --- | --- | --- | --- |
| Location → Approximate location | Yes | Optional | App functionality | The ~5km area the tutor travels to. Encoded on the phone; a tutor who only teaches online sets none |
| Location → Precise location | Yes | Optional | App functionality | Only when a tutor proposes a correction to a family's lesson pin |
| Personal info → Name | Yes | Required | App functionality, Account management, Fraud prevention, security and compliance | The tutor's name and their two referees' names |
| Personal info → Phone number | Yes | Required | App functionality, Account management, Fraud prevention, security and compliance | Sign-in and SMS, and the referees' numbers |
| Personal info → User IDs | Yes | Required | App functionality, Account management | The Sua account id |
| Personal info → Other info | Yes | Required | App functionality, Fraud prevention, security and compliance | Ghana Card number (encrypted), the child-safety declarations signed, years of experience, languages, bio |
| Financial info → User payment info | Yes | Required to withdraw | App functionality | The mobile money number earnings are paid to |
| Financial info → Other financial info | Yes | Required | App functionality | Earnings, wallet balance and withdrawals |
| Photos and videos → Photos | Yes | Required | App functionality, Fraud prevention, security and compliance | Photos of the Ghana Card and documents (encrypted by Sua before storage), and the optional profile photo (checked by staff before families see it) |
| Files and docs | Yes | Optional | Fraud prevention, security and compliance | Certificates and licences uploaded as PDF (encrypted by Sua before storage). A tutor can send a photo instead |
| Messages → Other in-app messages | Yes | Optional | App functionality, Fraud prevention, security and compliance | Chat with the family, as for Sua Parent |
| App activity → Other user-generated content | Yes | Required | App functionality, Fraud prevention, security and compliance | Lesson notes, dispute statements, child-welfare reports |
| App activity → Other actions | Yes | Required | App functionality | Lesson check-in and check-out times |
| Device or other IDs | Yes | Required | App functionality, Fraud prevention, security and compliance | The push-notification token, and the IP address recorded with each consent and child-safety signature |

**Not collected by Sua Tutor:** email address, address, videos, audio, calendar, contacts, health, web history,
installed apps, search history, crash logs, diagnostics.

⚠️ **Sentry.** Neither app reports crashes. The API can send its own errors to Sentry if `SENTRY_DSN` is set; it is
not set in production. If it ever is, the Privacy Policy must name Sentry first (the API warns at boot), and "App
info and performance → Diagnostics" becomes Yes here.

---

## 4. Apple — App Privacy ("nutrition label")

For both apps: **Data used to track you: none.** Every type below is **linked to the user** (it is stored against
their account) and used for **App Functionality** only, unless noted. Sua does no analytics, advertising or
personalisation.

### Sua Parent

| Apple category | Type | Notes |
| --- | --- | --- |
| Contact Info | Name | The parent's and the children's |
| Contact Info | Phone Number | |
| Contact Info | Physical Address | Optional profile address |
| Location | Precise Location | The lesson location pin (optional) |
| Location | Coarse Location | The ~5km search area (optional) |
| Purchases | Purchase History | Payments, credit, refunds |
| User Content | Emails or Text Messages | In-app chat |
| User Content | Other User Content | Reviews, dispute statements, concerns reported |
| Identifiers | User ID | |
| Identifiers | Device ID | The push-notification token |
| Other Data | Other Data Types | A child's age, class and school; the IP address recorded with each consent |

Not collected: Financial Info (payment details are entered on Paystack's page, outside the app), Health, Sensitive
Info, Contacts, Photos or Videos, Audio, Browsing or Search History, Usage Data, Diagnostics.

### Sua Tutor

| Apple category | Type | Notes |
| --- | --- | --- |
| Contact Info | Name | The tutor's and their referees' |
| Contact Info | Phone Number | The tutor's and their referees' |
| Location | Coarse Location | The ~5km area they travel to (optional) |
| Location | Precise Location | Only when proposing a correction to a family's lesson pin (optional) |
| Financial Info | Payment Info | The mobile money number earnings are paid to |
| Financial Info | Other Financial Info | Earnings and withdrawals |
| User Content | Photos or Videos | Document photos, profile photo |
| User Content | Emails or Text Messages | In-app chat |
| User Content | Other User Content | Certificates (PDF), lesson notes, bio, dispute statements, child-welfare reports |
| Identifiers | User ID | |
| Identifiers | Device ID | The push-notification token |
| Other Data | Other Data Types | Ghana Card number; the IP address recorded with each consent and child-safety signature |

Apple's "Sensitive Info" means things like health, religion or biometrics; a national ID number is not on its list,
which is why the Ghana Card sits under Other Data. Select **App Functionality** and also tick **Other Purposes**
for it, and describe it as identity verification if Apple asks.

---

## 5. Ratings and other declarations

### Google Play — App content page

| Section | Answer |
| --- | --- |
| Privacy policy | `https://sua.nesisoft.com/legal/privacy.html` |
| Ads | **No** ads |
| App access | Some functionality is restricted → give the demo accounts and code from [submission §5](SUA-STORE-SUBMISSION.md) |
| Content rating | IARC questionnaire — answers below |
| Target audience | **18 and over only.** "Could your store listing unintentionally appeal to children?" — No, as long as the screenshots and feature graphic look like an adult's app (see §6) |
| News app | No |
| Data safety | §3 |
| Government app | No |
| Health app | No |
| Advertising ID | **No.** ⚠️ Play warns if the release's manifest contains the `AD_ID` permission while this says No. Neither app has an ads or analytics library, but Firebase libraries can pull the permission in. If Play shows that warning, add `"blockedPermissions": ["com.google.android.gms.permission.AD_ID"]` under `expo.android` in that app's `app.json` and rebuild |
| Financial features | Suggested: **none of the listed features** — Sua sells a service and takes payment for it through Paystack, a licensed payment provider; it is not a bank, wallet or money-transfer service for users. ⚠️ Whether Sua's escrow needs Bank of Ghana authorisation is already on the lawyer's list; if the answer is yes, revisit this |

**IARC content rating questionnaire.** Choose the education/reference category Play offers (or "Other" if it has
none), then:

- Violence, fear, sexuality, nudity, bad language, drugs, alcohol, tobacco, crude humour, gambling: **No** to all.
- Users can interact or exchange messages with each other: **Yes** — chat between a family and their booked tutor.
- Shares the user's location with other users: **Yes** — a parent's lesson location goes to the booked tutor.
- Digital goods or in-app purchases: **No** — payments are for real-world tutoring.
- Unrestricted internet access: **No** — the app opens only Paystack's payment page, a lesson's video link and Sua's
  own pages.

### Apple — Age rating

Answer the questionnaire:

- Every content frequency (violence, horror, profanity, sexual content, drugs, gambling and the rest): **None**.
- Medical or wellness topics: **No**.
- Unrestricted web access: **No**.
- User-generated content: **Yes** — parents' reviews appear on a tutor's profile, and tutors' photos and bios appear
  in search.
- Messaging and chat: **Yes**.
- Advertising: **No**.
- Parental controls: **No**. Age assurance: **No**.

Then use **"set a higher age rating"** and choose **18+**, because the Terms require users to be 18 or over.

**App Store Connect — other questions**

| Question | Answer |
| --- | --- |
| Export compliance — does the app use non-exempt encryption? | **No.** The app uses only the operating system's HTTPS and keychain. (Adding `"config": { "usesNonExemptEncryption": false }` under `expo.ios` in each `app.json` answers this on every build automatically) |
| Content rights — does the app show third-party content? | **Yes** — content users add (photos, reviews). Confirm you have the rights the Terms give Sua |
| Sign-in required | Yes → the demo accounts and code from [submission §5](SUA-STORE-SUBMISSION.md) |
| In-app purchases | None. Payments are for real-world tutoring (Guideline 3.1.3(e)) |

### Apple guideline 1.2 (user-generated content): how Sua meets it

Apple expects a way to report objectionable content, a developer who acts on reports promptly, and contact details.

- **Reviews:** every review carries a **Report** link — in Sua Tutor on the tutor's own reviews, and in Sua Parent on
  a tutor's profile. A report pages Sua's staff, who keep the review up or take it down on the console's **Reviews**
  page. The person who wrote it and the people who reported it are told. Phone numbers and email addresses are masked
  out of review text before anyone sees it.
- **Chat:** one-to-one between a family and their booked tutor; either side can report a concern from the lesson or
  arrangement screen, and staff can open a reported conversation.
- **Contact:** the help page and support contacts are published (§0).

There is no user-to-user "block": a family and a tutor only meet through an arrangement, which either side can stop.
If Apple asks for blocking, that is the answer to give, and it is in the reviewer note
([submission §5](SUA-STORE-SUBMISSION.md)). Staff must look at the Reviews page every working day: Apple expects
reports acted on promptly, and a report pages the admins by SMS.

---

## 6. Screenshots and graphics

None exist yet. Take them on a phone from a **preview build** signed in to the demo accounts, so every name on screen
is a made-up "Demo" one and no real family appears in a store listing.

**Sizes**

| Store | What | Size |
| --- | --- | --- |
| Google Play | Phone screenshots | 2–8, PNG or JPEG, each side 320–3840px, no more than 2:1 (a modern phone screenshot fits) |
| Google Play | Feature graphic | 1024 × 500 PNG/JPEG, no transparency |
| Google Play | App icon | 512 × 512 PNG — export from `brand/` with `scripts/gen-brand-assets.mjs` or any image tool |
| App Store | iPhone screenshots | 6.9-inch display: 1320 × 2868 (or 1290 × 2796) |
| App Store | iPad screenshots | 13-inch: 2064 × 2752 — **required because both apps set `supportsTablet: true`** |

⚠️ **iPad.** Neither app has been designed or tested for iPad. Either test on an iPad and take iPad screenshots, or set
`supportsTablet` to `false` in both `app.json` files before the first iOS build, so the apps run as iPhone apps on an
iPad and need no iPad screenshots. That is a product decision, not made here.

**What to show** (in this order, with a short caption on each):

Sua Parent:

1. Home — "Your child's lessons, all in one place"
2. Find → results — "Verified tutors for your child's class"
3. A tutor's profile — "Ghana Card checked, references taken, reviewed by parents"
4. The booking review step — "Choose the days that suit you"
5. The payment card — "Pay a month ahead, or in two halves"
6. A lesson's check-in screen — "Scan the tutor's code when they arrive"
7. A progress report — "Notes after every lesson, a report every month"

Sua Tutor:

1. Home — "Your week's lessons and what's coming in"
2. Levels and rates — "Set your own rates for each class"
3. Weekly availability — "Families book you only when you are free"
4. A lesson's check-in QR — "Check in at the door"
5. Wallet — "Withdraw to mobile money"
6. Verification steps — "Get verified once"

Keep children out of the pictures — the store must not read the apps as made for children (Play's target-audience
question and Apple's Kids category both turn on this). The site's illustrations (`site/illustrations.mjs`) show adults
and are fine for the feature graphic.

---

## 7. Before every release

- Did the release change what either app collects, or who receives it? Then update §3 and §4 **before** submitting —
  both stores treat a wrong data declaration as a policy breach.
- Did a price, a fee rule or a policy version change? The listings print none of them, so nothing to do here.
- Did Google Meet rooms go live? Update both descriptions (§2).
