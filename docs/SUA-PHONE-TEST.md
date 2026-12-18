# Sua — phone test script

Everything a browser cannot check, in the order to try it. Run it on every new preview build before it goes to
testers, and once more on the production build before store submission.

The automated suites cover the API and the shared logic, and each change has been walked in a desktop browser.
None of that reaches the native parts of the two apps: the camera, file pickers, GPS, maps, push notifications,
the share sheet, deep links between apps, the native splash and the phone's own storage. That is what this
script is for.

Plan on two to three hours with two people, one holding each phone. Write results in the table at the end.
Give each failure a screenshot, the time, and what you tapped.

---

## 0. Before you start

**Builds.**
- Run `pnpm build:preview` (both apps) from a build of `main` made **after 2026-12-18**. That is when the
  Expo SDK 58 patch releases and the tutor app's map module went in.
- Older preview builds cannot upload documents (they send no file size).
- If a phone has an older Sua Tutor preview, uninstall it first. That app moved to a new EAS project and a new
  package name, so Android refuses to install the new build over it.

**Devices.**
- Two Android phones: one runs Sua Tutor, the other Sua Parent. Android 13 or newer is best, because that is
  where the notification permission prompt appears.
- A third device with a web browser, for the child's join link. A laptop is fine.
- An iPhone only once an iOS build exists (section 13).

**Accounts.**
- Two phone numbers that can receive SMS and are not already registered with Sua: one for the tutor, one for
  the parent.
- A staff login for the admin console.
- Name both test accounts with **TEST** in the name (e.g. "Kofi TEST") so they are easy to find and remove.

**⚠️ This runs against the live API.** Preview builds point at `https://sua-api-poeu.onrender.com`, so
everything you create is a real record.

**Money.** Look at `PAYSTACK_SECRET_KEY` on Render (sua-api → Environment):
- **`sk_test_…`**: pay with the test card or test mobile money details from your Paystack dashboard. Nothing
  real is charged.
- **`sk_live_…`**: section 5 charges real money. That is the GH₵80 booking fee plus one month of lessons for the
  rate the tutor sets. To keep it small, give the test tutor the lowest rate their level allows and book one
  1-hour lesson a week.

**Notifications.** Section 6 needs three settings on Render:
- `PUSH_SENDER=fcm`, plus the Firebase settings;
- `SCHEDULER_ENABLED=true`, which sends queued notifications every minute.

Without them no banner can arrive. Mark section 6 **blocked**, not failed.

**On each phone, note** the model, the Android version, and the app version (Profile, bottom of the screen).

---

## 1. Install and first launch (both apps)

| # | Do | Pass if |
|---|---|---|
| 1.1 | Install the APK. Look at the home screen. | The launcher says **Sua Tutor** / **Sua Parent**. The tutor icon is the gold book, the parent icon the "Sua" wordmark. Neither is cut off at the edges of a round icon. |
| 1.2 | Open the app. | **One** splash (green, with the logo) and then the welcome slides. No second splash, no spinner, no white flash. |
| 1.2a | Close the app fully (swipe it away from recent apps), then open it again and watch the first moment. | "from Nesisoft" is at the bottom from the very first frame, **at the same time as the logo**, never after it. It fades out together with the logo. On Android 11 or older, if you have such a phone, check the same thing there: it uses a different mechanism. |
| 1.3 | Swipe the welcome slides, then **Log in**. | Slides move with your finger, and the dots follow. The screen names the app ("SUA TUTOR · FOR TUTORS" / "SUA PARENT · FOR FAMILIES"). |
| 1.4 | Rotate the phone, and use the system back button on each screen. | Nothing overlaps the notch or the navigation bar. Back never closes the app from a screen deeper than the first. |

## 2. Sign up and sign in

