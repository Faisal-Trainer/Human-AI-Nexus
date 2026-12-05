# 🪣 NEXUS Doc/Materi Gap Bucket

> Daftar **materi yang dibutuhkan tapi belum ditulis**: kode sudah dibangun, dokumentasinya belum menjelaskan.
> **Sumber mesin:** `bucket.jsonl` di folder ini — jangan edit file ini manual; isian/centangan di sini **ditimpa ulang tiap audit**.
> Dirender 2026-12-02 07:30 UTC · **25 materi** bolong di **11 project** · per jenis: Controller 7, Livewire 15, Model 3.

## Cara menutup satu gap

Pilih salah satu, lalu **audit ulang project-nya** (`nexus audit <project>`): gap hilang sendiri dari daftar begitu namanya muncul di dokumentasi.

1. **Dokumentasi project** — tulis di README/`docs/*.md` dengan **menyebut nama artefaknya** (pencocokan menerima varian: `ShortUrl` ≈ `short-url` ≈ `short url` ≈ `short_url`).
2. **Wisdom-doc HUB** — buat dokumen materinya di `memory/distilled/<rak>/`, lalu `nexus forge` agar jadi scanner/pengetahuan permanen.

Riwayat gap yang sudah ditutup: `resolved.jsonl` (jangan dihapus — dipakai untuk melihat progres).

## Prioritas kerja

Materi yang diminta paling banyak project dikerjakan lebih dulu (dampak terbesar per effort tulis).

| # | Materi | Jenis | Project butuh | Terakhir dicek |
|---:|---|---|---:|---|
| 1 | `ProfileController` | Controller | 11 | 2026-12-02 |
| 2 | `AccessTokenController` | Controller | 1 | 2026-10-27 |
| 3 | `BudgetCategoryController` | Controller | 1 | 2026-10-27 |
| 4 | `OAuthProviderController` | Controller | 1 | 2026-10-27 |
| 5 | `PortfolioProjectController` | Controller | 1 | 2026-10-27 |
| 6 | `SkillTagController` | Controller | 1 | 2026-10-27 |
| 7 | `WorkflowStepController` | Controller | 1 | 2026-10-27 |
| 8 | `BoardTable` | Livewire | 1 | 2026-10-27 |
| 9 | `ContactDetail` | Livewire | 1 | 2026-10-27 |
| 10 | `ContactForm` | Livewire | 1 | 2026-10-27 |
| 11 | `ContactTable` | Livewire | 1 | 2026-10-27 |
| 12 | `PasswordForm` | Livewire | 1 | 2026-10-27 |
| 13 | `PasswordTable` | Livewire | 1 | 2026-10-27 |
| 14 | `PortfolioProjectForm` | Livewire | 1 | 2026-10-27 |
| 15 | `PortfolioProjectTable` | Livewire | 1 | 2026-10-27 |
| 16 | `PostForm` | Livewire | 1 | 2026-10-27 |
| 17 | `PostTable` | Livewire | 1 | 2026-10-27 |
| 18 | `SkillTagForm` | Livewire | 1 | 2026-10-27 |
| 19 | `SkillTagTable` | Livewire | 1 | 2026-10-27 |
| 20 | `TaskForm` | Livewire | 1 | 2026-10-27 |
| 21 | `TaskTable` | Livewire | 1 | 2026-10-27 |
| 22 | `WorkflowStepTable` | Livewire | 1 | 2026-10-27 |
| 23 | `BudgetCategory` | Model | 1 | 2026-10-27 |
| 24 | `PortfolioProject` | Model | 1 | 2026-10-27 |
| 25 | `SkillTag` | Model | 1 | 2026-10-27 |

## Model — 3 materi

### `BudgetCategory` · Model

