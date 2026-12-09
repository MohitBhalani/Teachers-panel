# Student App APIs

Base URL: `http://localhost:5000/api/app`
Response format: `{ "success": true|false, "message": "...", "data": ... }`
Auth: `Authorization: Bearer <token>` (token `verify-otp` mathi male)

> Panel (admin) token aa APIs ma chalshe nahi, ane app token panel ma nahi.

## Session (token) rules
- Token ma **fixed expiry nathi**. Je account roj vapray che teno token chalto j rahe che.
- **7 divas sudhi app na vaparyu** to session expire → `401` with `code: "SESSION_EXPIRED"` → fari OTP login.
- `401` ma `code` thi karan khabar pade: `SESSION_EXPIRED` · `ACCOUNT_DELETED` · (bija: token invalid/missing).
- 7 divas `APP_INACTIVITY_DAYS` (`.env`) thi badli shakay.

---

## 1. Login flow

```
GET  /auth/roles                      -> Parent / Child selection screen
POST /auth/send-otp    {mobile, role}
POST /auth/resend-otp  {mobile}
POST /auth/verify-otp  {mobile, otp}  -> token + nextStep
```

### GET `/auth/roles`  (public)
```json
{ "data": [ { "key": "PARENT", "label": "Parent", "description": "..." },
            { "key": "CHILD",  "label": "Child / Student", "description": "..." } ] }
```

### POST `/auth/send-otp`  (public)
Body: `{ "mobile": "9876543210", "role": "PARENT" }`
- `mobile`: 10 digit (6-9 thi start). `+91`, `91`, `0` prefix ane space/dash chalshe (normalize thay che).
- `role`: `PARENT` | `CHILD`
- Response: `{ expiresIn: 300, resendIn: 30, devOtp: "123456" }` — `devOtp` **fakt dev mode** ma aave (OTP_DEV_MODE=true).
- Errors: `400` invalid mobile/role · `409` aa mobile biji role tarike registered che · `403` account inactive · `429` cooldown / hourly limit (`retryAfter` seconds sathe) · `429` **blocked** (niche)

### POST `/auth/resend-otp`  (public)
Body: `{ "mobile": "9876543210" }` — pehla `send-otp` thayelu hovu joiye.
- Cooldown **30 sec**, ane **1 kalak ma max 5** OTP. `429` ma `retryAfter` (seconds) aave.

### POST `/auth/verify-otp`  (public)
Body: `{ "mobile": "9876543210", "otp": "123456" }`
- OTP **5 minute** valid.
- **5 galat OTP** pachhi aa mobile number **24 kalak mate block** (send / resend / verify badhu `429`):
  `{ "success": false, "message": "Too many wrong OTP attempts...", "blocked": true, "retryAfter": 86400, "blockedUntil": "..." }`
  (24 kalak `OTP_BLOCK_HOURS`, 5 prayas `OTP_MAX_ATTEMPTS` thi badli shakay.) Galat prayas navo OTP mangva thi reset nathi thata.
- Success:
```json
{ "data": {
    "token": "<jwt>",
    "isNewUser": true,
    "restored": false,
    "user": { "id": "...", "mobile": "9876543210", "role": "PARENT", "name": null },
    "profiles": [],
    "nextStep": "ENTER_NAME",
    "subscriptionEnforced": false,
    "subscriptions": [ { "profileId": "...", "name": "Aarav", "active": false, "subscriptions": [] } ]
} }
```
- `restored: true` = pehla delete karelo account (niche) fari login thi pacho aavyo — badho data (children, history) pacho male.

### `nextStep` (app aa mujab screen batave)
| nextStep | Matlab |
|---|---|
| `ENTER_NAME` | Name haju lakhyu nathi → `PUT /me` |
| `ADD_CHILDREN` | (Parent) haju ek pan child profile nathi → `POST /profiles` |
| `HOME` | Badhu ready → Board / Standard / Medium / Subject selection |

---