| # | Do | Pass if |
|---|---|---|
| 2.1 | Sua Tutor → create an account with the tutor's number. | The SMS code arrives within a minute and signs you in. Tick both consent boxes; the "Read the …" links open the documents. |
| 2.2 | Sua Parent → create an account with the parent's number. | Same as 2.1. |
| 2.3 | In **Sua Parent**, sign out, then try to log in with the **tutor's** number. | After the code: "This number can't sign in here…" with a button to **open Sua Tutor**. The button opens the tutor app, because it is installed on this phone. |
| 2.4 | On Home, when Android asks to allow notifications. | Allow it. Nothing else interrupts. |

Note: a second code for the same number needs a 60-second wait.

## 3. Tutor onboarding (tutor phone + admin console)

| # | Do | Pass if |
|---|---|---|
| 3.1 | Profile step → **Use my current location** for the service area. | Android asks for location; allow it. An area is filled in, not an error. |
| 3.2 | Ghana Card step → enter a PIN, tick the consent, save. "Read the Identity Verification Notice". | Saved. The notice opens and scrolls. |
| 3.3 | Documents → Ghana Card front: take a **photo** with the camera. | The upload finishes and the row shows uploaded. |
| 3.4 | Ghana Card back: pick an **existing photo** from the gallery. | Same as 3.3. |
| 3.5 | Academic certificate: pick a **PDF**. | The file picker opens and the PDF uploads. |
| 3.6 | GES licence (optional): open the picker, then choose a PDF over 10 MB. | The picker offers only images and PDFs. The large file is refused **before** uploading, with its size and the limit in words. |
| 3.7 | Your photo → **Take a photo**, then **Choose from your photos**. | The **front** camera opens first. You can crop to a square. The photo shows as "waiting for review". |
| 3.8 | Add two referees, sign the child-safety declaration, add a level and rate, add a strength, submit. | Submitted. The status reads under review. |
| 3.9 | Admin console → Verifications → the tutor. Claim, open each document (**View**), accept them, approve. Then **Tutor photos** → approve. | Each document opens in a new tab: the photos as images, the PDF in the browser's viewer. |
| 3.10 | Tutor phone, a minute later. | A notification says the tutor is verified (if push is set up). Home stops asking to finish verification. |
| 3.11 | Tutor: Profile → **Weekly availability** → add a window that covers the lesson time you will test in section 8. | Saved. Home no longer says families can't find you. |

## 4. Parent setup and booking (parent phone)

| # | Do | Pass if |
|---|---|---|
| 4.1 | Profile → Your area → **Use my current location**. | Area set. |
| 4.2 | Children → **Add a child**, with a class level the tutor teaches. | Added. The child shows with their class. |
| 4.3 | Home → **Find a tutor** → child → subjects → show tutors. | The test tutor is listed with their **photo** and a distance in km. Back from the list returns to Home. |
| 4.4 | Open the tutor → **Book**. Pick a time inside the tutor's window. If the API has live keys, choose 1 hour, once a week. | The days and times offered match the tutor's availability. The Review step shows the fee and the first month before you pay. |

## 5. Paying (parent phone + admin console)

| # | Do | Pass if |
|---|---|---|
| 5.1 | Review → confirm and pay the booking fee. | The Paystack page opens in the phone's browser. |
| 5.2 | Pay. | Afterwards the page says it is taking you back to Sua Parent, and **Open the Sua app** returns to the app. The app re-checks the payment by itself and shows it paid. |
| 5.3 | Repeat 4.4–5.1 with a second booking, then close the browser **without paying**. Reopen the app and open that booking. | **Open the payment page** reopens it. **Already paid? Check again** says it isn't paid yet, and nothing crashes. Cancel that booking afterwards. |
| 5.4 | Admin → Bookings → the first booking → **Confirm match**. | Both phones get a "matched" notification (if push is set up). |
| 5.5 | Parent Home. | A card asks you to pay for the month. Pay it through Paystack as in 5.2. Afterwards the card is gone. Sessions lists the lessons. |

## 6. Notifications (both phones + admin console)

If push is not set up on Render, mark this section blocked. Admin → Scheduler → **Dispatch notifications** sends
anything queued at once instead of waiting a minute.

