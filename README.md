# Teachers & Student Project

Admin **panel** (React) + **backend APIs** (Node, MongoDB) jena par student **mobile app** chale che.
Detailed planning: [PLAN.md](PLAN.md) · App developer API doc: [backend/docs/APP_API.md](backend/docs/APP_API.md)

```
backend/   Node + Express + MongoDB (panel APIs + student app APIs + Razorpay)
panel/     React (Vite) admin panel
```

## Requirements
- Node.js 20+
- MongoDB (local `mongodb://127.0.0.1:27017`)

## First-time setup
```bash
cd backend
npm install
cp .env.example .env        # JWT_SECRET vagere badlo
npm run seed:admin          # Super Admin (admin@example.com / Admin@12345 - .env ma badli shako)
npm run seed:masters        # Default board GSEB + mediums (Gujarati / Hindi / English), mediums GSEB sathe linked. Plans (price per subject) panel ma set karo

cd ../panel
npm install
```

## Run
```bash
cd backend && npm run dev     # http://localhost:5000  (health: /api/health)
cd panel   && npm run dev     # http://localhost:5173
```
Login: `.env` ma set karelo Super Admin email/password. Teachers ne panel ma "Teachers" page thi banavo.

## Tests (backend)
```bash
cd backend
npm test            # badhi suites (~8 min, temp databases banave ane delete kare)
npm test -- m3 m8   # fakt aa suites
```
Suites: `m3` Questions · `m4` Excel import · `m5` App login/profile · `m6` Test/result/history · `m7` Question images · `m8` Subscription (per child + subject) · `m9` Orders/Transactions · `m10` Selection (masters + mappings, strict order, duplicate prevention, data upgrade) · `m11` Match questions + strict Excel import · `m13` Permissions/roles · `m14` App session, OTP block, account delete · `m15` Subscription lock ON.

## Important settings (`backend/.env`)
| Key | Meaning |
|---|---|
| `OTP_DEV_MODE=true` | App OTP hamesha `123456` (SMS provider haju decide nathi). **Production ma false.** |
| `PAYMENT_MODE=mock` | Fake Razorpay (dev). Live mate `razorpay` + `RAZORPAY_KEY_ID/SECRET/WEBHOOK_SECRET`. **Production ma mock start j nahi thay.** |
| `STORAGE_MODE=local` | Question images backend/uploads ma (dev). Live mate `cloudinary` + `CLOUDINARY_*` keys. **Production ma local allowed nathi.** |
| `APP_INACTIVITY_DAYS=7` | App session: roj vaparo to kyarey expire nahi; 7 divas na vapro to login fari |
| `OTP_MAX_ATTEMPTS=5` / `OTP_BLOCK_HOURS=24` | 5 galat OTP pachhi mobile 24 kalak block |
| `ENFORCE_SUBSCRIPTION=false` | `true` karo to child ne subject no active subscription vagar test start nahi thay (payment module live thay pachhi j `true` karvu) |

## Modules
| | |
|---|---|
| Panel | Teachers + Roles (permission-wise sidebar, Super Admin e badha toggles) · Selection: master records + mappings, Board → Medium → Standard → Subject → Chapter (darek record ek j var, ghana combinations ma link; board-wise alag chapters) · Question Bank (MCQ · Fill blank · True/False · Match "jodka jodo", Excel import with one 6-column sheet incl. Match rows (2 items + 3 options), all-or-nothing, images 5MB) · Plans (price per subject, bulk price per standard) · Orders · Transactions |
| App APIs | OTP login (5 galat = 24h block) · sliding session (7 divas) · Parent/Child profiles (no child limit) · account soft delete + restore · Selection (board → medium → standard → subject → chapter) · exact-marks paper (1 mark/question, no timer, no negative) + shuffle · result · history · Subscription per child + subject (31 May cycle, Razorpay) |

## Pending (decide thaya pachhi)
SMS provider · live Razorpay + Cloudinary keys test · hosting/production setup · subscription lock enable (`ENFORCE_SUBSCRIPTION=true`) payment module live thay pachhi.
