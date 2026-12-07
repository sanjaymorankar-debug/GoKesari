# Rider sign-up cut to 12 items (07-Dec-2026)

Owner's request, 07-Dec-2026: bring delivery partner sign-up down to 12 items, with police
verification turned off.

## Before → after

| Item | Before | After |
|---|---|---|
| Mobile | Typed again in the form | Filled from sign-in (verified mobile), locked |
| E-mail | Required | Optional |
| House, street and area | Required | Not asked |
| City, PIN code | Required | Required |
| Emergency contact (name, mobile) | Required at sign-up | Asked after approval, before the first Active / Ready |
| Police verification form | Step 3 of 3 (switch already off since 01-Dec) | Step removed from the flow; page says "not needed" |
| Steps | 3 | 2 (details → PAN and Aadhaar) |

## The 12 items

1. Full name
2. Mobile (from sign-in)
3. Date of birth
4. Gender
5. City
6. PIN code
7. Vehicle type
8. Vehicle number (not for a bicycle)
9. Current location (one tap)
10. Consent tick
11. PAN
12. Aadhaar (DigiLocker)

Optional: e-mail, driving licence number, bank details, operating radius, referral code.
With flag `flow_f11` on, a profile photo is also asked (13).

## Switches

- Police verification and the character certificate are controlled by rule `riderVerification`
  (`requirePoliceVerification`, `requireCharacterCertificate`; both off by default since
  01-Dec-2026). If an admin turns either on, step 3 and its links come back by themselves.
- The emergency contact check holds even with `gateAvailability` off or an admin override:
  a partner adds it in seconds at `/delivery-partner/emergency-contacts`.

## Recruitment e-mail

The draft offer to delivery partners (including those on other apps) is in
[OFFER_EMAIL.md](OFFER_EMAIL.md).
