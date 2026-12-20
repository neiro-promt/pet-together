# Pet Together — Game Design Foundation

> **One pet. Two people. One story.**  
> Один питомец. Два человека. Одна общая история.

This document is the product baseline. New features and implementation decisions must preserve these principles unless the product owner explicitly changes them.

## 1. Product vision
Pet Together is a Telegram Mini App and companion Telegram bot where two people raise one shared creature. The relationship can be romantic, friendly, familial, or any other close bond. The game should feel warm, expressive, collectible, and worth returning to over a long period.

This is not a disposable clicker. The quality bar is a coherent, richly art-directed pixel-art world with readable feedback, polished interaction states, distinct creature identities, and reliable shared progression.

## 2. Core experience
1. A player creates a shared pet journey and invites one other person.
2. The pair chooses one of ten visually and thematically distinct eggs.
3. The egg hatches and the creature follows its own evolution line.
4. Both participants contribute through eligible activity in their shared Telegram group and through in-game care.
5. The pet, its room, inventory, memories, and progression belong to the pair.
6. Completing the first pet's full journey unlocks a second pet journey.

There is one shared creature, not one creature per participant.

## 3. Creature and art direction

### Ten egg families
The ten eggs must differ in more than palette. Each needs its own silhouette and proportions; surface material and texture; markings, ornaments, and construction details; visual motif, habitat, and personality; hatchling silhouette and evolution family; signature idle, happy, curious, sleepy, and celebration animations.

Egg families are a creative production set, not ten recolors. Final art should use consistent pixel-art sprites with deliberate pixel clusters, controlled outlines, readable silhouettes, and animation-safe proportions.

### Evolution
Each creature has exactly six visual stages after the neutral egg: baby, grown baby, young, teen, adult, and legendary. The egg is a separate pre-hatch state and does not count as an evolution stage. Evolution is unique to each family and must visibly transform anatomy, silhouette, markings, and animation—not merely scale the same sprite. The six-row atlas is `assets/creatures/evolution-sprites.svg`; all ten species use the same 32×32 cell grid and column order from `docs/CREATURE_ROSTER.md`.

The first pet's intended free-path journey is 540 days at the maximum free daily earning rate. Calendar completion is not guaranteed for every pair; it depends on eligible activity.

### Visual world
The pet's room is a persistent scene with foreground, midground, and background depth; furniture, decorations, lighting, and ambient details; contextual pet reactions and idle animations; unlockable themes, seasonal looks, and cosmetic effects.

Every major UI component should have designed states: default, pressed, disabled, loading, success, empty, error, and locked where applicable. Mobile-first layouts and accessible contrast are required.

## 4. Shared activity and progression rules

Messages are counted only in a Telegram group where the bot is present and has the required access. The bot cannot read private one-to-one conversations between the two participants.

Do not store message text. Store only the minimum event metadata needed for counting, deduplication, abuse prevention, and audit (for example chat ID, message ID, sender ID, and timestamp), subject to a documented retention policy.

### First pet

| Rule | Free | Plus |
|---|---:|---:|
| Maximum eligible messages per pair per day | 1,000 | 1,500 |
| Points per 10 eligible messages | 1 | 1 |
| Maximum points per day | 100 | 150 |

The limit is shared by the pair, not per participant. Messages beyond the daily cap do not earn points. Duplicate events, bot messages, and spam must not inflate progress.

### Second pet
The second pet unlocks only after the first pet's complete journey. It earns 2× points for the same eligible messages: Free up to 200 points/day; Plus up to 300 points/day. The 2× multiplier does not increase the message cap.

### Pet wellbeing
The pet never dies, loses earned progress, or has its evolution rolled back because the pair is inactive. Absence may affect mood or optional daily opportunities, but never punish accumulated progress.

## 5. Plus subscription
Plus is shared by the pair: one participant's valid purchase activates Plus for both linked members.

- Initial test price: 150 Telegram Stars per month (configurable; not a final commercial commitment).
- Plus raises the daily eligible-message cap from 1,000 to 1,500.
- Plus includes exclusive accessories, room themes, expanded statistics, a monthly gift, and additional quests.
- On expiry, the pair returns to Free limits. Earned points, items, pets, and progress remain.
- Payment handling must be server-verified and idempotent, with transaction history, refund handling, and access restoration.
- Do not activate real payments until explicitly approved by the product owner.

## 6. Economy and cosmetics
The core game remains meaningfully playable for free. Monetization is based on cosmetics and the shared Plus subscription, not selling progress as a standalone item.

Cosmetic categories include accessories; room furniture, decor, wallpapers, and lighting; visual effects and alternate appearances; seasonal collections; and gifts between the two participants.

Illustrative, non-final price ideas in Stars: common accessory 25, rare accessory 75, bundle 150, special appearance 250, seasonal bundle 350, Plus 150/month. All prices must be configurable and reviewed before launch.

## 7. Telegram and technical architecture
- Frontend: Telegram Mini App, mobile-first.
- Bot: Telegram Bot API, webhook-based.
- Hosting: Cloudflare Pages.
- Backend: Cloudflare Workers.
- Database: Cloudflare D1.
- Source control: GitHub.

Security and reliability requirements:
- validate Telegram WebApp init data on the server;
- never trust client-submitted user identity, balances, or purchase status;
- use idempotency for message events and payments;
- enforce pair-wide daily caps atomically on the server;
- separate pair membership, pet journey, inventory, room state, and transactions in the data model;
- keep secrets out of the repository and client bundle;
- implement backups/export and clear retention rules before public launch.

Free hosting tiers are suitable for an initial prototype, but their limits and current terms must be checked before production use.

## 8. Quality gates
A feature is not complete merely because it renders. Before calling it done, verify visual consistency with the pixel-art direction; mobile usability; all interaction states and feedback; correct shared-pair behavior; server-side validation and abuse resistance where relevant; persistence across refreshes and sessions; graceful loading, empty, offline, and error states; and no regressions in progression or economy rules.

## 9. Delivery sequence
1. Product foundation and visual system.
2. High-fidelity mobile home screen and navigation.
3. Ten egg concepts and sprite/animation specifications.
4. Egg selection and pair onboarding.
5. Pet scene, care interactions, inventory, and room.
6. Evolution and 540-day progression engine.
7. Telegram bot, pair linking, and privacy-safe activity counting.
8. Backend persistence, security, and abuse prevention.
9. Store, Plus, and Stars payment integration after explicit approval.
10. QA, accessibility, performance, and deployment.

## 10. Decision discipline
The numbers and product rules in this document are the current agreed baseline. Do not silently change the 540-day journey, daily caps, shared Plus model, second-pet unlock, or 2× second-pet multiplier. Any proposed change must be called out and approved before implementation.
