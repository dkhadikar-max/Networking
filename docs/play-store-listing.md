# Google Play: store listing and data safety

Draft, December 29, 2026. Answers come from the phone app and server code as merged that day. Read them before submitting: the data safety form is a declaration you make to Google.

## 1. Store listing

**App name** (30 max)
Build Your Network

**Short description** (80 max)
Meet founders, builders and professionals with your goals, then start a chat.

**Full description** (4,000 max)

Build Your Network helps you meet the right professional people: a co-founder, a collaborator, or someone who is working on the same thing as you.

Say what you are looking for, and see people with matching goals and interests. When you both want to connect, you can start talking.

HOW IT WORKS
• Create a profile with your goal, skills, interests and what you are working on
• Browse people one at a time, and connect or skip
• Match when the interest is mutual
• Chat, with suggested openers if you are not sure how to begin

FIND THE RIGHT PEOPLE
• Filter by goal, interest and location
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
- At least 2 phone screenshots; 4 or more is better. Use made-up members, never real ones. Suggested: Discover, a match, a chat, your profile.

## 2. Data safety

**Does the app collect or share user data?** Yes
**Is all data encrypted in transit?** Yes. The app only talks to the server over https.
**Can users ask for their data to be deleted?** Yes
**Account deletion link:** https://buildyournetwork.online/delete-account
**Is any data shared with third parties?** No. Hosting, photo storage, email and push companies process it for us, which Google does not count as sharing. Neither is a profile the member chooses to show others.

Tick these as **collected**. None is sold or used for ads.

| Google's category | What it is in the app | Required? | Purpose |
|---|---|---|---|
| Name | Profile name | Required | App functionality, Account management |
| Email address | Sign-in and codes | Required | App functionality, Account management |
| User IDs | Account ID | Required | App functionality, Account management |
| Other personal info | Bio, headline, goal, skills, interests, profile links | Required (some fields optional) | App functionality, Personalization |
| Approximate location | City, and a position rounded to about 1 km on the phone | Optional | App functionality, Personalization |
| Photos | Profile photos | Required | App functionality |
| Other in-app messages | Chats between matches | Optional | App functionality |
| App interactions | Connects, skips, last active time | Required | App functionality, Personalization |
| Other user-generated content | Reviews, and reports about members | Optional | App functionality, Fraud prevention, security and compliance |
| Device or other IDs | Push notification token | Optional | App functionality |

Tick **not collected**: phone number, home address, payment and financial info, health, precise location, contacts, calendar, SMS, call logs, videos, audio, files, web history, installed apps, crash logs, diagnostics, advertising ID.

## 3. App content forms

- **Target age:** 18 and over only
- **Ads:** none
- **Content rating:** choose the social or communication type. Users interact: yes. Users share content: yes. Location shared with others: yes, the city on a profile. Violence, sex, drugs, gambling: none from the app itself. Report and block: yes, both.
- **Government, financial or health app:** no
- **App access:** "All or some functionality is restricted". Give Google the email and password of a review account. See "Before submitting".

## 4. Before submitting

**Fixed in the code, needs a new store build**
- A confirmed member is no longer asked for an emailed code on a new phone, so Google's reviewer can sign in.
- Microphone, camera and exact location permissions are removed. The app used none of them.
- The app's privacy screen no longer mentions crash reporting or analytics.
- "Create one" on the app's sign-in screen now opens the website's sign-up page. It used an address the server had retired.
- The website has a page explaining how to delete an account.

**Still to do**
1. **Review account.** Make one on the website with its own password, a confirmed email, a photo and a finished profile. Enter its details in Play Console yourself. Do not use a real member's account.
2. **Pictures:** phone screenshots.
