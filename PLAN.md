# Teachers & Student Project — Master Plan

**Scope:** Aapde manage kerva nu: **Panel (React) + Backend APIs (Node + MongoDB)**.
Mobile app aapde nathi banavta — pan app mate jetli APIs joiye te badhi backend ma banavi.

**Stack:** React (panel) · Node.js + Express · MongoDB (Mongoose) · JWT (panel) · OTP (app)

---

## 1. Roles

| Role | Platform | Su kari sake |
|---|---|---|
| Super Admin | Panel | Teachers create/edit/delete (email + password), selection masters, orders/transactions joi sake |
| Teacher | Panel | Email+password thi login, questions CRUD, Excel import |
| Parent | App (API) | Mobile+OTP login, name, children profiles create |
| Child/Student | App (API) | Mobile+OTP login, name, test aapi sake, result/history |

---

## 2. Project Structure (monorepo)

```
Teachers panel and app/
├── PLAN.md
├── backend/
│   ├── src/
│   │   ├── config/            # db, env, razorpay, storage
│   │   ├── models/            # Mongoose schemas
│   │   ├── modules/
│   │   │   ├── auth/          # panel login (superadmin + teacher)
│   │   │   ├── teachers/
│   │   │   ├── selection/     # board, standard, subject, chapter, medium
│   │   │   ├── questions/     # CRUD + excel import + shuffle util
│   │   │   ├── app-auth/      # OTP, roles, profile
│   │   │   ├── app-content/   # selections + questions for app
│   │   │   ├── tests/         # attempt + result + history
│   │   │   ├── subscription/  # (last)
│   │   │   └── orders/        # (last) razorpay data
│   │   ├── middlewares/       # auth, role guard, validate, error
│   │   ├── utils/             # shuffle, excel, response helpers
│   │   └── app.js / server.js
│   └── package.json
└── panel/                     # React (Vite)
    └── src/ pages · components · services(api) · store · routes
```

Har module ma: `route → controller → service → model` (+ validation).

---

## Progress
- [x] M0 Foundation
- [x] M1 Panel Auth + Teacher Management (API tested; UI built)
- [x] M2 Selection masters (Board, Standard, Subject+marks, Chapter; Medium pending, Board parent/child pending)
- [x] UI redesign (design system, toasts, confirm dialogs, responsive)
- [x] M3 Question bank (manual CRUD, MCQ/Fill-blank/True-False, teacher edit/delete permissions) — 41 API tests pass
- [x] M4 Excel import + template (dry-run preview, row-wise errors, max 500 rows/5MB) — 35 API tests pass
- [x] M5 App APIs: OTP auth + Parent/Child profile — 60 API tests pass (docs: backend/docs/APP_API.md)
- [x] M6 App APIs: selection, exact-marks paper + shuffle, test, result (snapshot), profile-wise history — 85 API tests pass
- [x] M8 Subscription (31 May cycle, monthly pro-rata IST, Razorpay order/verify/webhook, mock mode, panel Plans page) — 96 API tests pass; live Razorpay keys thi test baki
- [x] M9 Orders & Transactions panel (filters, IST dates, Razorpay user data, summary, CSV export, refund-required tracking) — 107 API tests pass
- [x] M10 Selection v2: Board independent (no parent/child), Medium (Gujarati/Hindi/English, subject-wise), Standard ek var ghana boards ma, Subject/Question medium-wise — tests m10
- [x] M11 Questions v2: marks fixed 1, True/False options shuffle, new type MATCH ("jodka jodo"), Excel: no Marks column, one sheet / 6 columns only; a MATCH row = 2 items + 2 answers + 1 extra option (bigger match questions are added in the panel), all fields required, any error = whole sheet rejected — tests m4, m11
- [x] M13 Permissions: Roles + per-teacher overrides, Super Admin all toggles, teachers can edit but not delete by default, permission-wise panel sidebar — tests m13
- [x] M14 App v2: no child limit, OTP 5 wrong = 24h block, sliding session (7 days inactivity), image max 5MB, account soft delete + restore on login — tests m14
- [x] M15 Subscription v2: per child + subject (plan = subject price, bulk price per standard), lock flag `ENFORCE_SUBSCRIPTION` (default OFF, free for now) — tests m8, m9, m15
- [x] M7 Question images (Cloudinary + local dev storage; one-by-one in panel; safe cleanup; snapshot-safe) — 72 API tests pass; live Cloudinary keys thi test baki

## 3. Modules (build order)

