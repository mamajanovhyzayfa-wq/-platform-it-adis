# ITadis — мастер-план разработки (Этап A)

Документ фиксирует **архитектурный анализ полного ТЗ (части 1–33)**, найденные противоречия и принятые
решения, целевую архитектуру мультифилиальности, целевую структуру файлов, дельту схемы БД, карту модулей,
план интеграций и порядок этапов B–G с критериями приёмки.

Он дополняет уже существующие документы и не отменяет их:

| Документ | Что описывает |
|---|---|
| [`ARCHITECTURE.md`](../../ARCHITECTURE.md) | фактически реализованная архитектура текущего кода |
| [`DATABASE_STRUCTURE.md`](../../DATABASE_STRUCTURE.md) | текущая схема БД (49 моделей, 17 enum) |
| [`API_STRUCTURE.md`](../../API_STRUCTURE.md) | текущие REST-маршруты |
| **этот файл** | целевая архитектура, дельта до полного ТЗ, порядок работ |

Базовый срез на момент составления плана (проверено командами из §10):

- backend: NestJS 12 + Prisma 6 + PostgreSQL, 10 модулей, 47 тестов — проходят;
- `src/` (Vite + React 19): публичный лендинг + кабинет ученика, сборка проходит;
- `admin-web/` (Vite + React): 11 разделов администратора;
- `mobile/` (Expo 58 / React Native 0.88): Android + iOS, ru/ky/en;
- интеграции в коде: LiveDigital, SMTP, AI-провайдер — адаптеры есть, ключей на среде нет.

---

## 1. Анализ требований и найденные противоречия

Каждое противоречие разрешено решением, которое не ломает уже работающий код.

### 1.1. «Отдельная БД на филиал» ↔ «единый код и инфраструктура»

**Противоречие.** Часть 3 требует физически отдельные PostgreSQL и хранилища, часть 24 — единый backend.

**Решение.** Один backend-образ, но **отдельная схема-арендатор на филиал**:

- control-plane БД (`CONTROL_DATABASE_URL`) — только таблица `Branch` (домен, имя БД, бакет, статус) и журнал
  провижининга. Там нет учебных, финансовых и персональных данных;
- каждая БД филиала содержит **полный Tenant-схему** (все текущие 49 моделей + новые) и не имеет внешних
  ключей в другие БД;
- backend держит пул `PrismaClient` по одной БД на филиал (LRU, максимум `TENANT_POOL_MAX`, по умолчанию 20);
- филиал определяется **только по `Host`** запроса. Ни URL-путь, ни query, ни тело, ни JWT-поле не могут
  переключить арендатора: `bid` в access-токене сверяется с резолвнутым филиалом и при расхождении даёт 403.

Так «физическое разделение» соблюдается буквально, а код остаётся единым.

### 1.2. «Главный админ создаёт филиалы» ↔ «не управляет филиалами повседневно»

Разделяем две плоскости:

- **Control plane** (`/api/control/*`, доступ только `PLATFORM_ADMIN`): создание, проверка, активация,
  деактивация филиала, состояние провижининга. Нет списков учеников, платежей, курсов.
- **Tenant plane** (`/api/*` на домене филиала): всё остальное. `PLATFORM_ADMIN` в tenant-плоскость не входит.

### 1.3. «Наставник работает в нескольких филиалах» ↔ «нет общего списка пользователей»

Один человек = **разные учётные записи в разных БД**. Email может совпадать между филиалами (уникальность
только внутри БД). Связи «один человек» между филиалами нет — это осознанно, иначе появляется общий реестр
людей. В UI это подаётся как «учётная запись филиала», без переключателя филиалов (часть 4).

### 1.4. «Ученик видит общедоступную информацию группы» ↔ «защита несовершеннолетних»

Ростер группы отдаёт только: имя, фамилия, аватар (если разрешён настройкой филиала), набранные IT Coins за
сезон и место в рейтинге **внутри группы**. Телефон, email, дата рождения, документы и оценки других
учеников не отдаются никогда. Настройка `Group.socialVisibility`.

### 1.5. «Все уроки доступны сразу» ↔ «экзамены по расписанию»

Доступ к урокам не гейтится датами и порядком (часть 8). Ограничения по времени применяются только к
`Exam` (окно проведения) и к дедлайнам `Homework`. Это разные сущности, поэтому конфликта нет.

### 1.6. «Оценки» ↔ «IT Coins»

Полностью независимые подсистемы:

- академическая оценка — `Grade` + настраиваемая `GradeScale` (админ филиала выбирает шкалу: 5-балльная,
  100-балльная, A–F, «зачёт/незачёт»); по умолчанию шкала не создаётся, пока админ её не выберет;
- IT Coins — `CoinBalance` + `CoinTransaction`, никогда не влияют на `Grade` и не конвертируются в деньги.

### 1.7. «AI выполняет рутинные действия автономно» ↔ «финансы и необратимое — только с человеком»

Таблица `AiActionPolicy`: для каждого типа действия (`SEND_NOTIFICATION`, `ASSIGN_APPLICATION`,
`GENERATE_REPORT`, `CREATE_TEST_DRAFT`, `ADJUST_COINS`, `REFUND`, `DELETE_*`, `PUBLISH_COURSE`…) хранится
режим `ALLOWED | REQUIRE_APPROVAL | FORBIDDEN`. Финансовые, юридически значимые и необратимые типы жёстко
`REQUIRE_APPROVAL` в коде, настройкой их нельзя перевести в `ALLOWED`. Каждое действие AI пишется в
`AiActionLog` с `source`, `model`, `cost`, `approvalId`.

### 1.8. «Записи LiveDigital хранятся до конца курса» ↔ «срок хранения по закону»

Приоритет у настройки филиала `retention.recordingDays`, но не меньше значения, требуемого политикой
хранения филиала; «до конца курса» реализуется как значение по умолчанию. Удаление — только job-ом
`RecordingRetentionJob` с записью в аудит.

### 1.9. «Физические награды без ограничения запасов» ↔ «выдача подарка»