| # | Do | Pass if |
|---|---|---|
| 6.1 | Parent opens the chat with the tutor and sends "test 1". Keep the tutor app **open**. | The tutor gets the message. Its Inbox tab shows an unread badge. |
| 6.2 | Tutor puts the app in the **background**. Parent sends "test 2". | A banner appears on the tutor's phone. Tapping it opens **that chat**. |
| 6.3 | Tutor **closes the app fully** (swipe it away). Parent sends "test 3". Tap the banner. | The app starts and opens **that chat**, not just Home. |
| 6.4 | With a lesson in the next 24 hours: Admin → Scheduler → **Send reminders**, then **Dispatch notifications**. | Both phones get a reminder. It names the time and whether the lesson is in person or online. Tapping it opens **that lesson**. |
| 6.5 | Tutor signs out. Parent sends "test 4". | **No** banner on the tutor's phone. |
| 6.6 | On the tutor's phone, sign in to Sua Tutor with a **different** tutor account. Parent sends "test 5" to the first tutor. | No banner for the first tutor reaches this phone. Sign back in to the first tutor afterwards. |
| 6.7 | Look at a banner on the lock screen. | The small status-bar icon is a white silhouette, not a white square. |

## 7. Lesson location (both phones)

| # | Do | Pass if |
|---|---|---|
| 7.1 | Parent → the booking → Lesson location → **Use my current location** → save. | Android asks for location, then the pin is saved. On Android there is **no map**: maps stay off until billing is enabled on the Google Cloud project. A missing map is a pass; a grey or blank box is a **fail**. |
| 7.2 | Tutor → the lesson. | The lesson location shows. **Get directions** opens Google Maps at that spot. **Call** opens the dialer with the parent's number (don't call). |
| 7.3 | Tutor → **This spot is wrong** → use the current location, send. | The parent sees the suggestion with a distance. **Use their spot** moves the pin. |

## 8. In-person check-in (both phones, side by side)

This needs a lesson that is paid for (5.5). Check-in opens **15 minutes before** the lesson starts, and the app
and the API both refuse it earlier, so plan the time: at 4.4, book the hour you will test at (for example 4pm
today) and come back at 3:45. 8.4 and section 9 each need another lesson, so booking the same hour on several
days of the week saves rebooking.

| # | Do | Pass if |
|---|---|---|
| 8.0 | More than 15 minutes before a lesson: Tutor → the lesson. | **I've arrived — check in** and **Parent not home** are greyed out, and a note says when check-in opens. At that time they come alive without leaving the screen. |
| 8.1 | Tutor → the lesson → **I've arrived — check in**. | A QR code with a typed code under it (like `ABCD-EFGH`) and a countdown. |
| 8.2 | Parent → the lesson → **Scan tutor’s code**. Deny the camera, then deny it again. | The second time the button changes to **Open settings**, and that opens the app's settings page. |
| 8.3 | Parent → **Enter code** → type the code from the tutor's screen in lower case, without the dash. | The lesson opens on **both** phones within a few seconds, without refreshing. |
| 8.4 | Next lesson (or a fresh one): let the tutor's code run to `0:00`. | "This code has expired." **Get a new code** gives one that works. Allow the camera this time and **scan** it. |
| 8.5 | Parent → **Show close code**. Tutor → end the session and scan it. | Both phones show the lesson closed. |
| 8.6 | Tutor → fill topics and engagement → **Submit log**. | "Log submitted". The parent's lesson shows the summary. |

## 9. Switch to online and join (both phones + a third device)

Skip this section if the tutor offers in-person lessons only. Joining online is held to the same window as
section 8: **Join session** is greyed out until 15 minutes before the lesson.