### M0 — Foundation
- Monorepo setup, Express app, Mongo connection, env config
- Common: response format, error handler, validation (Joi/Zod), JWT middleware, role guard
- React panel setup: Vite, router, axios instance, layout, protected routes
- Super Admin seed script (first super admin)
**Done when:** backend + panel run thay, health API chale, login page khule.

### M1 — Panel Auth + Teacher Management
- `POST /api/panel/auth/login` (super admin & teacher, email+password)
- Super Admin: Teacher **create / list / view / update / delete / active-inactive**
  (email + password set; password bcrypt hash; reset password)
- Teacher password thi login → JWT
- Panel UI: Login, Teachers list + add/edit form
**Done when:** Super admin teacher banavi sake, teacher login kari sake.

### M2 — Selection Section (Masters)
Panel ma 3 section: **Board · Standard · Medium**
- **Board:** parent & child selection (structure confirm kerva nu — Open Q1). Default = Gujarat board (GSEB).
- **Standard:** Standard → **Subject** → **Chapter** → **Marks options** (e.g. [24, 50, 100] ane [35] — Open Q2)
- **Medium:** *PENDING* (idea nathi). Schema ma `medium` field optional/nullable rakhisu jethi pachhi add kari sakiye.
- Badha masters ma CRUD + active/inactive
**Done when:** Board/Standard/Subject/Chapter/Marks panel thi manage thay.

### M3 — Question Bank (Manual CRUD)
- Question types: **MCQ · Fill in the blanks · True/False**
- Har question sathe: board, standard, subject, chapter (+ medium pending), marks, **1 correct + 3 wrong** answers
  (True/False ma 1 correct + 1 wrong — Open Q3)
- Create (manual) · Edit (single question) · Delete · List with filters + pagination · View
- Teacher potana questions; Super Admin badha (Open Q4)
- **Answer storage rule (Shuffle mate important):** options ne fixed `_id` aapva; correct answer position par depend na rahe, `correctOptionId` rakhvu.
**Done when:** Teacher panel thi koi pan type no question banavi/edit/delete kari sake.

### M4 — Excel Import + Template
- **Fixed Excel template** (download button) — teacher e j format ma upload karvu
- Proposed columns:

| Question Type | Question | Correct Answer | Wrong Answer 1 | Wrong Answer 2 | Wrong Answer 3 | Marks |
|---|---|---|---|---|---|---|
| MCQ | ... | ... | ... | ... | ... | 1 |
| FILL_BLANK | Gujarat ni rajdhani ___ che | Gandhinagar | ... | ... | ... | 1 |
| TRUE_FALSE | Sun is a star | True | False | | | 1 |

- Board/Standard/Subject/Chapter panel ma pehla select kerva, pachhi file upload (excel ma IDs ni jarur nahi)
- Row-wise validation + error report (konsi row ma su problem); valid rows import
- Template ma sample rows + instructions sheet
**Done when:** ek j upload ma multiple questions import thay, error rows clear dekhay.

### M5 — App APIs: Auth + Profile
- **OTP:** `send-otp` · `resend-otp` · `verify-otp` (expiry, resend cooldown, attempt limit; SMS provider baad ma — pehla dev mode OTP)
- **Role selection (Parent / Child)** backend thi: `GET /app/roles`
- **Parent flow:** mobile + OTP → name → children profiles create (name)
- **Child flow:** mobile + OTP → name
- Profile update (name etc.) — **mobile number update nahi thay**
- Token (JWT/refresh), profile-wise data
**Done when:** Parent ane Child banne flow Postman thi pass thay.

### M6 — App APIs: Content, Test, Result, History
- Selection APIs: **Board** (default GSEB/Gujarat) → **Medium** (languages) → **Standard → Subject → Chapter → Marks**
- Questions serve: chapter + marks mujab questions, **options shuffle** (har attempt ma random)
- Attempt start / answer save / submit
- **Result:** attempt ma **shuffled order + selected option ID** save — result ma student e je select karyu te j dekhay (shuffle na thay)
- **History:** profile-wise result history, detail view
- Result ma correct/wrong, score, total marks, chapter/subject info
**Done when:** test aapi ne result & history barabar, shuffle ane result consistent.

### M7 — Image-Answer Question *(PENDING — platform decide nathi)*
- Student image upload kari ne answer aape — **ek time ma ek j** question (bulk nahi)
- Storage provider abstraction (`storage.service`) — pachhi S3/Cloudinary/Firebase je decide thay te plug-in
- Question type `IMAGE_ANSWER` placeholder rakhvu
- Hamna implement nahi, design ma jagya rakhvi.