Запасы в модели **не ограничиваются** (часть 13). Но у физической награды есть процесс выдачи:
`FULFILLMENT_PENDING → READY_FOR_PICKUP → ISSUED`, подтверждение администратора, история.

### 1.10. «Индивидуальное обучение не входит в систему» ↔ «дополнительные занятия»

1:1-занятия не моделируются. `ExtraClass` — только групповое занятие с самостоятельной записью ученика;
индивидуальная запись не создаётся.

### 1.11. Роль `manager`: заявки ↔ их подтверждение

Менеджер обрабатывает заявки (первичный разбор, звонки, комментарии), но финальное подтверждение
регистрации/роли остаётся за администратором (`ApplicationReview` + `audit`). Это соответствует части 5 и
части 6 одновременно.

### 1.12. Внешние сервисы без ключей

Все адаптеры имеют состояние `configured | not_configured | error` и эндпоинт статуса для админки.
Пока ключа нет, операция возвращает `503 integration_not_configured` с человекочитаемой инструкцией, а не
«успех». Это касается LiveDigital, платежей, SMS, OAuth, календарей, AI.

### 1.13. LiveDigital: SDK vs iframe

Основной путь — LiveDigital Web SDK с серверной выдачей токена (`POST /integrations/livedigital/token`).
Iframe/`joinUrl` используется только как деградация, если SDK в браузере недоступен. Конкретные
методы/поля провайдера берутся из официальной документации на этапе D; в коде они изолированы в одном
адаптере `integrations/livedigital/`, чтобы не «выдумывать API» по проекту.

### 1.14. Платёжные системы Кыргызстана

Реализуются только подтверждённые официальной документацией методы, каждый провайдер — отдельный адаптер
(`elsom`, `optima`, `mbank`, `o_dengi`, `finik` — набор уточняется на этапе D). Пока нет мерчант-аккаунта,
адаптер отдаёт `not_configured`; наличные платежи работают всегда (их вносит менеджер/админ вручную).

### 1.15. Мобильные приложения и офлайн

Expo + React Native остаётся (обоснование: общий TypeScript-код, официальные SDK LiveDigital доступны,
`expo-sqlite` + очередь мутаций для офлайна). Офлайн-очередь с `clientMutationId` и стратегией
`server-wins-for-grades, client-wins-for-drafts` + явный конфликт-экран для отправки задания.

### 1.16. Сертификаты

Только ручная выдача администратором: загрузка файла → `CertificateIssue`. Автоматической выдачи нет,
даже при 100% прогресса.

---

## 2. Целевая архитектура

```
Интернет
   │  Host: branch1.itadis.kg / branch2.itadis.kg / itadis.kg
   ▼
Caddy / Cloudflare  (TLS, домены филиалов и главного сайта)
   ▼
┌──────────────────────────────────────────────────────────────────────────┐
│ NestJS backend (один образ)                                              │
│                                                                          │
│ TenantMiddleware ──► BranchResolver ──► TenantPrismaPool (LRU)           │
│      │                   │                       │                       │
│      │                   └─ control-DB: Branch(domain, dbName, status)   │
│      ├─► JwtAuthGuard (bid === resolvedBranch.id, иначе 403)             │
│      ├─► RolesGuard / PermissionGuard / PolicyGuard                      │
│      └─► модули tenant-плоскости (courses, homework, finance, …)         │
│                                                                          │
│ Control plane: /api/control/* (PLATFORM_ADMIN, отдельная БД, без PII)    │
│ Redis: кеш резолвера, rate-limit, BullMQ-очереди, WS-адаптер             │
│ WebSocket /events: комнаты branch:<id>:user:<id>, branch:<id>:group:<id> │
└──────────────────────────────────────────────────────────────────────────┘
        │                    │                         │
   PostgreSQL            S3/MinIO                 LiveDigital
   branch_<slug>         branches/<id>/…          Web SDK + API
```

### 2.1. Поток запроса (жёсткие правила изоляции)

1. `Host` → нормализованный домен (без порта, lower-case).
2. `BranchResolver`: Redis-кеш `branch:domain:<host>` (TTL 60 c) → control-DB. Неизвестный домен → 404 `unknown_branch`.
3. Филиал не `ACTIVE` → 503 `branch_inactive` (кроме `/healthz`).
4. `TenantPrismaPool.for(branch)` → PrismaClient с `DATABASE_URL` этого филиала.
5. `TenantContext` (AsyncLocalStorage) хранит `{ branchId, prisma, requestId, userId? }`. Все сервисы получают
   клиента **только** из контекста; прямого `new PrismaClient()` в модулях нет.
6. JWT: `sub`, `bid`, `roles[]`, `sid`. `bid !== tenant.branchId` → 403 `wrong_branch`.
7. Любой `branchId` в query/body/path игнорируется и логируется как попытка обхода (audit `SECURITY`).
8. WebSocket: подключение аутентифицируется теми же токенами и резолвером; комната всегда включает `branch:<id>`.
9. Файлы: ключ объекта всегда `branches/<branchId>/...`; скачивание — только через подписанную ссылку
   после проверки прав.

### 2.2. Провижининг филиала (часть 3, 10 шагов)

`BranchProvisioningService` (control plane), шаги с сохранением состояния:

1. валидация домена (формат, punycode, уникальность в control-DB);
2. `CREATE DATABASE branch_<slug>` (подключение к maintenance-БД);
3. `prisma migrate deploy` с `DATABASE_URL` новой БД;
4. создание бакета/префикса `branches/<branchId>/` и проверка записи-чтения;
5. начальная конфигурация (`BranchSettings`: язык по умолчанию, валюта, часовой пояс, шкала оценок — пустая);
6. администратор филиала: одноразовый пароль + обязательная смена при первом входе;
7. параметры безопасности (2FA-политика, лимиты, CAPTCHA-порог);
8. health-check: БД, хранилище, LiveDigital, SMTP, AI (каждый — `configured/not_configured`);
9. результат по шагам в `BranchProvisioningRun` (UI показывает таблицу);
10. активация — отдельное подтверждение `PLATFORM_ADMIN`, только после успешных шагов 1–8.