- **Dibutuhkan di (1):** contact-manager
- **Kodenya:** `contact-manager/app/Models/BudgetCategory.php`
- **Yang harus dijelaskan:** kolom: name, monthly_limit, color · tabel: budget_categories (untuk contact-manager)
- **Tulis di mana:** README bagian **Model Data** (atau `docs/models.md`): terjemahan tiap kolom + relasi + aturan validasinya.
- **Nama yang dicari di dokumentasi:** `budget-category`, `budget_category`, `budget category`, `budgetcategory`
- **Status:** bolong sejak 2026-10-27, terakhir dicek 2026-10-27.

### `PortfolioProject` · Model

- **Dibutuhkan di (1):** personal-portfolio
- **Kodenya:** `personal-portfolio/app/Models/PortfolioProject.php`
- **Yang harus dijelaskan:** kolom: title, description, user_id · relasi: user(): belongsTo(User) · tabel: portfolio_projects (untuk personal-portfolio)
- **Tulis di mana:** README bagian **Model Data** (atau `docs/models.md`): terjemahan tiap kolom + relasi + aturan validasinya.
- **Nama yang dicari di dokumentasi:** `portfolio-project`, `portfolio_project`, `portfolio project`, `portfolioproject`
- **Status:** bolong sejak 2026-10-27, terakhir dicek 2026-10-27.

### `SkillTag` · Model

- **Dibutuhkan di (1):** personal-portfolio
- **Kodenya:** `personal-portfolio/app/Models/SkillTag.php`
- **Yang harus dijelaskan:** kolom: name, description, user_id · relasi: user(): belongsTo(User) · tabel: skill_tags (untuk personal-portfolio)
- **Tulis di mana:** README bagian **Model Data** (atau `docs/models.md`): terjemahan tiap kolom + relasi + aturan validasinya.
- **Nama yang dicari di dokumentasi:** `skill-tag`, `skill_tag`, `skill tag`, `skilltag`
- **Status:** bolong sejak 2026-10-27, terakhir dicek 2026-10-27.

## Livewire — 15 materi

### `BoardTable` · Livewire

- **Dibutuhkan di (1):** habit-tracker
- **Kodenya:** `habit-tracker/app/Livewire/BoardTable.php`
- **Yang harus dijelaskan:** properti: users = null, tasks = null, boards = null, workflowSteps = null · view: livewire.board-table · aksi: mount($taskId = null, $userId = null, $boardId = null, $workflowStepId = null); saveTask($taskId, $boardId, $workflowStepId); deleteTask($taskId); refreshTasks() (untuk habit-tracker)
- **Tulis di mana:** README bagian **Layar/Komponen** (atau `docs/ui.md`): apa yang ditampilkan, properti state, dan aksi pengguna yang dilayani.
- **Nama yang dicari di dokumentasi:** `board-table`, `board_table`, `board table`, `boardtable`
- **Status:** bolong sejak 2026-10-27, terakhir dicek 2026-10-27.

### `ContactDetail` · Livewire

- **Dibutuhkan di (1):** contact-manager
- **Kodenya:** `contact-manager/app/Livewire/ContactDetail.php`
- **Yang harus dijelaskan:** view: livewire.contact-detail · aksi: mount(); saveContact($contact); deleteContact($contact); refreshContacts() (untuk contact-manager)
- **Tulis di mana:** README bagian **Layar/Komponen** (atau `docs/ui.md`): apa yang ditampilkan, properti state, dan aksi pengguna yang dilayani.
- **Nama yang dicari di dokumentasi:** `contact-detail`, `contact_detail`, `contact detail`, `contactdetail`
- **Status:** bolong sejak 2026-10-27, terakhir dicek 2026-10-27.

### `ContactForm` · Livewire