## 2. Profile APIs  (token joiye)

### GET `/me`
Latest `{ user, profiles, nextStep, subscriptionEnforced, subscriptions }`.

### PUT `/me`
Body: `{ "name": "Ramesh Patel" }` (2–50 chars)
- **Mobile number update nathi thatu** — body ma `mobile` moklo to `400`.
- **Child** account ma name save thay tyare tenu potanu `SELF` profile automatically bane (result/history aa profile par).

### DELETE `/me`  — account delete (soft)
Body: `{ "confirm": true }` (aa vagar `400`).
- Account **soft delete** thay che: badho data (children, tests, history, subscriptions) **database ma rahe che**.
- Token turant band (`401 ACCOUNT_DELETED`). Same mobile thi fari OTP login karo to account **restore** thay (`restored: true`) ane badho data pacho.

### Profiles — Parent ni children
| Method | Path | Notes |
|---|---|---|
| GET | `/profiles` | Parent: children list · Child: potanu 1 SELF profile |
| POST | `/profiles` | **Parent only.** Body `{name}`. **Children ni koi limit nathi.** Same naam (case-insens) nahi. Pehla parent nu name hovu joiye |
| PUT | `/profiles/:id` | Rename (potana profile j). Child ma SELF rename kare to account name pan sync thay |
| DELETE | `/profiles/:id` | **Parent only**, fakt CHILD profile. **Soft delete** (history jalvay) |

Profile object: `{ "id": "...", "name": "Aarav", "kind": "CHILD" | "SELF" }`

---

## 3. Rules summary
- **1 mobile = 1 account.** PARENT mobile CHILD tarike login nahi kari sake (ane ulat) → `409`.
- **Test / result / history / subscription** `profile id` (child) par save thase. Parent child profile select kari ne test aapse.
- Dev mode: OTP hamesha `123456`. Production ma `OTP_DEV_MODE=false` + SMS provider joiye (hamna pending).
- **Badhu free che** (selection, tests). Subscription lock `ENFORCE_SUBSCRIPTION=true` karvathi j lagse (niche M8).

---

# M6 — Selection, Test (paper), Result, History

Badha endpoints ma token joiye (`Authorization: Bearer <token>`).

## 4. Selection (Board → Medium → Standard → Subject → Chapter → Marks)

Panel ma darek record **ek j var** bane che (master) ane pachhi combinations sathe **link** thay che:
Board → Medium (board ma kaya medium) → Standard (Board + Medium ma kaya standard) → Subject (Board + Medium + Standard ma kaya subject) → Chapter (e subject combination na chapters).
App ne fakt **linked + active** records j male che. Ek j subject (e.g. Maths) GSEB ane CBSE ma alag chapters rakhi shake.

**Order:** `boards` → `mediums?board` → `standards?board&medium` → `subjects?board&medium&standard` → `chapters?subject`

| API | Notes |
|---|---|
| `GET /boards` | `[{id,name,isDefault}]` — `isDefault=true` (GSEB / Gujarat) pehla thi select rakhvu |
| `GET /mediums?board=ID` | board sathe linked mediums: `[{id,name,subjectCount}]` — `subjectCount` 0 hoy to medium grey karo |
| `GET /standards?board=ID&medium=ID` | `board` na moklo to default board. `medium` moklo to fakt je standards ma e medium na subjects hoy |
| `GET /subjects?board=ID&standard=ID&medium=ID` | `[{id,name,subjectMasterId,medium,standard,questionCount,availableMarks,marksOptions:[{marks,available}]}]` (`board` na moklo to default board) |
| `GET /chapters?subject=ID` | `[{id,name,questionCount,availableMarks}]` — aa board/medium/standard na j chapters, ena order ma |