Откат: при ошибке шаги 2–4 компенсируются (DROP DATABASE, удаление префикса), статус `FAILED` с причиной.

---

## 3. Целевая структура монорепозитория

Текущие каталоги сохраняются (переименование сломало бы деплой и CI), но получают целевую раскладку:

```
ITadis/
├── backend/                       # = apps/api: NestJS (единый код для всех филиалов)
│   ├── prisma/
│   │   ├── schema.prisma          # TENANT-схема (филиал)
│   │   ├── control/schema.prisma  # CONTROL-схема (Branch, ProvisioningRun)
│   │   ├── migrations/            # миграции tenant-схемы
│   │   └── seed.ts
│   └── src/
│       ├── main.ts
│       ├── config/                # env, tenant, security
│       ├── tenant/                # ★ новое: resolver, pool, middleware, context
│       ├── lib/                   # coins, progress, errors, uploads, pdf…
│       ├── nest/
│       │   ├── guards/            # JwtAuthGuard, RolesGuard, PermissionGuard, PolicyGuard
│       │   ├── interceptors/      # TenantAudit, Transform
│       │   ├── modules/           # 42 модуля (см. §5)
│       │   └── prisma/            # PrismaService → TenantPrismaPool
│       ├── integrations/          # livedigital, payments, sms, mail, push, calendar, ai, storage
│       ├── jobs/                  # BullMQ: recordings, retention, summaries, backups, ai
│       ├── websocket/             # /events
│       └── control/               # control-plane: branches, provisioning
├── src/                            # = apps/web (Vite + React 19): сайт + кабинеты ролей
│   ├── pages/                      # student, mentor, manager, admin, parent
│   ├── components/ layouts/ features/ hooks/ services/ store/ locales/ styles/
├── admin-web/                      # отдельная сборка панели администратора (остаётся)
├── mobile/                         # Expo RN: Android + iOS, офлайн-очередь
├── packages/                       # общие пакеты (создаются на этапе B)
│   ├── shared-types/               # DTO-типы, enum-ы ролей и статусов
│   ├── validation/                 # zod-схемы, общие с backend
│   └── api-client/                 # типизированный клиент REST + WS
├── infrastructure/
│   ├── docker/                     # Dockerfile.backend, Dockerfile.web
│   ├── caddy/                      # Caddyfile на много доменов
│   ├── monitoring/                 # healthchecks, alerts
│   └── scripts/                    # provision-branch.mjs, backup.sh, restore.sh
├── docs/architecture/              # этот план и последующие ADR
└── docker-compose.yml / docker-compose.prod.yml
```

Правило: **новые модули только в `backend/src/nest/modules/<name>/`** (controller + service + schemas +
`*.test.ts`), интеграции — только в `backend/src/integrations/<provider>/`.

---

## 4. Модель данных: что уже есть и что добавляется

### 4.1. Уже реализовано (tenant-схема, 49 моделей)

Identity/доступ: `User, UserProfile, Role, Permission, RolePermission, Student, Teacher, Parent,
ParentStudentLink, RefreshSession, PasswordResetToken, UserDevice, ConsentRecord, AuditLog`.
Обучение: `CourseCategory, Course, CourseEnrollment, Module, Lesson, LessonMaterial, StudentProgress,
LessonProgress, Homework, HomeworkSubmission, HomeworkReview, Test, TestQuestion, TestOption, TestAttempt,
TestAnswer`. Расписание/видео: `Schedule, VideoRoom, VideoRecording, Attendance`. Коммуникации:
`Conversation, ConversationParticipant, Message, Notification`. Экономика: `CoinBalance, CoinTransaction,
Achievement, UserAchievement, ShopProduct, ShopOrder`. База знаний: `KnowledgeCategory, KnowledgeMaterial,
KnowledgeView, KnowledgeFavorite`. Прочее: `Feedback, AiRequest, Application, Payment, Lead`.

### 4.2. Дельта tenant-схемы (по модулям ТЗ)

| Домен | Новые модели / изменения |
|---|---|
| Филиал | `BranchSettings` (язык, TZ, валюта, retention, recording policy, socialVisibility, coinRules) — одна строка на БД |
| Группы | `Group`, `GroupMembership` (`STUDENT`/`MENTOR`, даты), `GroupSubject` |
| Роли/доступ | `RoleRequest` (запрос роли на подтверждение), `PermissionSet` |
| LMS | `CourseVersion`, `LessonBlock` (текст/видео/аудио/pdf/презентация/файл/интерактив), `LessonBookmark`, `LessonNote`, `LessonHighlight`, `CourseApproval` |
| ДЗ | `HomeworkAttachment`, `SubmissionVersion` (вместо плоского `HomeworkSubmission`), `HomeworkComment`, `GradingCriterion`, `HomeworkReviewHistory` |
| Тесты/экзамены | `QuestionBank`, `QuestionBankItem`, `Exam`, `ExamRegistration`, `ExamAttemptLink`, `TestAttemptAnswer` (уже есть), `GradeScale`, `Grade`, `GradeCriterion` |
| Расписание | `RecurringRule`, `Classroom`, `RoomBooking`, `ScheduleTemplate`, `ScheduleChangeRequest` (перенос/отмена/замена), `ExtraClass`, `ExtraClassEnrollment`, `TeacherAvailability` |
| Видео | `RecordingTransferJob`, `VideoParticipantSession` (вход/выход/реконнект), `RecordingAccess` |
| IT Coins | `CoinRule`, `CoinAdjustmentRequest` (обжалование), `CoinAnomaly`, `Level`, `UserLevel`, `DailyQuest`, `UserQuestProgress`, `Streak`, `Season`, `SeasonScore` |
| Магазин | `ShopCategory`, `ShopFavorite`, `ShopOrderHistory` (статусы выдачи), `RewardFulfillment` |
| Достижения/конкурсы | `AchievementRule`, `Competition`, `CompetitionRegistration`, `CompetitionTask`, `CompetitionResult`, `Event`, `Announcement` |
| Финансы | `CoursePrice`, `PriceHistory`, `Invoice`, `InvoiceItem`, `Expense`, `ExpenseCategory`, `PaymentAttempt`, `RefundRequest`, `TeacherRate`, `PayoutRecord`, `Discount` |
| Уведомления | `NotificationPreference`, `NotificationTemplate`, `NotificationDelivery` (канал/статус/retry), `PushToken` |
| Мессенджер | `MeetingRequest`, `MessageAttachment`, `MessageRead` |
| AI | `AiConversation`, `AiMessage`, `AiUsage`, `AiActionPolicy`, `AiActionLog`, `AiAutomation`, `AiAutomationRun`, `AiFeedback` |
| Файлы | `FileAsset` (owner, mime, size, checksum, scan status, branch prefix), `FileAccessLog` |
| Сертификаты | `Certificate`, `CertificateIssue` |
| Согласия | `ConsentDocument` (версии), `CookieConsent`, `AccountDeletionRequest` |
| Поддержка | `SupportTicket`, `SupportMessage` |
| Бэкапы | `BackupJob`, `RestoreRequest` |
| Импорт/экспорт | `ReportExport` |