- **Dibutuhkan di (1):** contact-manager
- **Kodenya:** `contact-manager/app/Livewire/ContactForm.php`
- **Yang harus dijelaskan:** properti: users, contacts, expenses, budgetCategories · view: livewire.contact-form · aksi: mount(); storeContact(); editContact($id); deleteContact($id); submitContact() (untuk contact-manager)
- **Tulis di mana:** README bagian **Layar/Komponen** (atau `docs/ui.md`): apa yang ditampilkan, properti state, dan aksi pengguna yang dilayani.
- **Nama yang dicari di dokumentasi:** `contact-form`, `contact_form`, `contact form`, `contactform`
- **Status:** bolong sejak 2026-10-27, terakhir dicek 2026-10-27.

### `ContactTable` · Livewire

- **Dibutuhkan di (1):** contact-manager
- **Kodenya:** `contact-manager/app/Livewire/ContactTable.php`
- **Yang harus dijelaskan:** view: livewire.contact-table · aksi: mount($userId); saveContact(Contact $contact); deleteContact(Contact $contact); refreshContacts() (untuk contact-manager)
- **Tulis di mana:** README bagian **Layar/Komponen** (atau `docs/ui.md`): apa yang ditampilkan, properti state, dan aksi pengguna yang dilayani.
- **Nama yang dicari di dokumentasi:** `contact-table`, `contact_table`, `contact table`, `contacttable`
- **Status:** bolong sejak 2026-10-27, terakhir dicek 2026-10-27.

### `PasswordForm` · Livewire

- **Dibutuhkan di (1):** password-manager-ui
- **Kodenya:** `password-manager-ui/app/Livewire/PasswordForm.php`
- **Yang harus dijelaskan:** properti: name, email, password, role · view: livewire.password-form · aksi: save(); delete(); refresh(); submit(); clear() (untuk password-manager-ui)
- **Tulis di mana:** README bagian **Layar/Komponen** (atau `docs/ui.md`): apa yang ditampilkan, properti state, dan aksi pengguna yang dilayani.
- **Nama yang dicari di dokumentasi:** `password-form`, `password_form`, `password form`, `passwordform`
- **Status:** bolong sejak 2026-10-27, terakhir dicek 2026-10-27.

### `PasswordTable` · Livewire

- **Dibutuhkan di (1):** password-manager-ui
- **Kodenya:** `password-manager-ui/app/Livewire/PasswordTable.php`
- **Yang harus dijelaskan:** view: livewire.password-table · aksi: edit(); delete() (untuk password-manager-ui)
- **Tulis di mana:** README bagian **Layar/Komponen** (atau `docs/ui.md`): apa yang ditampilkan, properti state, dan aksi pengguna yang dilayani.
- **Nama yang dicari di dokumentasi:** `password-table`, `password_table`, `password table`, `passwordtable`
- **Status:** bolong sejak 2026-10-27, terakhir dicek 2026-10-27.

### `PortfolioProjectForm` · Livewire

- **Dibutuhkan di (1):** personal-portfolio
- **Kodenya:** `personal-portfolio/app/Livewire/PortfolioProjectForm.php`
- **Yang harus dijelaskan:** view: livewire.portfolio-project-form · aksi: save(); delete(); refresh(); submitPortfolioProject() (untuk personal-portfolio)
- **Tulis di mana:** README bagian **Layar/Komponen** (atau `docs/ui.md`): apa yang ditampilkan, properti state, dan aksi pengguna yang dilayani.
- **Nama yang dicari di dokumentasi:** `portfolio-project-form`, `portfolio_project_form`, `portfolio project form`, `portfolioprojectform`
- **Status:** bolong sejak 2026-10-27, terakhir dicek 2026-10-27.

### `PortfolioProjectTable` · Livewire

- **Dibutuhkan di (1):** personal-portfolio
- **Kodenya:** `personal-portfolio/app/Livewire/PortfolioProjectTable.php`
- **Yang harus dijelaskan:** properti: projects, users, skillTags, posts · view: livewire.portfolio-project-table · aksi: mount() (untuk personal-portfolio)
- **Tulis di mana:** README bagian **Layar/Komponen** (atau `docs/ui.md`): apa yang ditampilkan, properti state, dan aksi pengguna yang dilayani.
- **Nama yang dicari di dokumentasi:** `portfolio-project-table`, `portfolio_project_table`, `portfolio project table`, `portfolioprojecttable`
- **Status:** bolong sejak 2026-10-27, terakhir dicek 2026-10-27.

