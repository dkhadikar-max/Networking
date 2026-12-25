# BYN: how we get to paying members

Written 2026-12-25 from the code and the live site. Owner: the founder. Review on 2027-03-25.

## The short version

1. **BYN has a selling problem before it has a traffic problem.** The web app had one route to the upgrade page and several faults on it. Those are fixed in code and wait for a deploy.
2. **Sell "see who already liked you".** The old headline offer, 200 connects a day, means little in a network of 194 people.
3. **Then fill one city by hand.** Membership went from 190 to 194 in the last month and connections stayed at 37. A dense group of about 50 people in one city is what makes likes, and so Premium, worth something.

## Where we are

| | Number | Source |
|---|---|---|
| Members | 194 (190 on 26 Nov) | live public stats, 25 Dec |
| Connections | 37 (37 on 26 Nov) | live public stats, 25 Dec |
| Payment records | 1, paid or not unknown | database backup, 26 Nov |
| Members who came by referral | 0 | check on 8 Oct |
| Free members with likes they can't see | **unknown** | the snapshot will show it |

The last row matters most: those people are the first customers. The database isn't readable from the development machine, so the number comes from the admin snapshot after the deploy.

## What was stopping people from paying

| Problem | Effect | Now |
|---|---|---|
| Blurred photos of people who liked you never loaded, only "?" | The best reason to pay looked broken | Fixed |
| Closing the Razorpay window blocked a second try for 15 minutes | Lost the buyer at the last step | Fixed |
| Hitting the 30-a-day limit said "You've seen everyone" | Hid the upgrade and made BYN look empty | Fixed |
| Running out of priority messages was a dead button | No way to buy at the moment of need | Fixed |
| Upgrade page reachable from one screen only | Most members never saw a price | Now five places |
| Page sold a distance filter the web app didn't have | Paying members couldn't use it | Built |
| Every Discover card had the "Priority" badge that Premium sells | The badge was worth nothing | Premium only |
| "Save 25%" (really 20% in rupees, 32% in dollars), "unlimited connections" (really 200) | Untrue claims next to a payment button | Corrected |
| No tracking from paywall to payment | No way to tell what sells | Seven GA4 events, by source |

## The plan

### Weeks 1 to 2: sell to the people already here
- Deploy, then make one real ₹249 purchase and refund it. Nobody should be asked to pay before that works.
- Open the snapshot. It lists the free members with likes waiting, most recently active first. Write to each one yourself.
- Ask everyone who opened checkout and didn't pay what stopped them.
- **Goal: 3 payments.** If 20 people with waiting likes say no, stop and find out why before recruiting anyone.

> Hi {name}, I run Build Your Network. {n} people on BYN have asked to connect with you and you haven't seen them yet. They're under Likes. Premium shows you who they are, and connecting back opens a chat straight away. It's ₹249 for a month and doesn't renew by itself. If they turn out not to be useful, tell me. I'd like to know.

Send it only where {n} is true today, through a channel the person already uses with you.

### Weeks 3 to 8: fill one city
- Pick the city with the most members in the snapshot, and one pairing that needs both sides: founders and the engineers or designers they want to build with.
- Recruit about 50 people by hand: founder WhatsApp groups, college entrepreneurship cells, coworking spaces, meetups. Ten conversations a day is the job.
- Introduce people yourself every week. Each introduction should end as a connect on BYN, so likes start to pile up.
- Run one small monthly meetup for members of that city. Everyone joins BYN to see who is coming.
- **Goal: 50 members in the city who can connect, 15 matches a month, 10 people who have paid in total.**

> I'm putting together 50 people in {city} who are building something or want to join someone who is. You say what you're looking for and see who fits. I introduce people myself. Want me to add you? What are you looking for right now?

### Weeks 9 to 12: keep them, then repeat
- Message every paying member a week before their time runs out. BYN sends no reminder today.
- Ask each payer for the one connection that made it worth it, and use the story only with their written permission.
- Open a second city only when the first gets 15 matches a month without your introductions.
- **Goal: half of the first payers buy again.**

The goals are targets we chose, not forecasts. Ten payers at ₹599 is ₹5,990. The point of this quarter is proof that strangers will pay twice, not income.

## What we won't do yet
- **Ads.** They would send strangers into a network where matches are rare.
- **More city pages.** About 650 near-identical ones exist. Check Search Console first and cut the ones nobody sees.
- **Discounts.** We don't know yet that price is the objection.

## The weekly routine
1. **Monday:** Admin, Agents tab, "Show revenue snapshot". Read the bottleneck.
2. Run the **growth** agent with "What should I do this week?". It gives one move and the finished message. It needs `ANTHROPIC_API_KEY` on the backend; the snapshot doesn't.
3. **Friday:** compare the one number it named. Keep going or drop it.

## Decisions for the owner
1. **Add a "Message first" button to Discover?** Priority messages can only start from a chat or a Circle post today. This is the most promising change left: it puts the second-best Premium feature where people decide. Recommended: yes.
2. **Lower the referral reward from 10 people to 3?** Ten is out of reach for someone new. Recommended: yes, after the first city is running.
3. **Offer a refund if the likes weren't useful?** It makes the first sales easier and costs little at this size. The Terms say no refunds for partial periods, so they would need to change.