Control-схема: `Branch, BranchDomain, BranchProvisioningRun, BranchProvisioningStep, PlatformAdmin`.

### 4.3. Ключевые связи (фрагмент ER)

```
Branch (control) 1─n BranchDomain
Branch 1─n BranchProvisioningRun 1─n BranchProvisioningStep

Group 1─n GroupMembership n─1 Student
Group 1─n Schedule n─1 Course, n─1 Teacher, n─1 Classroom
Course 1─n Module 1─n Lesson 1─n LessonBlock
Course 1─n CourseVersion 1─n CourseApproval
Homework 1─n SubmissionVersion 1─n HomeworkComment
Test 1─n TestQuestion 1─n TestOption
Exam 1─n ExamRegistration n─1 Student ; Exam 1─n TestAttempt
Payment 1─n Invoice ; RefundRequest n─1 Payment
CoinTransaction n─1 User ; CoinAdjustmentRequest n─1 CoinTransaction
CertificateIssue n─1 Certificate, n─1 Student
AiAutomation 1─n AiAutomationRun 1─n AiActionLog
FileAsset 1─n FileAccessLog
```

Полная ER-диаграмма (Mermaid) добавляется в `DATABASE_STRUCTURE.md` на этапе B вместе с миграциями.

---

## 5. Карта 42 модулей и текущий статус

Статусы: **есть** — реализовано и работает; **частично** — есть модель/часть API; **нет** — создаётся.

| # | Модуль | Статус | Ключевые работы |
|---|---|---|---|
| 1 | Auth | есть | + OAuth Google/Apple, 2FA, SMS-восстановление, приглашения, подозрительные входы |
| 2 | Users | есть | + профиль-настройки, удаление аккаунта, доступность |
| 3 | Roles | частично | RoleRequest, подтверждение админом, политики |
| 4 | Branches | нет | control-plane + провижининг |
| 5 | Students | частично | группы, ID-карта ученика |
| 6 | Mentors | частично | нагрузка, доступность, ставка |
| 7 | Managers | частично | очередь заявок, отчёты |
| 8 | Parents | частично | привязка по коду + подтверждение, запрос встречи |
| 9 | Groups | нет | модель + CRUD + ростер + рейтинг группы |
| 10 | Courses | есть | версии, согласование, копирование, предпросмотр |
| 11 | Lessons | есть | конструктор блоков, черновики, автозахват |
| 12 | Materials | частично | библиотека по курсам/группам, закладки, заметки |
| 13 | Homework | есть | версии, комментарии, AI-предпроверка, история |
| 14 | Tests | есть | банк вопросов, генерация AI, объяснения |
| 15 | Exams | нет | расписание, регистрация, попытки, анализ |
| 16 | Schedule | есть | шаблоны, повторения, конфликты, замены, доп. занятия |
| 17 | Classrooms | нет | аудитории, занятость, оборудование |
| 18 | Attendance | есть | авто для онлайн, статистика |
| 19 | LiveDigital | частично | комнаты/токены есть; запись, перенос, аналитика — этап D |
| 20 | AIHub | частично | роли-инструменты, RAG по материалам, лимиты, отметки AI |
| 21 | AIAutomation | нет | визуальный редактор, политики, журнал |
| 22 | ITCoins | есть | правила, обжалование, антифрод, уровни, квесты, сезоны |
| 23 | RewardsStore | есть | категории, избранное, выдача физических наград |
| 24 | Achievements | есть | правила выдачи, редкость, серии |
| 25 | Competitions | нет | конкурсы, олимпиады, рейтинги мероприятий |
| 26 | Payments | частично | адаптеры KG, вебхуки, возвраты, ручные корректировки |
| 27 | Finance | частично | доходы/расходы/задолженности/прибыль, экспорт |
| 28 | Invoices | нет | счета + PDF + фискальный адаптер |
| 29 | Expenses | нет | категории, документы, отчёты |
| 30 | Messaging | есть | вложения, встречи, объявления |
| 31 | Notifications | есть | 4 канала, настройки, доставки, сводки |
| 32 | Certificates | частично | загрузка/выдача/история |
| 33 | Analytics | частично | графики по ролям, прогнозы, риск-ученики |
| 34 | Files | частично | S3, проверка типа/размера, антивирус, журнал |
| 35 | Audit | есть | + фильтры, экспорт |
| 36 | Consent | есть | версии документов, история |
| 37 | Cookie | частично | панель + страница + хранение согласия |
| 38 | Support | нет | тикеты |
| 39 | Reports | частично | экспорт CSV/XLSX/PDF |
| 40 | Backup | нет | расписание, проверка целостности, восстановление с подтверждением |
| 41 | Integrations | частично | реестр провайдеров, статусы, ретраи, журнал |
| 42 | Realtime (WS) | частично | `/events`, комнаты филиала/группы/пользователя |