### `PostForm` · Livewire

- **Dibutuhkan di (1):** daily-journal
- **Kodenya:** `daily-journal/app/Livewire/PostForm.php`
- **Yang harus dijelaskan:** view: livewire.post-form · aksi: storePost() (untuk daily-journal)
- **Tulis di mana:** README bagian **Layar/Komponen** (atau `docs/ui.md`): apa yang ditampilkan, properti state, dan aksi pengguna yang dilayani.
- **Nama yang dicari di dokumentasi:** `post-form`, `post_form`, `post form`, `postform`
- **Status:** bolong sejak 2026-10-27, terakhir dicek 2026-10-27.

### `PostTable` · Livewire

- **Dibutuhkan di (1):** daily-journal
- **Kodenya:** `daily-journal/app/Livewire/PostTable.php`
- **Yang harus dijelaskan:** properti: dailyJournals = null, posts = null · view: livewire.post-table · aksi: mount(); createPost() (untuk daily-journal)
- **Tulis di mana:** README bagian **Layar/Komponen** (atau `docs/ui.md`): apa yang ditampilkan, properti state, dan aksi pengguna yang dilayani.
- **Nama yang dicari di dokumentasi:** `post-table`, `post_table`, `post table`, `posttable`
- **Status:** bolong sejak 2026-10-27, terakhir dicek 2026-10-27.

### `SkillTagForm` · Livewire

- **Dibutuhkan di (1):** personal-portfolio
- **Kodenya:** `personal-portfolio/app/Livewire/SkillTagForm.php`
- **Yang harus dijelaskan:** view: livewire.skill-tag-form · aksi: mount(); save(); delete(); refresh(); store() (untuk personal-portfolio)
- **Tulis di mana:** README bagian **Layar/Komponen** (atau `docs/ui.md`): apa yang ditampilkan, properti state, dan aksi pengguna yang dilayani.
- **Nama yang dicari di dokumentasi:** `skill-tag-form`, `skill_tag_form`, `skill tag form`, `skilltagform`
- **Status:** bolong sejak 2026-10-27, terakhir dicek 2026-10-27.

### `SkillTagTable` · Livewire

- **Dibutuhkan di (1):** personal-portfolio
- **Kodenya:** `personal-portfolio/app/Livewire/SkillTagTable.php`
- **Yang harus dijelaskan:** view: livewire.skill-tag-table · aksi: mount(); deleteSkillTag() (untuk personal-portfolio)
- **Tulis di mana:** README bagian **Layar/Komponen** (atau `docs/ui.md`): apa yang ditampilkan, properti state, dan aksi pengguna yang dilayani.
- **Nama yang dicari di dokumentasi:** `skill-tag-table`, `skill_tag_table`, `skill tag table`, `skilltagtable`
- **Status:** bolong sejak 2026-10-27, terakhir dicek 2026-10-27.

### `TaskForm` · Livewire

- **Dibutuhkan di (1):** habit-tracker
- **Kodenya:** `habit-tracker/app/Livewire/TaskForm.php`
- **Yang harus dijelaskan:** properti: user, task, board, workflowStep · view: livewire.task-form · aksi: mount(); save(); delete(); refresh() (untuk habit-tracker)
- **Tulis di mana:** README bagian **Layar/Komponen** (atau `docs/ui.md`): apa yang ditampilkan, properti state, dan aksi pengguna yang dilayani.
- **Nama yang dicari di dokumentasi:** `task-form`, `task_form`, `task form`, `taskform`
- **Status:** bolong sejak 2026-10-27, terakhir dicek 2026-10-27.

### `TaskTable` · Livewire

