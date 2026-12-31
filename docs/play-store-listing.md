# Google Play: store listing and data safety

Draft, updated December 30, 2026. It describes the native Android app in `NetworkApp/`, version 2.0.0. If the app starts to collect something new, change section 2 before that version goes out. Read it all before submitting: the data safety form is a declaration you make to Google.

## 1. Store listing

**App name** (30 max)
Build Your Network

**Short description** (80 max)
Meet founders, builders and professionals with your goals, then start a chat.

**Full description** (4,000 max)

Build Your Network helps you meet the right professional people: a co-founder, a collaborator, a mentor, or someone who is working on the same thing as you.

Say what you are looking for and see people who fit, with the reasons why. When you both want to connect, you can start talking.

HOW IT WORKS
• Create a profile with your role, what you are working on and who you would like to meet
• See people one at a time. Tap Connect, or Skip to see the next person
• When you both say yes, you are connected
• Say hello in Chats, with ideas for a first message if you are not sure how to begin

FIND THE RIGHT PEOPLE
• See what you have in common before you connect
• Filter by goal, and choose people near you, anywhere, or open to working remotely
• Check the trust score, which grows as people complete their profile and confirm who they are
• When someone would like to connect with you, see a hint of why

CIRCLES
• Post what you are building, ask for help and offer yours
• Browse by topic, or see posts from people near you
• Join a circle around one topic, or start your own

STAY IN CONTROL
• Share your phone number or email only with people you are connected with, and only when you agree
• Report or block anyone from their profile or your chat
• The app never asks for your phone's location. You type your city yourself
• Delete your account in the app at any time

Sign in with Google, LinkedIn or your email.

Build Your Network is for people aged 18 and over. It is a professional network, not a dating app.

Questions? support@buildyournetwork.online

**Category:** Business
**Contact email:** support@buildyournetwork.online
**Website:** https://buildyournetwork.online
**Privacy policy:** https://buildyournetwork.online/privacy
**Contains ads:** No
**In-app purchases:** No
**Price:** Free

**Pictures**, all in `docs/play-store/`
- Icon, 512 x 512: `icon-512.png`
- Feature graphic, 1024 x 500: `feature-graphic.png`
- Phone screenshots, 1080 x 1920: `screenshot-1` to `screenshot-5`, taken from the app itself. The members are made up and the portraits are drawn.

## 2. Data safety

**Does the app collect or share user data?** Yes
**Is all data encrypted in transit?** Yes. The app only talks to our server over https.
**Can users ask for their data to be deleted?** Yes
**Account deletion link:** https://buildyournetwork.online/delete-account
**Is any data shared with third parties?** No. Hosting, photo storage, email, notification and team chat (Slack alerts) companies process it for us, which Google does not count as sharing. Neither is a profile the member chooses to show others.

Tick these as **collected**. None is sold or used for ads. For every one, answer that it is **not** processed only for a moment, because we store it.

| Google's category | What it is in the app | Required? | Purpose |
|---|---|---|---|
| Name | Profile name | Required | App functionality, Account management |
| Email address | Sign-in and codes. A work email or contact email, only if the member adds one | Required | App functionality, Account management |
| User IDs | Account ID, and the LinkedIn account ID if the member uses LinkedIn | Required | App functionality, Account management |
| Phone number | Only if the member adds it for contact sharing | Optional | App functionality |
| Other info (personal) | Date of birth (18+ check) and gender (optional), both hidden from other members. Role, company, bio, goal, what they are working on, who they would like to meet, skills, interests, profile links, how they heard about us | Required (some fields optional) | App functionality, Personalization, Analytics, Fraud prevention, security and compliance |
| Approximate location | The city the member types. The app does not read the phone's location | Optional | App functionality, Personalization |
| Photos | Profile photos the member picks, and pictures they send in a chat | Required | App functionality |
| Other in-app messages | Chats between connected people, and priority messages | Optional | App functionality |
| App interactions | Connects, skips, likes on posts, last active time | Required | App functionality, Personalization, Analytics |
| Other user-generated content | Circle posts, feedback to us, and reports about members | Optional | App functionality, Fraud prevention, security and compliance |
| Device or other IDs | The phone's notification address, only if notifications are allowed, and a random ID for this installation, sent to Expo when the app checks for updates | Required | App functionality |

Tick **not collected**: home address, payment and financial info, health, precise location, contacts, calendar, SMS, call logs, videos, audio, files, search history, web history, installed apps, crash logs, diagnostics.

**Different from the website:** the app has no Google Analytics, no cookies banner and no "Detect my location". Don't copy those from the privacy policy into this form.

## 3. App content forms

- **Target age:** 18 and over only
- **Ads:** none
- **Advertising ID:** the app does not use it
- **Content rating:** choose the social or communication type. Users interact: yes. Users share content: yes. Location shared with others: yes, the city on a profile. Violence, sex, drugs, gambling: none from the app itself. Report and block: yes, both.
- **Government, financial or health app:** no
- **App access:** "All or some functionality is restricted". Give Google the email and password of a review account, and the notes below.

**Notes for Google's reviewers** (paste these into App access)

> On the opening page, choose "I already have an account". Enter the email and password, then choose "Sign in". No code is needed.
>
> To see more people, open Discover, tap Filters and choose "Anywhere".
>
> Report or block: open a member's profile or a chat, then the three dots at the top. For a Circles post, use the menu on the post.
>
> Delete account: Profile, then "Delete account" at the bottom.
>
> Nothing is sold in the app.

## 4. Before submitting

**About Premium**
- Nothing is sold in the app. It has no prices, no checkout and no link to buy, because Google requires its own billing for digital goods.
- It does say that Premium members see who would like to connect with them by name. Members who already have Premium keep it in the app.

**Still to do**
1. **Review account.** Make one with its own password, a confirmed email, a photo and a finished profile. If the app asks for LinkedIn or a work email while joining, connect one, or the account can't finish joining. Then sign out, sign in with the password, and check that it opens straight into Discover. Enter its details in Play Console yourself. Do not use a real member's account.
2. **Google sign-in for the store version.** Google Play signs the app with its own key. After the first upload, copy the SHA-1 fingerprint from Play Console, App integrity, into a second Android entry in Google Cloud. Without it, "Continue with Google" fails in the store version.
3. **Links from the website to the app.** Copy the SHA-256 fingerprint from the same page into `frontend/public/.well-known/assetlinks.json`.
4. **Security updates** for the tools the app is built with, then a new build for the store with a higher version code.
5. **Testers.** An organization account does not need the closed test with 12 people that Google asks of new personal accounts.