---

## 6. API (REST + WS)

Базовый префикс: `/api` на домене филиала. Авторизация: `Authorization: Bearer <access>`.

```
Control plane (только PLATFORM_ADMIN, домен платформы):
  GET    /api/control/branches
  POST   /api/control/branches                     # создать + запустить провижининг
  GET    /api/control/branches/:id/provisioning     # шаги и результат
  POST   /api/control/branches/:id/activate
  POST   /api/control/branches/:id/deactivate
  GET    /api/control/branches/:id/health

Tenant plane:
  /auth      login, refresh, logout, register-application, forgot, reset, 2fa/*, oauth/*, invites/*
  /users     me, me/settings, me/consents, me/deletion-request, search
  /roles     my, requests, requests/:id/decide
  /groups    CRUD, members, roster, leaderboard
  /courses   CRUD, copy, preview, versions, approvals, publish
  /lessons   CRUD, blocks, copy, autosave, bookmarks, notes
  /materials library, favorites
  /homework  CRUD, submissions (versions), review, ai-precheck
  /tests     CRUD, questions, attempt/start, attempt/:id/answer, attempt/:id/finish, results
  /exams     CRUD, registrations, attempts, results
  /schedule  events, templates, recurring, conflicts, change-requests, substitutions
  /classrooms CRUD, availability
  /attendance mark, bulk, stats
  /livedigital rooms, token, recordings, webhook
  /ai        chat, tools/:name, history, feedback, usage
  /automations CRUD, runs, approve
  /coins     balance, transactions, rules, adjustments, appeals, quests, seasons, leaderboard(group)
  /shop      products, favorites, orders, fulfillment
  /achievements list, mine, progress
  /competitions CRUD, register, tasks, results
  /payments  initiate, webhook/:provider, manual, refunds
  /finance   summary, revenue, expenses, debts, export
  /invoices  list, :id, pdf
  /expenses  CRUD
  /messages  conversations, messages, attachments, meeting-requests
  /notifications list, read, preferences, test/:channel
  /certificates CRUD, issue, download
  /analytics student|mentor|manager|admin|parent
  /files     upload, :id/download, access-log
  /audit     list, export
  /support   tickets
  /reports   export
  /backups   list, run, verify, restore-request, restore-confirm
  /integrations status, test/:provider

WS /events (socket.io):
  join: branch:<id>, user:<id>, group:<id>, lesson:<id>
  events: schedule.updated, homework.reviewed, test.finished, message.new,
          notification.new, coins.changed, recording.ready, branch.security
```

Правила: DTO валидируются `zod`; ошибки — `{ code, message, details? }`; списки — `?page&limit&sort&q` +
`{ items, total, page, limit }`; мутации важных операций требуют `reauthenticate` и/или `2FA`.

---

## 7. Интеграции и необходимые доступы

| Сервис | Что нужно | Где получить | Статус без ключа |
|---|---|---|---|
| LiveDigital | personal token, space id, webhook secret; тариф с записью | кабинет LiveDigital → «Интеграция» | комнаты → 503 `not_configured`, локально iframe-заглушка не используется |
| SMTP | host/port/user/pass/from | владелец домена или Resend/Mailgun | письма в очереди → `failed` с причиной |
| SMS (KG) | логин/пароль/ sender | провайдер (Nikita.kg / Beeline KG) | SMS не отправляются, статус в `NotificationDelivery` |
| Push | Expo projectId + FCM/APNs ключи | Expo Console, Firebase, Apple Developer | push → `skipped: no token` |
| Google OAuth | clientId/secret, redirect URI | Google Cloud Console | кнопка скрыта/`not_configured` |
| Apple Sign In | Service ID, ключ `.p8`, Team ID | Apple Developer | то же |
| Google/Apple/Outlook Calendar | OAuth-клиент каждого | консоли провайдеров | синхронизация `not_configured` |
| Платежи KG | мерчант каждого провайдера | договор с провайдером | онлайн-оплата `not_configured`, наличные работают |
| AI-провайдер | `OPENAI_API_KEY` (совместимый API) | freebuff.com/account/api | AI-инструменты отдают `not_configured` |
| S3/MinIO | endpoint, bucket, ключи | свой MinIO или облако | локальный диск в dev |
| Антивирус | ClamAV host/port | свой контейнер | файлы в карантине до проверки |
| Мониторинг | Sentry DSN, uptime | Sentry + healthcheck | только логи |

Секреты — только в env/секрет-сторе сервера; в репозиторий и клиентские бандлы не попадают.

---

## 8. Порядок этапов и критерии приёмки

### Этап A — архитектура (этот документ) ✅
Критерий: план согласован с существующим кодом, противоречия разрешены, дельта схемы и модулей зафиксирована.

### Этап B — фундамент мультифилиальности (следующий)
1. `packages/shared-types`, `packages/validation`, `packages/api-client`.
2. Control-схема Prisma + миграции (`Branch`, `BranchDomain`, `BranchProvisioningRun/Step`).
3. `backend/src/tenant/*`: resolver, pool, context, middleware, guard `bid`.
4. `BranchProvisioningService` + `infrastructure/scripts/provision-branch.mjs` (10 шагов, компенсация).
5. Перенос всех `prisma.client` на tenant-контекст (механическая, но обязательная правка всех сервисов).
6. `BranchSettings`, `Group/GroupMembership`, `RoleRequest` в tenant-схеме.
7. Регистрация филиала на домене: страница входа филиала (`/login`), отдельные кабинеты `/student`, `/mentor`,
   `/manager`, `/admin`, `/parent`.
8. Redis-кеш резолвера и rate-limit (docker-compose уже есть).
9. Тесты: изоляция арендаторов (токен филиала A на домене B → 403; неизвестный домен → 404; `?branchId=` игнор),
   провижининг на временной БД, миграции.
Критерий: два филиала на разных доменах, разные БД, взаимный доступ невозможен; тесты зелёные.