- **Dibutuhkan di (1):** habit-tracker
- **Kodenya:** `habit-tracker/app/Livewire/TaskTable.php`
- **Yang harus dijelaskan:** view: livewire.task-table · aksi: mount(); deleteTask(); newTask() (untuk habit-tracker)
- **Tulis di mana:** README bagian **Layar/Komponen** (atau `docs/ui.md`): apa yang ditampilkan, properti state, dan aksi pengguna yang dilayani.
- **Nama yang dicari di dokumentasi:** `task-table`, `task_table`, `task table`, `tasktable`
- **Status:** bolong sejak 2026-10-27, terakhir dicek 2026-10-27.

### `WorkflowStepTable` · Livewire

- **Dibutuhkan di (1):** habit-tracker
- **Kodenya:** `habit-tracker/app/Livewire/WorkflowStepTable.php`
- **Yang harus dijelaskan:** properti: users, tasks, boards, workflowSteps · view: livewire.workflow-step-table · aksi: mount() (untuk habit-tracker)
- **Tulis di mana:** README bagian **Layar/Komponen** (atau `docs/ui.md`): apa yang ditampilkan, properti state, dan aksi pengguna yang dilayani.
- **Nama yang dicari di dokumentasi:** `workflow-step-table`, `workflow_step_table`, `workflow step table`, `workflowsteptable`
- **Status:** bolong sejak 2026-10-27, terakhir dicek 2026-10-27.

## Controller — 7 materi

### `ProfileController` · Controller

- **Dibutuhkan di (11):** bookmark-manager, contact-manager, daily-journal, expense-tracker, habit-tracker, notes-app-tagging, password-manager-ui, personal-portfolio, todo-app-realtime, toko-online-lengkap, url-shortener-app
- **Kodenya:** `habit-tracker/app/Http/Controllers/ProfileController.php`, `daily-journal/app/Http/Controllers/ProfileController.php`, `contact-manager/app/Http/Controllers/ProfileController.php`, `password-manager-ui/app/Http/Controllers/ProfileController.php`, …
- **Yang harus dijelaskan:** aksi: edit(Request $request); update(ProfileUpdateRequest $request); destroy(Request $request) · view: profile.edit (untuk bookmark-manager)
- **Tulis di mana:** README bagian **Endpoint/Rute** (atau `docs/api.md`): method, path, parameter, dan hasil tiap aksi.
- **Nama yang dicari di dokumentasi:** `profile-controller`, `profile_controller`, `profile controller`, `profilecontroller`, `profile`
- **Status:** bolong sejak 2026-10-25, terakhir dicek 2026-12-02.

### `AccessTokenController` · Controller

- **Dibutuhkan di (1):** password-manager-ui
- **Kodenya:** `password-manager-ui/app/Http/Controllers/Api/AccessTokenController.php`
- **Yang harus dijelaskan:** aksi: index(); store(Request $request); show(AccessToken $accesstoken); update(Request $request, AccessToken $accesstoken); destroy(AccessToken $accesstoken) (untuk password-manager-ui)
- **Tulis di mana:** README bagian **Endpoint/Rute** (atau `docs/api.md`): method, path, parameter, dan hasil tiap aksi.
- **Nama yang dicari di dokumentasi:** `access-token-controller`, `access_token_controller`, `access token controller`, `accesstokencontroller`, `access-token`, `access token`
- **Status:** bolong sejak 2026-10-27, terakhir dicek 2026-10-27.

### `BudgetCategoryController` · Controller

- **Dibutuhkan di (1):** contact-manager
- **Kodenya:** `contact-manager/app/Http/Controllers/Api/BudgetCategoryController.php`
- **Yang harus dijelaskan:** aksi: index(); store(Request $request); show(BudgetCategory $budgetcategory); update(Request $request, BudgetCategory $budgetcategory); destroy(BudgetCategory $budgetcategory) (untuk contact-manager)
- **Tulis di mana:** README bagian **Endpoint/Rute** (atau `docs/api.md`): method, path, parameter, dan hasil tiap aksi.
- **Nama yang dicari di dokumentasi:** `budget-category-controller`, `budget_category_controller`, `budget category controller`, `budgetcategorycontroller`, `budget-category`, `budget category`
- **Status:** bolong sejak 2026-10-27, terakhir dicek 2026-10-27.