### M8 — Subscription *(last)*
- Plan: yearly cycle — **badha subscription 31 May ae cancel/expire**
- Pro-rata price: 1 Jun e kharidso to full (e.g. ₹1000); biji tarikhe baaki rahela mahina/divas mujab amount (Open Q5)
- Razorpay integration, webhook, renew/cancel logic

### M9 — Orders & Transactions *(last)*
- Panel ma **Order list + Transaction data** (Razorpay user data samet) view
- Filters, search, export

---

## 4. Draft Data Models (MongoDB)

- `Admin/Teacher` — name, email, passwordHash, role(SUPER_ADMIN|TEACHER), permissions:{canEditQuestions, canDeleteQuestions}, isActive
- `Board` — name, parentBoard? (pending), isDefault, isActive
- `Medium` — name (pending)
- `Standard` — name, board, isActive
- `Subject` — name, standard, marksOptions:[Number] (e.g. [24,50,100] ya [35])
- `Chapter` — name, subject
- `Question` — type, text, options:[{_id,text}], correctOptionId, marks, board, standard, subject, chapter, medium?, imageUrl?, createdBy, isActive
- `AppUser` — mobile (unique), role(PARENT|CHILD), name, parentId?
- `OtpSession` — mobile, otpHash, expiresAt, attempts, resendCount
- `TestAttempt` — profileId, filters, questions:[{questionId, optionOrder:[ids], selectedOptionId, isCorrect, snapshot}], score, status
- `Plan / Subscription / Order / Transaction` — last phase

---

## 5. App API List (draft)

| Area | Endpoints |
|---|---|
| Auth | send-otp, resend-otp, verify-otp, roles |
| Profile | create/update profile, children create/list, (mobile read-only) |
| Selection | boards, mediums, standards, subjects, chapters, marks |
| Test | start, get questions (shuffled), save answer, submit |
| Result | result detail, history (profile-wise) |
| Subscription | plans, buy, status *(last)* |

## 6. Decisions (answers received)

1. **Board parent & child** — exact idea nathi → **TEMPORARY PENDING**. Board simple (name, default GSEB) rakhisu, `parentBoard` optional field rakhi jagya chodisu. Pachhi user clear kare tyare add.
2. **Marks [24, 50, 100] / [35]** — Student je total marks select kare te mujab **question paper generate** thay (24 select → 24 marks no paper, 100 → 100 marks no paper). Marks options **Subject-wise configurable** (kya subject ma [24,50,100] ane kya [35]). Paper generator: chapter/subject na questions ma thi `marks` no sum selected total jetlo thay tevu random selection (M6).
3. **True/False** — 1 correct + 1 wrong. MCQ/Fill-blank — 1 correct + 3 wrong.
4. **Teacher permissions (Super Admin aape):**
   - Teacher ne `canEditQuestions` / `canDeleteQuestions` permission Super Admin aape to j te **koi pan question** update/delete kari sake.
   - Permission na hoy to teacher **potana question pan edit/delete na kari sake**.
   - Question **create + Excel import** badha teachers kari sake (default). View: badha questions (default — jarur pade to badlisu).
5. **Subscription** — 31 May fixed end; price = baaki rahela period mujab pro-rata (exact calculation M8 ma finalize).
6. **OTP** — dev-mode OTP (console/fixed) hamna; SMS provider pachhi plug-in.
7. **Question ma image** — Question text sathe **optional image** pan aavse (storage provider pending → `storage.service` abstraction). Image-answer question (M7) pan pending.

## 7. Update (latest decisions, all implemented)
- Board: independent, no parent/child. Medium: Gujarati/Hindi/English, standard + subject wise.
- App selection all free; payment only at exam time — **lock is built but OFF** (`ENFORCE_SUBSCRIPTION=false`) until the payment module is live.
- Subscriptions: standard + subject wise, **per child**. Refund flow unchanged (PAID_UNFULFILLED + "Mark refunded").
- Tests: no negative marking, no timer, True/False shuffled like MCQ, every question 1 mark; new MATCH ("jodka jodo") type graded all-or-nothing.
- No limit on children per parent; 5 wrong OTPs block the mobile for 24h; app token never expires while used (7 days idle = login again); image max 5MB.
- Account delete = soft delete; same mobile logging in again restores it.
- Excel bulk: no Marks column, all fields required, any error rejects the whole sheet. Standard can be created once for many boards.
- Teachers: edit yes / delete no by default; Super Admin can grant any permission (roles + per-teacher overrides), sidebar follows permissions.

## 8. Still Pending
- SMS provider (OTP is dev-mode)
- Live Razorpay + Cloudinary keys testing
- Hosting / production environment
- Enable the subscription lock after the payment module is live