### Этап C — модули (порциями, каждая с тестами и UI)
C1 LMS-конструктор (blocks, версии, согласование, копирование, закладки/заметки).
C2 ДЗ (версии, комментарии, история, AI-предпроверка).
C3 Тесты/экзамены/оценки (банк вопросов, таймеры, разбор, `GradeScale`).
C4 Расписание (повторения, аудитории, конфликты, замены, доп. занятия) + календари.
C5 IT Coins/уровни/квесты/сезоны/антифрод + магазин с выдачей.
C6 Финансы (платежи, счета PDF, расходы, возвраты, отчёты, экспорт).
C7 Коммуникации/уведомления (4 канала, шаблоны, сводки) + поддержка.
C8 AIHub + AIAutomation (политики, журнал, лимиты, RAG по материалам).
C9 Аналитика по ролям, прогнозы, риск-ученики, конкурсы, сертификаты.
Критерий каждого: API + UI + права + тесты + запись в аудит.

### Этап D — интеграции
LiveDigital (SDK, запись, перенос, аналитика, ошибки/ретраи), платежи KG, календари, OAuth, SMS/email/push,
S3, антивирус, AI-провайдер. Критерий: статус каждого провайдера виден в админке; без ключа — честный 503.

### Этап E — мобильные приложения
Экраны ролей, офлайн-очередь (`expo-sqlite`), синхронизация с `clientMutationId`, конфликт-экран, LiveDigital SDK,
push. Критерий: сценарии «урок офлайн → отправка после сети» и «вход в конференцию» на Android/iOS-сборке.

### Этап F — тестирование
Unit (сервисы, схемы), integration (API + БД), e2e (Playwright: 5 кабинетов + изоляция филиалов),
security (rate-limit, RBAC-матрица, подмена `bid`, загрузки), нагрузочный smoke.

### Этап G — production
CI/CD (build → migrations → deploy), домены/SSL, бэкапы + проверка восстановления, мониторинг/алерты,
runbook инцидентов, инструкция эксплуатации.

---

## 9. Базовые проверки (выполнены сейчас)

```bash
# backend
cd backend && npm test          # 47 тестов, 8 файлов — passed
npm run typecheck               # ok
# веб
npm run build                   # dist/index.html + assets — ok
```

Текущий срез не является полной платформой: отсутствуют мультифилиальность, экзамены, аудитории,
финансовый кабинет, AI-автоматизации, конкурсы, бэкапы и часть интеграций — они расписаны в §5 и §8.

---

## 10. Команды (Windows PowerShell)

```powershell
# 0. Предпосылки: Node.js 22+, Docker Desktop, Git
node -v; npm -v; docker --version

# 1. Клон и зависимости
git clone <repo-url> ITadis; cd ITadis
npm install
cd backend; npm install; cd ..
cd admin-web; npm install; cd ..
cd mobile; npm install; cd ..

# 2. Переменные окружения
Copy-Item .env.example .env
Copy-Item backend\.env.example backend\.env   # если файла нет — создать по образцу §7
# обязательно: JWT_ACCESS_SECRET, JWT_REFRESH_SECRET, APP_ORIGIN, DATABASE_URL, CONTROL_DATABASE_URL

# 3. Инфраструктура (PostgreSQL + Redis)
docker compose up -d postgres redis

# 4. Миграции и демо-данные
cd backend
npx prisma migrate deploy
npx prisma db seed
cd ..

# 5. Запуск
cd backend; npm run dev            # http://localhost:4000/api  (healthz: /healthz)
cd ..; npm run dev                 # веб: http://localhost:5173
cd admin-web; npm run dev          # панель администратора
cd mobile; npx expo start          # Android/iOS

# 6. Проверки
cd backend; npm test; npm run typecheck
cd ..; npm run build; npm run lint

# 7. Production-сборка
cd backend; npm run build; cd ..
npm run build
docker compose -f docker-compose.prod.yml up -d --build

# 8. Провижининг филиала (после этапа B)
node infrastructure/scripts/provision-branch.mjs `
  --domain branch2.itadis.kg `
  --name "ITadis Бишкек" `
  --admin-email admin@branch2.itadis.kg `
  --dry-run
```

---

## 11. Статус реализации

### Сделано (Этап B, фундамент изоляции)

- `backend/prisma/control/schema.prisma` + миграция `20261206084701_init_control`: реестр `Branch`
  (домен, алиасы, БД, префикс хранилища, статус) и `BranchProvisioningRun` (журнал шагов провижининга).
- `backend/src/tenant/`: `branch-resolver.ts` (нормализация Host, алиасы, кеш с TTL), `tenant-pool.ts`
  (пул PrismaClient по БД филиалов, LRU, `TENANT_POOL_MAX`), `tenant-context.ts` (AsyncLocalStorage,
  проверка `bid` в токене), `tenant.middleware.ts` (404 неизвестный домен, 503 неактивный филиал),
  `branch-registry.ts` (lookup в control-БД, однодомный fallback), `runtime.ts`.
- `PrismaService.client` возвращает клиента **текущего филиала**; все существующие сервисы и legacy-роутеры
  автоматически работают с БД своего филиала.
- Access-токен содержит `bid`; guard и legacy-middleware отклоняют токен другого филиала (403).
- `MASTER_PLAN` §10: новые env `CONTROL_DATABASE_URL`, `DEFAULT_BRANCH_ID`, `BRANCH_CACHE_TTL_MS`,
  `TENANT_POOL_MAX`; сборка генерирует control-клиент и копирует его в `dist`.
- Проверено на локальном PostgreSQL: два филиала (`b1`, `b2`) с разными БД и seed, третий —
  `PENDING_ACTIVATION`; `GET /api/courses` по домену `b1` → 401 (маршрут доступен), неизвестный домен → 404,
  неактивный → 503, алиас → работает; вход на `b1` кладёт `bid=b1`; тот же токен на `b2` → 403;
  завершение урока на `b1` поднял прогресс только в БД `b1` (`backend-node 0% → 50%`), в `b2` без изменений.