### `OAuthProviderController` · Controller

- **Dibutuhkan di (1):** password-manager-ui
- **Kodenya:** `password-manager-ui/app/Http/Controllers/Api/OAuthProviderController.php`
- **Yang harus dijelaskan:** aksi: index(); store(Request $request); show(OAuthProvider $oauthprovider); update(Request $request, OAuthProvider $oauthprovider); destroy(OAuthProvider $oauthprovider) (untuk password-manager-ui)
- **Tulis di mana:** README bagian **Endpoint/Rute** (atau `docs/api.md`): method, path, parameter, dan hasil tiap aksi.
- **Nama yang dicari di dokumentasi:** `oauth-provider-controller`, `oauth_provider_controller`, `oauth provider controller`, `oauthprovidercontroller`, `oauth-provider`, `oauth provider`
- **Status:** bolong sejak 2026-10-27, terakhir dicek 2026-10-27.

### `PortfolioProjectController` · Controller

- **Dibutuhkan di (1):** personal-portfolio
- **Kodenya:** `personal-portfolio/app/Http/Controllers/Api/PortfolioProjectController.php`
- **Yang harus dijelaskan:** aksi: index(); store(Request $request); show(PortfolioProject $portfolioproject); update(Request $request, PortfolioProject $portfolioproject); destroy(PortfolioProject $portfolioproject) (untuk personal-portfolio)
- **Tulis di mana:** README bagian **Endpoint/Rute** (atau `docs/api.md`): method, path, parameter, dan hasil tiap aksi.
- **Nama yang dicari di dokumentasi:** `portfolio-project-controller`, `portfolio_project_controller`, `portfolio project controller`, `portfolioprojectcontroller`, `portfolio-project`, `portfolio project`
- **Status:** bolong sejak 2026-10-27, terakhir dicek 2026-10-27.

### `SkillTagController` · Controller

- **Dibutuhkan di (1):** personal-portfolio
- **Kodenya:** `personal-portfolio/app/Http/Controllers/Api/SkillTagController.php`
- **Yang harus dijelaskan:** aksi: index(); store(Request $request); show(SkillTag $skilltag); update(Request $request, SkillTag $skilltag); destroy(SkillTag $skilltag) (untuk personal-portfolio)
- **Tulis di mana:** README bagian **Endpoint/Rute** (atau `docs/api.md`): method, path, parameter, dan hasil tiap aksi.
- **Nama yang dicari di dokumentasi:** `skill-tag-controller`, `skill_tag_controller`, `skill tag controller`, `skilltagcontroller`, `skill-tag`, `skill tag`
- **Status:** bolong sejak 2026-10-27, terakhir dicek 2026-10-27.

### `WorkflowStepController` · Controller

- **Dibutuhkan di (1):** habit-tracker
- **Kodenya:** `habit-tracker/app/Http/Controllers/Api/WorkflowStepController.php`
- **Yang harus dijelaskan:** aksi: index(); store(Request $request); show(WorkflowStep $workflowstep); update(Request $request, WorkflowStep $workflowstep); destroy(WorkflowStep $workflowstep) (untuk habit-tracker)
- **Tulis di mana:** README bagian **Endpoint/Rute** (atau `docs/api.md`): method, path, parameter, dan hasil tiap aksi.
- **Nama yang dicari di dokumentasi:** `workflow-step-controller`, `workflow_step_controller`, `workflow step controller`, `workflowstepcontroller`, `workflow-step`, `workflow step`
- **Status:** bolong sejak 2026-10-27, terakhir dicek 2026-10-27.
