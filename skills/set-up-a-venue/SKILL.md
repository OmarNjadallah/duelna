---
name: set-up-a-venue
description: Set up a sports venue (soccer, padel, tennis, basketball and more) in Duelna, with courts, hours, prices, booking rules, staff and the booking link. Use when an owner wants to add their club, add or split courts, plan prices, or start taking bookings online.
---

# Set up a venue

The aim is a venue that takes its first booking today. Six answers are enough, the rest can wait.

## Ask these, together

1. The venue's name, and where it is (a Google Maps link is best).
2. How many courts of each sport.
3. When it opens and closes.
4. The price of an hour, and whether evenings cost more.
5. Confirm bookings at once, or does somebody accept each one?
6. Until how many hours before a game can customers cancel?

If they have a price list, a website or a photo of a schedule, read that first and only ask what is missing.

## Put it in

**On the page:** `/manage/new`. On their own computer it takes everything in one go. On a public site it asks for the name and a sport, an admin says yes, and the courts, hours and prices come next. "Save, open later" keeps it closed to customers.

**With the tools** (when `/mcp/venue` is connected), in this order:

1. `venue_add_venue`, then `venue_save_court` for each court with its sport, hours and price.
2. `venue_set_prices` for dates and periods, `venue_set_hour_price` for cheap or dear hours, `venue_set_hours` for weekdays or a season such as Ramadan.
3. `venue_set_rules` for confirming, cancelling and deposits. Use the account for deposits letter for letter as the person gave it.
4. Read it all back in one short list, with prices. After their yes, `venue_take_bookings`.
5. `get_booking_link`, and offer to put it on WhatsApp, Instagram and Google (`venue_google_steps`).

A price of 0 means free. Ask before you save one. A big court that can be split into small ones is `venue_join_courts` and `venue_separate_courts`: booking the big one then blocks the small ones.

Many changes wait for the owner's yes on Duelna's own page. Give them the link, and look with `check_requests`. Never look for a way around it.

## Then try it together

Open the booking link on a phone as a customer, book an hour, see it in the calendar, and cancel it. Only then send the link to anybody.

## Later, one at a time

Front desk staff and their PINs, weekly groups, reminders, deposits, packages and memberships, coaches. Suggest the one that solves a problem they named.