- Тесты: `backend/test/tenant.test.ts` (8 проверок), всего 55 тестов — проходят; `tsc --noEmit` и build — ok.

### Сделано (кабинет ученика, срез «Что внутри кабинета»)

- `GET /api/student/dashboard`: курсы ученика с прогрессом и следующим уроком, доступные тесты
  (попытки, лучший результат), баланс и последние 10 операций IT Coins, сводка обучения и ближайшее занятие.
  Считается на сервере из БД филиала текущего запроса.
- Frontend `/student`: баланс IT Coins с историей и кнопкой «Магазин наград», карточки курсов с
  прогресс-барами, блок «Доступные тесты», блок «Продолжить обучение»; переход в урок.
- `/student/courses/:id`, `/student/lessons/:id` — программа курса и урок (видеоплеер, конспект,
  «Завершить урок» с начислением IT Coins через `POST /lessons/:id/complete`).
- `/student/tests/:id` — прохождение теста: старт попытки, таймер, все типы вопросов
  (один/несколько ответов, текст, число, да/нет, сопоставление), отправка и разбор с монетами.
- `/student/shop` — магазин наград: товары, обмен IT Coins (`POST /shop/orders`), статусы заявок.
- Seed: у трёх записанных курсов есть уроки и опубликованные тесты
  («Основы React Native», «JavaScript: проверка основ», «Backend: API и база данных»).
- Проверено на локальном PostgreSQL: дашборд возвращает 3 курса и 3 теста, старт/отправка теста
  работают, повторный seed не создаёт дублей; фронтенд build и `tsc --noEmit` — ok, 55 backend-тестов — pass.

### Сделано (кабинет преподавателя — конструктор курсов)

- `POST /api/teacher/courses` (роли TEACHER/ADMIN): название и описание, курс сохраняется в БД
  черновиком (`DRAFT`), автор — текущий преподаватель, slug транслитерируется и при совпадении
  получает суффикс `-2`, `-3`; запись в аудит `course.created`.
- `/teacher` в основном фронтенде: список только своих курсов (`GET /teacher/courses`), статусы,
  метрики, форма «Создать курс» с серверной валидацией; после создания карточка сразу в списке.
- Вход преподавателя ведёт на `/teacher`, в личном кабинете есть ссылка «Конструктор курсов».
- Схема БД не менялась — новых миграций нет. `seed.ts` добавляет черновик `electron-desktop`
  преподавателя (идемпотентно), чтобы в конструкторе был пример неопубликованного курса.
- Проверено на локальном PostgreSQL: список содержит черновик, создание курса с кириллическим
  названием сохраняется (`slug: typescript-prodvinutyy-uroven`), повтор даёт `-2`, короткое
  описание — 422, токен ученика — 403; backend build, `tsc --noEmit`, 55 тестов и frontend build — ok.

### Сделано (кабинет администратора)

- `/admin` в основном фронтенде (без отдельного admin-web): таблица всех пользователей с поиском
  (имя/email/телефон), фильтром по роли и «только заблокированные», пагинацией.
- Смена роли через select + «Сменить роль» (`PATCH /api/admin/users/:id`, запись в аудит), блокировка
  и разблокировка аккаунта; собственную роль изменить нельзя (запрет на сервере и в UI).
- Карточка «Аналитика» из `GET /api/admin/dashboard`: ученики, преподаватели, администраторы, активные курсы.
- Вход администратора ведёт на `/admin`; менеджер — в отдельную панель (если задан `VITE_ADMIN_URL`).
- Проверено на локальном PostgreSQL: фильтры и поиск возвращают корректные наборы, смена
  STUDENT→MANAGER и обратно сохраняется, токен ученика получает 403; `npm run build` и oxlint — ok.

### Сделано (кабинет родителя)

- `GET /api/parent/dashboard` — новый Nest-модуль `parent` с доступом только для роли `PARENT`.
  Дети определяются по `ParentStudentLink` от `userId` из токена: подставить чужой `studentId`
  или `childId` в запросе нельзя, остальные роли получают 403.
- Ответ на каждого ребёнка: успеваемость (прогресс по курсам, оценки за работы, результаты
  тестов), посещаемость (посещено/пропущено/процент и последние занятия), отчёты за три
  последних месяца (уроки, сданные и проверенные работы, средний балл в процентах от
  максимума задания, тесты, посещения, просроченные задания) и баланс IT Coins с историей.
- `/parent` — четыре блока как на лендинге: «Прозрачная успеваемость», «Посещаемость»,
  «Отчёты», «Баланс ребенка»; переключатель при нескольких детях. Вход родителя ведёт на `/parent`,
  в личном кабинете есть ссылка «Кабинет родителя».
- Схема БД не менялась — `Parent`, `ParentStudentLink` и `ParentRelation` уже были. `seed.ts`
  привязывает `parent@itadis.com` к `student@itadis.com` (MOTHER, подтверждено) и добавляет
  историю: два прошедших занятия (одно посещено), проверенную работу с оценкой 9/10 и отзывом —
  без них блоки посещаемости и оценок были пустыми.
- Проверено на локальном PostgreSQL: родитель получает 200 со своим ребёнком (прогресс 34%,
  посещаемость 50%, оценка 9/10, отчёт за декабрь), ученик/преподаватель/администратор — 403,
  без токена — 401; повторный seed идемпотентен; `tsc --noEmit`, 55 тестов, frontend build и oxlint — ok.

### Сделано (видеоплеер урока)

- Страница урока больше не читает `videoUrl` напрямую: блок «Видео урока» берёт источник из
  `GET /api/lessons/:id/playback`. Ответ — контракт провайдера: `provider`, `url`, `mimeType`,
  `expiresAt`, `configured`, `status` (`ready` / `empty` / `not_configured`) и `message`.
- Сейчас обычные файлы отдаются как `html5` (`video/mp4`, `webm`, `ogg`, `mov`, `m3u8`), плеер — нативный
  HTML5 с продолжением с сохранённой позиции; пауза и конец ролика сохраняют позицию.