| # | Do | Pass if |
|---|---|---|
| 9.1 | Tutor → the arrangement's changes → **Propose a change** → switch the mode to online. Parent → **Approve**. | Upcoming lessons now show as online on both phones. |
| 9.2 | Tutor → an online lesson → paste a Google Meet, Zoom or Teams link → save. Then try a WhatsApp link. | The meeting link saves. The WhatsApp link is refused on screen. |
| 9.3 | Parent → the lesson → **Open meeting**. | The meeting app or the browser opens at that link. |
| 9.4 | Parent → **Get a join link** → share it to the third device. Open it there and press join. If you are early, the page says when check-in opens and keeps the button: press it again once it is open. | The page opens with no login and joins, then offers the lesson link. The parent's phone gets a notice that the child joined. An early press does not use up the link. |
| 9.5 | Tutor and parent both tap **Join session** within 10 minutes of each other. | The lesson opens on both phones. |

## 10. Offline, relaunch and saved data (either phone)

| # | Do | Pass if |
|---|---|---|
| 10.1 | Open Home. Close the app fully, turn on aeroplane mode, open the app. | Home shows the names and the lesson timetable from last time. Money figures (wallet, amounts due) do **not** show old numbers. Nothing crashes. |
| 10.2 | Turn aeroplane mode off and wait. | The screen refreshes by itself within a few seconds. |
| 10.3 | On the other phone, send a chat message. Bring this app back from the background. | The new message is there without pulling to refresh. |
| 10.4 | Sign out, close the app fully, turn on aeroplane mode and reopen it. | The login screen, with **none** of the previous account's names or lessons. |

## 11. Other native parts (either phone)

| # | Do | Pass if |
|---|---|---|
| 11.1 | Profile → **Export my data**. | The share sheet opens with a `.json` file. Save it to Files or Drive; it opens and contains your name. |
| 11.2 | Profile → Help → tap the phone number, the WhatsApp number and the email. | The dialer, WhatsApp and the mail app open with Sua's details filled in. Don't send anything. |
| 11.3 | Help → tap one emergency number. | The dialer opens with the number. **Do not call.** |
| 11.4 | Profile → Legal → open each document. | Each one opens and scrolls to the end. |
| 11.5 | Tutor → Wallet → Withdraw (only if the tutor has a balance, which takes 2–3 days after a lesson). | The request shows as on its way, not as sent. Admin → Payouts shows it. |

## 12. Closing an account (optional, do it last)

Use a throwaway pair of accounts, not the ones you want to keep as store-review demo accounts.

| # | Do | Pass if |
|---|---|---|
| 12.1 | Parent → Profile → **Delete my account** while an arrangement is live. | It refuses and says why (the live arrangement), with a way to get help. |
| 12.2 | Admin → the booking → **Cancel contract**. Then repeat 12.1. | Deletion asks for a final confirmation, then signs out. The number can register again as a new account. |

## 13. iPhone (once an iOS build exists)

An iOS build needs the Apple Developer account. Then repeat sections **1**, **2**, **3.3–3.7**, **7** and **8**
on an iPhone. Also check:
- The map shows Apple Maps in **both** apps on the location screen, and dragging it moves the centre pin.
- The splash shows "from Nesisoft" at the bottom together with the logo, as in 1.2a. iOS keeps a picture of the
  launch screen from the last install, so delete the app and install it again before judging a splash change.
- Notifications do not arrive yet. iPhone push stays off until the APNs keys are set, which waits for the
  revised Privacy Policy. That is expected, not a failure.

---

## Results

Copy this table for each run. Mark each row ✅ pass, ❌ fail, ⏸ blocked or ➖ skipped, with a note.

| Build (app version, EAS build id) | Date | Phones (model, Android) | Tester |
|---|---|---|---|
| | | | |

| Section | Result | Notes |
|---|---|---|
| 1 Install and first launch | | |
| 2 Sign up and sign in | | |
| 3 Tutor onboarding | | |
| 4 Parent setup and booking | | |
| 5 Paying | | |
| 6 Notifications | | |
| 7 Lesson location | | |
| 8 In-person check-in | | |
| 9 Online lessons | | |
| 10 Offline and relaunch | | |
| 11 Other native parts | | |
| 12 Closing an account | | |
| 13 iPhone | | |
