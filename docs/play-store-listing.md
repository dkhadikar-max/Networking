# Google Play: store listing and data safety

Draft, updated December 30, 2026. Answers describe the Android app in `android-app/`, which shows the live website, so any change to what the website collects changes them too. Read them before submitting: the data safety form is a declaration you make to Google.

## 1. Store listing

**App name** (30 max)
Build Your Network

**Short description** (80 max)
Meet founders, builders and professionals with your goals, then start a chat.

**Full description** (4,000 max)

Build Your Network helps you meet the right professional people: a co-founder, a collaborator, or someone who is working on the same thing as you.

Say what you are looking for, and see people with matching goals and interests. When you both want to connect, you can start talking.

HOW IT WORKS
• Create a profile with your role, your goal, what you are working on and who you would like to meet
• Browse people one at a time, and connect or skip
• Match when the interest is mutual
• Chat, with suggested openers if you are not sure how to begin
• Join Circles: share what you are building, ask for help and offer yours

FIND THE RIGHT PEOPLE
• Filter by goal and location
• See shared interests and what someone is working on before you connect
• See who is interested in connecting with you

STAY IN CONTROL
• Report or block anyone from their profile or your chat
• Location is optional
• Delete your account in the app at any time

Build Your Network is for people aged 18 and over. It is a professional network, not a dating app.

Questions? support@buildyournetwork.online

**Category:** Business
**Contact email:** support@buildyournetwork.online
**Website:** https://buildyournetwork.online
**Privacy policy:** https://buildyournetwork.online/privacy
**Contains ads:** No
**In-app purchases:** No
**Price:** Free

**Pictures needed**
- Icon, 512 x 512. Done: `play-store/icon-512.png`, the same logo as the website.
- Feature graphic, 1024 x 500. Done: `play-store/feature-graphic.png`.
- Phone screenshots, 1080 x 1920. Done: `play-store/screenshot-1` to `screenshot-5`. The members are made up and the portraits are drawn.

## 2. Data safety

**Does the app collect or share user data?** Yes
**Is all data encrypted in transit?** Yes. The website is only served over https.
**Can users ask for their data to be deleted?** Yes
**Account deletion link:** https://buildyournetwork.online/delete-account
**Is any data shared with third parties?** No. Hosting, photo storage, email, notification, analytics and team chat (Slack alerts) companies process it for us, which Google does not count as sharing. Neither is a profile the member chooses to show others.

Tick these as **collected**. None is sold or used for ads.

| Google's category | What it is in the app | Required? | Purpose |
|---|---|---|---|
| Name | Profile name | Required | App functionality, Account management |
| Email address | Sign-in and codes | Required | App functionality, Account management |
| User IDs | Account ID | Required | App functionality, Account management |
| Phone number | Only if the member adds it for contact sharing with matches | Optional | App functionality |
| Other personal info | Date of birth (18+ check) and gender (optional), both hidden from other members. Role, company (shown only if the member chooses), bio, headline, goal, what they are working on, who they would like to meet, skills, interests, profile links | Required (some fields optional) | App functionality, Personalization |
| Approximate location | The city on the profile, and a position rounded to about 1 km if the member taps "Detect my location" | Optional | App functionality, Personalization |
| Photos | Profile photos | Required | App functionality |
| Other in-app messages | Chats between matches | Optional | App functionality |
| App interactions | Connects, skips, last active time. Pages viewed, through Google Analytics, only if the member accepts analytics cookies | Required | App functionality, Personalization, Analytics |
| Other user-generated content | Circle posts, reviews, and reports about members | Optional | App functionality, Fraud prevention, security and compliance |
| Device or other IDs | Notification address, and the analytics cookie if accepted | Optional | App functionality, Analytics |

Tick **not collected**: home address, payment and financial info, health, precise location, contacts, calendar, SMS, call logs, videos, audio, files, web history, installed apps, crash logs, diagnostics, advertising ID.

## 3. App content forms

- **Target age:** 18 and over only
- **Ads:** none
- **Content rating:** choose the social or communication type. Users interact: yes. Users share content: yes. Location shared with others: yes, the city on a profile. Violence, sex, drugs, gambling: none from the app itself. Report and block: yes, both.
- **Government, financial or health app:** no
- **App access:** "All or some functionality is restricted". Give Google the email and password of a review account. See "Before submitting".

## 4. Before submitting

**About the app**
- It opens the live website full screen. Members sign up and sign in inside it.
- Nothing is sold in it. The Premium page never opens checkout in the app, and the pricing page hides prices and how to buy, because Google requires its own billing for digital goods.

**Still to do**
1. **Review account.** Make one on the website with its own password, a confirmed email, a photo and a finished profile (role, what they are working on, who they would like to meet and a bio are required). Enter its details in Play Console yourself. Do not use a real member's account.
2. **Google's signing key.** After the first upload, copy the SHA-256 fingerprint from Play Console, App integrity, into `frontend/public/.well-known/assetlinks.json`. Without it, the store version shows a browser bar.
3. **Testers, if the developer account is a personal one made after November 13, 2023.** Google asks for a closed test with at least 12 people opted in for 14 days in a row before the app can go public.