- **`subjects` ni `id` = subject combination id** (board + medium + standard + subject). Aa j id `chapters?subject`, `tests/start` (`subjectId`), subscription plans/orders/access ma vaparo. `subjectMasterId` fakt jankari mate (badha boards ma same "Maths").
- **Marks selection:** `marksOptions` e subject combination ni marks list che. `available:false` = aa marks no paper banavva mate questions purta nathi → app ma disable batavo.
- Inactive board/medium/standard/subject/chapter (master ke link) ane inactive question app ma aavta nathi.

## 5. Test (question paper) flow

```
POST /tests/start            -> paper generate (exact marks) + questions
PUT  /tests/:id/answer       -> ek answer save (optional, resume mate)
POST /tests/:id/submit       -> submit + result
GET  /tests/:id/result       -> result (pachhi pan jovu hoy to)
GET  /tests/:id              -> chalu test resume (answers sathe)
GET  /results                -> history
```

**Test rules:** **Timer nathi.** **Negative marking nathi.** Darek question **1 mark** no che (paper ma questions ni sankhya = `totalMarks`). Sachu = 1 mark, galat/unanswered = 0.

### POST `/tests/start`
```json
{ "profileId": "...", "subjectId": "...", "chapterIds": ["...", "..."], "totalMarks": 25 }
```
- `profileId`: potanu profile (Parent ma child profile, Child ma SELF).
- `chapterIds`: 1 ke vadhu chapters (e j subject na).
- `totalMarks`: subject na `marksOptions` mathi ek.
- **Dar vakhte random** paper. **Question order + option order shuffle** thay che — **True/False na options pan MCQ ni jem shuffle** (True/False kyarek upar, kyarek niche).
- Response ma **correct answer nathi aavtu**:
```json
{ "data": { "attemptId": "...", "status": "IN_PROGRESS", "totalMarks": 25,
  "meta": { "boardName": "GSEB", "standardName": "...", "mediumName": "Gujarati", "subjectName": "...", "chapterNames": ["..."] },
  "questions": [
    { "questionId": "...", "type": "MCQ", "text": "...", "imageUrl": null, "marks": 1,
      "options": [ {"id":"...","text":"..."} ], "selectedOptionId": null },
    { "questionId": "...", "type": "MATCH", "text": "Match the following", "imageUrl": null, "marks": 1,
      "items":   [ {"id":"i1","text":"India","selectedOptionId":null}, {"id":"i2","text":"France","selectedOptionId":null} ],
      "options": [ {"id":"o1","text":"Paris"}, {"id":"o2","text":"Delhi"}, {"id":"o3","text":"Rome"} ] } ] } }
```
- Question `type`: `MCQ` · `FILL_BLANK` · `TRUE_FALSE` · `MATCH` (jodka jodo).
- Errors: `404` profile/subject, `400` marks subject ma allowed nathi / chapters galat / **questions purta nathi** (`availableMarks` sathe) / exact marks match nathi thata.
- **Subscription lock ON hoy** (`ENFORCE_SUBSCRIPTION=true) ane child ne aa subject no active subscription na hoy → `402` `{ subscriptionRequired: true, subjectId, profileId }` (M8 jovo). Lock default **OFF** che.

### MATCH ("jodka jodo") question
- `items` = ડાબી બાજુ na (e.g. 2 questions), `options` = jamni bajuna (e.g. 3 options, ek vadhu hoi shake).
- Darek item mate **ek option** select karvo; **ek option ek j item mate** vapray. Je option vapray gayo e bija item mate fari na aape (app e remaining options j batavva).
- Marking **all-or-nothing**: **badhi jodi sachi** to 1 mark, nahitar 0.

### PUT `/tests/:id/answer`
- **MCQ / FILL_BLANK / TRUE_FALSE:** `{ "questionId": "...", "optionId": "..." }` — answer **clear** karva `optionId: null`.
- **MATCH:** `{ "questionId": "...", "matches": [ { "itemId": "i1", "optionId": "o2" }, { "itemId": "i2", "optionId": null } ] }` — current **purri state** moklo (list ma na hoy te unanswered). Ek option be var vaparyo → `400`.
- Galat prakar (e.g. MATCH ma `optionId`) → `400`. Submit pachhi `409`.

### POST `/tests/:id/submit`
Body optional: `{ "answers": [ { "questionId": "...", "optionId": "..." }, { "questionId": "...", "matches": [...] } ] }` — je answers save na thaya hoy te ek sathe moklo. Pachhi grading thay che. Pehla thi submit hoy to `409`.

### Result shape (submit response ane `GET /tests/:id/result`)
```json
{ "attemptId": "...", "profileId": "...", "meta": {...}, "totalMarks": 25, "score": 17, "percentage": 68,
  "correctCount": 14, "wrongCount": 3, "unansweredCount": 2, "submittedAt": "...",
  "questions": [
    { "questionId": "...", "type": "MCQ", "text": "...", "marks": 1,
      "options": [ {"id":"...","text":"...","isSelected":true,"isCorrect":false} ],
      "selectedOptionId": "...", "correctOptionId": "...",
      "result": "WRONG",            // CORRECT | WRONG | UNANSWERED
      "marksAwarded": 0 },
    { "questionId": "...", "type": "MATCH", "marks": 1,
      "options": [ {"id":"o1","text":"Paris"}, ... ],
      "items": [ { "id":"i1","text":"India","selectedOptionId":"o2","correctOptionId":"o2","isCorrect":true }, ... ],
      "result": "CORRECT", "marksAwarded": 1 } ] }
```
- **Options nu order test vakhte je hatu e j result ma** (re-shuffle nathi thatu).
- Result **snapshot** che: pachhi panel ma question edit/delete thay to pan result badlay nahi.

## 6. History (profile-wise)
`GET /results?profileId=ID&page=1&limit=10` — fakt **submitted** tests, navu pehla. `profileId` na moklo to potana badha profiles. (`limit` max 50)
```json
{ "data": { "items": [ { "attemptId":"...","profileId":"...","profileName":"Aarav","meta":{...},
   "totalMarks":25,"score":17,"percentage":68,"correctCount":14,"wrongCount":3,"unansweredCount":2,"submittedAt":"..." } ],
   "total": 1, "page": 1, "limit": 10 } }
```
Delete karela (soft) profile ni history pan malti rahe che.

---

# M8 — Subscription (standard + subject wise, darek child mate)

Token joiye (`Authorization: Bearer <token>`).

## Concept
- **Subscription = ek child + ek subject** (subject pehla thi ek standard ane ek medium no che). Parent potana child mate subject kharide; biji child ne e subject nathi male.
- **Plan = ek subject ni yearly price** (panel ma set thay; standard na badha subjects ni ek price pan ek sathe set thay).
- Selection (board/standard/medium/subject) badhu **free**. Payment fakt exam (test) vakhte — e lock **haju off** che (`ENFORCE_SUBSCRIPTION=false`); payment module live thay pachhi `true` karvu.

## Rules
- Badha subscription **31 May (IST, 23:59:59)** ae expire. 1 Jun thi nu cycle.
- **Price = yearly price × (baaki rahela mahina ÷ 12)**, kharidvani month gani ne. Tarikh **India time (IST)** mujab.

| Kharido | Mahina | ₹1000 plan |
|---|---|---|
| Jun | 12 | ₹1000 |
| Jul | 11 | ₹916.67 |
| Aug | 10 | ₹833.33 |
| Sep | 9 | ₹750 |
| Oct | 8 | ₹666.67 |
| Nov | 7 | ₹583.33 |
| Dec | 6 | ₹500 |
| Jan | 5 | ₹416.67 |
| Feb | 4 | ₹333.33 |
| Mar | 3 | ₹250 |
| Apr | 2 | ₹166.67 |
| May | 1 | ₹83.33 |

- Order banti vakhte **amount freeze** thay che (pachhi plan price badlo to jana orders par asar nahi).
- Ek child ne ek subject cycle ma **ek j var**. Active hoy tyare e j child+subject no navo order → `409`. Biju subject ke biji child mate order thai shake.

## Flow (Razorpay checkout)
```
GET  /subscription/plans?profileId&board&standard&medium&subject  -> subjects ni price + "aaje ketla paisa" (payable)
POST /subscription/orders   {profileId, planId}            -> order banavo -> Razorpay checkout kholo
POST /subscription/verify                                   -> checkout success pachhi verify -> subject active
GET  /subscription?profileId                                -> child na active subjects
GET  /subscription/history?profileId                        -> subscriptions history
GET  /subscription/access?profileId&subjectId               -> aa child aa subject vapari shake?
```

### GET `/subscription/plans`
Query (badha optional): `profileId` (purchased marks mate), `board`, `standard`, `medium`, `subject` (subject combination id).
```json
{ "data": { "enforced": false,
  "plans": [ { "planId": "...", "subject": {"id":"...","name":"Maths"}, "standard": {"id":"...","name":"Std 10"},
     "board": {"id":"...","name":"GSEB"}, "medium": {"id":"...","name":"Gujarati"}, "description": "",
     "payable": { "amount": 416.67, "amountPaise": 41667, "currency": "INR", "yearlyPrice": 1000,
                  "monthsCharged": 5, "isFullYear": false, "validTill": "2027-05-31T18:29:59.999Z" },
     "purchased": null } ] } }
```
`payable.amount` aaje kharidso to je paisa. `purchased` (profileId moklyo hoy ane e child e kharidyu hoy to) `{ endsAt, daysLeft }`. `validTill` = 31 May (UTC ISO; IST ma 23:59).

### POST `/subscription/orders`
`{ "profileId": "...", "planId": "..." }` → `201`
```json
{ "data": { "orderId": "...", "gateway": "razorpay", "keyId": "rzp_...", "razorpayOrderId": "order_...",
  "amount": 416.67, "amountPaise": 41667, "currency": "INR", "planName": "Maths",
  "profile": { "id": "...", "name": "Aarav" },
  "subject": { "id": "...", "name": "Maths", "standard": "Std 10", "medium": "Gujarati", "board": "GSEB" },
  "payable": { ... }, "prefill": { "name": "...", "contact": "+919876543210" } } }
```
- Razorpay checkout ma `key = keyId`, `order_id = razorpayOrderId`, `amount = amountPaise` vapro.
- 15 minute ma e j child+subject mate pharithi call karo to **e j order** pacho aave (duplicate nahi).
- Errors: `404` profile (potanu na hoy / inactive) ke plan (inactive plan/subject) · `409` e child pase e subject already active (`endsAt` sathe) · `502` gateway problem.

### POST `/subscription/verify`
Razorpay checkout success callback na 3 values ane `orderId`:
```json
{ "orderId": "...", "razorpay_order_id": "...", "razorpay_payment_id": "...", "razorpay_signature": "..." }
```
→ `{ profileId, active: true, subscriptions: [ { id, profileId, subjectId, subjectName, standardName, mediumName, boardName, planName, amountPaid, monthsCharged, startsAt, endsAt, daysLeft } ] }` (e child na badha active subjects)
- Idempotent (pharithi moklo to pan `200`).
- `400` signature/amount galat · `409` payment cycle expire pachhi aavyu / duplicate payment (refund joiye — support).
- Payment success pachhi app band thai jaay to pan **webhook** subscription activate kari deshe.

### GET `/subscription`
- `?profileId=ID` → `{ profileId, active, subscriptions: [...] }` (e child na active subjects; expired nathi aavta).
- profileId vagar → `{ active, profiles: [ { profileId, name, active, subscriptions: [...] } ] }` (badha children).

### GET `/subscription/history`
`?profileId=ID` (optional) → badha subscriptions (active + expired), navu pehla: `{ ...subscription, status: "ACTIVE" | "EXPIRED" }`.

### GET `/subscription/access?profileId=ID&subjectId=ID`
`{ enforced, allowed, subscribed, subscription }` — `allowed = !enforced || subscribed`. Test shuru karva pehla app aa check kari ne paywall batavi shake.

### Bija APIs ma
`GET /me` ane verify-otp response ma `subscriptionEnforced` + `subscriptions` (darek child: `{ profileId, name, active, subscriptions }`) aave che.

## Webhook (Razorpay dashboard ma set karvu)
`POST /api/webhooks/razorpay` — events: `payment.captured`, `order.paid`, `payment.failed`.
Secret `.env` ma `RAZORPAY_WEBHOOK_SECRET`. Signature `X-Razorpay-Signature` (HMAC SHA256 of raw body) check thay che.

## Dev / testing (PAYMENT_MODE=mock)
Real Razorpay vagar flow test karva: `POST /subscription/dev/pay` `{ "orderId": "..." }` → `razorpay_*` values return kare (fakt mock mode ma). Pachhi `/verify` ma moklo.
Production ma `PAYMENT_MODE=razorpay` + `RAZORPAY_KEY_ID` / `RAZORPAY_KEY_SECRET` joiye (mock mode production ma start j nahi thay).

## Subscription lock (free vs paid)
- `.env`: `ENFORCE_SUBSCRIPTION=false` (default) → badhu free; `POST /tests/start` ma koi subscription check nathi.
- `ENFORCE_SUBSCRIPTION=true` → child ne subject no active subscription na hoy to `POST /tests/start` → `402 { subscriptionRequired: true, subjectId, profileId }`. App aa vakhte plans/paywall batave.
- Payment module live (Razorpay keys sathe test) thay pachhi j `true` karvu.

---

# M7 — Question images

Koi pan question (MCQ / Fill in the blanks / True-False / Match) ma **optional image** hoi shake (e.g. map, diagram). Student e image joi ne answer aapvo. Image wala questions **panel ma ek-ek** add thay (Excel import ma image nathi).

App ma fakt `imageUrl` vaparvo — **test start / resume / result** ni badhi questions ma aave che:
```json
{ "questionId": "...", "type": "MCQ", "text": "Which colour is the circle?", "imageUrl": "https://res.cloudinary.com/.../abc.png", "marks": 1, "options": [ ... ] }
```
- `imageUrl` na hoy to `null` (image vagar nu question).
- Image Cloudinary par host thay che (https, CDN). App ma normal image view (e.g. `Image.network`) thi dekhadvi.
- Test no **snapshot** che: pachhi panel ma question ni image badli/delete kari to pan junu result ane chalu test ni image dekhati rahe che (storage mathi tyare j delete thay jyare koi question/test vaparti na hoy).

## Panel API (admin / teacher)
```
POST /api/panel/uploads/question-image      multipart/form-data, field "file"   -> { url, publicId, bytes, provider }
POST /api/panel/questions                   body ma  "image": { "url": "...", "publicId": "..." }  (ya null / omit)
PUT  /api/panel/questions/:id               image omit = jem chhe tem · image: null = kadhi nakho · image: {...} = badlo
```
- Allowed: **JPG, PNG, WEBP, GIF**, max **5MB**. Type file na content (magic bytes) thi check thay che; **SVG allow nathi**.
- Cloudinary ma image auto resize thay che (max 1600px).
- Fakt amari storage ma upload karelu image j question ma save thay (bahar ni URL reject).

## Storage setup (`backend/.env`)
| Key | |
|---|---|
| `STORAGE_MODE=local` | Dev: `backend/uploads/` ma save, `PUBLIC_URL` thi serve. **Production ma allowed nathi.** |
| `STORAGE_MODE=cloudinary` | Live: `CLOUDINARY_CLOUD_NAME`, `CLOUDINARY_API_KEY`, `CLOUDINARY_API_SECRET` (cloudinary.com → Dashboard → API Keys) |
| `CLOUDINARY_FOLDER` | Default `teachers-app` (images `teachers-app/question-images/` ma) |