- Ссылки LiveDigital распознаются в адаптере (`isLivedigitalUrl`: `moodhood.com`, `livedigital.ru`,
  поддомены `livedigital.*`). Без ключей урока отвечает `status: not_configured` с понятным текстом,
  а не битым плеером; персональный токен провайдера на клиент не попадает. С появлением ключей
  выдача одноразовой ссылки встаёт в ту же ветку `LessonsService.playback` через адаптер
  `buildJoinLink` — интерфейс менять не нужно.
- Проверено на локальном PostgreSQL: урок с mp4 — `html5` + `video/mp4`; урок без видео — `none/empty`;
  ссылка `space-12.moodhood.com` — `livedigital/not_configured`; без токена — 401; чужой/неопубликованный
  урок — 404; `tsc --noEmit`, сборка и 55 тестов — ok.

### Сделано (финансы и IT Coins в админке)

- В `/admin` добавлен блок «Финансы и IT Coins»: гистограмма дохода за 14 дней (`GET /admin/coins/chart`
  — начисления и списания по дням, пустые дни нулями), журнал всех транзакций с колонками
  «кому / кто начислил / сколько / за что / источник / дата» и фильтром по источнику и поиском
  (`GET /admin/coin-transactions` теперь отдаёт и автора операции).
- Ручная корректировка: форма с выбором ученика, знаком операции, суммой и обязательной причиной —
  `POST /coins/award`; сумма со знаком, списание не уводит баланс в минус (400 с текущим балансом),
  уведомление ученику, аудит `coins.awarded` / `coins.deducted`.
- Схема БД не менялась; миграций нет.
- Проверено на локальном PostgreSQL: график отдаёт 14 дней и итоги (155 начислено / 100 списано),
  `days=1` — 422; начисление +100 и списание −40 проходят (баланс 155 → 115), −500 при балансе 115 —
  400 и баланс не меняется, без причины и с нулём — 422, ученик получает 403; таблица показывает
  автора «Айбек Администратов» для ручных операций и «Система» для автоматических.

### Сделано (кабинет менеджера)

- `/manager` — четыре блока как на лендинге: «CRM и база лидов», «Обработка входящих заявок»,
  «Тикеты поддержки», «Выдача заказов магазина». Вход менеджера ведёт на `/manager`, в личном
  кабинете появилась ссылка «Кабинет менеджера».
- CRM: форма лида (имя, телефон) — `POST /api/manager/leads` (источник `WALK_IN`, аудит), список —
  существующий `GET /api/leads` со статусами и аудиторией.
- Заявки: таблица STUDY/JOB из `GET /api/applications`. «Связаться» переводит заявку в `REVIEWING`
  (`PATCH /api/applications/:id`). «Зачислить на курс» — `POST /api/manager/applications/:id/enroll`:
  в одной транзакции создаётся аккаунт ученика (роль `STUDENT`, профиль, баланс, временный пароль
  возвращается менеджеру один раз), запись на курс и статус `ACCEPTED`. Заявку JOB зачислить нельзя.
- Тикеты: новая таблица `SupportTicket` (миграция `20261206123117_support_tickets`) и модуль
  `support`: ученик создаёт обращение (`POST /api/support/tickets`) и видит свои. Менеджер читает
  очередь (`GET /api/manager/tickets`, фильтры `OPEN`/`IN_PROGRESS`/`ALL`) и закрывает
  (`PATCH /api/manager/tickets/:id` с ответом).
- Магазин: `GET /api/manager/shop-orders` (очередь `NEW`) и `PATCH /api/manager/shop-orders/:id/issue`:
  статус `ISSUED`, уведомление ученику, запись в аудит. Монеты за заказ списываются при оформлении,
  возврат при отклонении остаётся у администратора.
- `seed.ts`: два обращения ученика, заказ магазина в очереди выдачи (монеты списаны транзакцией) —
  идемпотентно; демо-заявки STUDY/JOB и лиды уже были.
- Проверено на локальном PostgreSQL: менеджер видит лиды/заявки/2 тикета/1 заказ; создание лида
  (201, телефон нормализован `+996700555777`), неверный телефон — 422; «Связаться» → `REVIEWING`;
  зачисление создаёт ученика (вход с временным паролем — 200, роль `STUDENT`) и повторно — без
  нового аккаунта; JOB-заявка — 400; выдача заказа — `ISSUED` и очередь пуста; закрытие тикета —
  `CLOSED` с ответом; ученик на `/api/manager/*` — 403; `tsc --noEmit`, 55 тестов, сборки и oxlint — ok.

### Осталось в Этапе B

1. `BranchProvisioningService` + CLI `provision-branch.mjs` (10 шагов, компенсация, health по сервисам).
2. Страница входа филиала и кабинет наставника (`/mentor`); `/student`, `/admin`, `/parent`
   и `/manager` уже наполнены реальным функционалом.
3. `BranchSettings`, `Group/GroupMembership`, `RoleRequest` в tenant-схеме + миграции.
4. Redis-кеш резолвера вместо in-memory (сейчас кеш процесса — корректен при любом числе инстансов,
   но при нескольких инстансах даёт N запросов в control-БД на домен за TTL).
5. WebSocket: префикс `branch:<id>` в комнатах и резолвинг филиала на handshake.
6. Локализация интерфейсов ru/ky/en и главный сайт платформы.

## 12. Риски и как они закрываются

| Риск | Митигация |
|---|---|
| Утечка данных между филиалами | tenant-контекст вместо глобального клиента, тесты подмены `bid`/Host, запрет `branchId` из клиента |
| Долгая миграция существующего кода на tenant-клиент | механическая замена + typecheck/test после каждой порции |
| «Выдуманные» методы внешних API | адаптер + официальная документация, статус `not_configured` вместо фейка |
| Рост стоимости AI | лимиты по ролям/пользователям/моделям, журнал `AiUsage` |
| Потеря данных при восстановлении | двухступенчатое подтверждение, проверка целостности, отчёт |
| Юридические требования KG | согласия с версиями, минимизация PII, сроки хранения настраиваемые; финальная проверка — юрист |
