# EziHR — Project Map & Feature Inventory

Single source of truth for the EziHR codebase. Update this file when you add/remove
models, endpoints, pages, or features so future work can skip a full rescan.

Last updated: 2026-08-14

---

## 1. Architecture

- **Backend**: Django 5.2 / DRF + SimpleJWT at `EziHR/backend`. Apps: `attendance`, `enterprise`, `transaction`, `device`, `userauth`, `leave` (+ project config in `backend/`).
- **Frontend**: Next.js App Router + TypeScript + shadcn/ui + recharts at `EziHR/frontend`.
- **Auth**: custom `User` model (`userauth`, UUID pk, email unique). JWT token pairs. Admin gated by `IsAdminRole` (`enterprise/permissions.py`) which checks `user.employee.role == "admin"` (falls back to `user.is_staff`).
- **Date handling**: pervasive **AD (Gregorian) / BS (Nepali Bikram Sambat)** support. Enterprise `date_format_preference` (`'ad'|'bs'`). Conversion via `bs-ad-calendar-react` wrapped in `frontend/lib/date-utils.ts` and `backend/attendance/date_utils.py`. Backend heuristic: year > 2060 in a date string is treated as BS.
- **Real-time**: Server-sent events (`attendance/ssm.py` pub/sub, `api/events/stream/`).

### Backend command (from `EziHR/backend`)
```
env/bin/python manage.py runserver 8000
env/bin/python manage.py test <app>
env/bin/python manage.py makemigrations <app>
```

### Frontend commands (from `EziHR/frontend`)
```
npm run dev      # next dev (port 3000)
npm run lint     # eslint
npx tsc --noEmit -p tsconfig.json
npm run build
```
Note: `react-hooks/set-state-in-effect` is an error under the repo's eslint config and
fires on the codebase's existing `useEffect(() => { void load(); }, [])` pattern. Keep
new code consistent with that pattern (don't fight it).

---

## 2. Backend models

### enterprise (`backend/enterprise/models.py`)
- **Enterprise**: name, address, contact_email/phone, licensed, licensed_until, max_alowed_employees, date_format_preference (`ad`|`bs`), working_days (JSON `[0..6]`, Mon=0). Default working week Sun–Fri → `[0,1,2,3,4,6]`.
- **Branch**: enterprise FK, name, address, contacts, **working_days** (JSON, added in migration `0008`). Falls back to enterprise.
- **Department**: enterprise FK, name, arrival_time (09:00), departure_time (18:00), working_days (JSON). Falls back to enterprise. *(Branch FK removed in migration 0007 — do not re-add.)*
- **Employee**: enterprise/branch/department FKs, employee_code (unique/enterprise), name, avatar, arrival/departure_time, user (OneToOne, nullable), email/address/phone/dob, role (`admin`|`employee`), **due** (float, outstanding balance), is_hourly, hourly_rate, overtime_rate.

### attendance (`backend/attendance/models.py`)
- **AttendanceEvent**: employee FK, event_type (0 check-in, 1 check-out, 2 break-out, 3 break-in, 4 ot-in, 5 ot-out), event_time, device_serial, raw_payload (JSON), source.
- **DailyAttendance**: employee + attendance_date (unique_together), attendance_date_bs, first_check_in, last_check_out, first_ot_in, last_ot_out, worked_minutes, present, last_event_type/time, updated_at. Property `attendance_date_bs_display`.
- **Holiday**: enterprise FK, name, date, attendance_date_bs, holiday_type (`public`|`company`|`optional`), repeats_yearly, created_at. `save()` auto-computes BS date.

### transaction (`backend/transaction/models.py`)
- **EmployeeTransaction**: employee FK (+ enterprise/branch/department denorm FKs), amount (float; + = earning/advance → due increases, − = payment → due decreases), date, desc, **daily_salary** (True only for the hourly auto-posted daily work transaction), **leave_request** (FK `leave.LeaveRequest`, SET_NULL — links auto-posted paid-leave pay). `delete()` restores due.

### device (`backend/device/models.py`)
- **BiometricDevice**: enterprise FK (nullable), branch FK, name, **serial_number** (unique), location, device_ip/port, device_model, is_active, last_seen_at.
- **EmployeeBiometricMapping**: employee FK, device FK, **device_user_id** (string, e.g. employee_code), created_at.
- **DeviceCommand**: device FK, user_id, name, status (`pending`|`done`|`error`), created/updated.

### userauth (`backend/userauth/models.py`)
- **User** (AbstractBaseUser, PermissionsMixin): username (blank), email (unique), name, UUID id, is_active/is_superuser/is_staff/is_admin, OTP via **Otp** model. **UserProfile**: user OneToOne, enterprise/branch FKs.

### leave (`backend/leave/models.py`)
- **LeaveType**: enterprise FK, name, code, description, default_days, is_paid, max_consecutive_days, active.
- **LeaveBalance**: enterprise/employee/leave_type FKs, year (AD calendar year of leave start), allocated_days, used_days; unique (employee, leave_type, year); `available_days` property. Rows lazily initialized from `LeaveType.default_days`.
- **LeaveRequest**: enterprise/employee/leave_type FKs, start/end dates (AD+BS auto-computed in `save()` via `ad_to_bs`), leave_duration (`full`|`am`|`pm`), days, reason, status (`pending`|`approved`|`rejected`|`cancelled`), approved_by/approved_at, rejected_reason. Only working days count against balance; half-day = 0.5 and must be a single day; overlap only blocked between pending/approved requests; cancelling an approved request refunds balance.

---

## 3. API endpoints

### Project root (`backend/backend/urls.py`)
```
attendance/   → attendance.urls
userauth/api/ → userauth.urls
enterprise/   → enterprise.urls
transaction/  → transaction.urls
leave/        → leave.urls
''            → device.iclock_urls   (iclock device polling)
admin/        → Django admin
```

### attendance (`backend/attendance/urls.py`)
```
api/auth/login/                     POST login (JWT)
api/auth/logout/                    POST
api/auth/user/                      GET current user
api/users/create/                   POST admin create user (CreateUserAPIView)
api/daily/                          GET dashboard
api/dashboard/stats/                GET
api/attendance/rows/                GET
api/dashboard/hierarchical/         GET drill-down enterprise→branches→departments
api/dashboard/branch/<id>/          GET
api/dashboard/department/<id>/      GET
api/dashboard/late-arrivals/        GET
api/dashboard/early-departures/     GET
api/dashboard/top-contributors/     GET
api/reports/monthly-summary/        GET (paged)
api/reports/monthly-summary-detailed/  GET (per-day grid)
api/events/stream/                  GET SSE
api/attendance/manual-event/        POST admin manual punch
```

### enterprise (`backend/enterprise/urls.py`)
```
api/hierarchy/                                   GET org tree (incl. branches, departments)
api/enterprise/<id>/update-preference/           POST date_format_preference
api/departments/                                 POST create
api/departments/<id>/                            PUT/DELETE
api/holidays/                                    GET list / POST create
api/holidays/<id>/                               PUT/DELETE
api/working-days/                                GET (enterprise+branches+departments) / POST update (branch_id | department_id | none)
api/employees/create/                            POST
api/employees/create-and-sync/                   POST
api/employees/                                   GET list (filters)
api/employees/<id>/                              GET/PUT/DELETE
api/employees/link-user/                         POST
''                                               → device.api_urls
```

### device (`backend/device/api_urls.py`, mounted under `/enterprise/` and `/attendance/`)
```
api/biometric/enroll/        GET/POST
api/biometric/devices/       GET
api/employees/sync-device/   POST (creates mapping + pending device command)
api/commands/                POST
api/devices/                 GET
```
Device iClock endpoints (`device/iclock_urls.py`): `iclock/cdata`, `iclock/getrequest`, `iclock/devicecmd` (each with & without trailing slash, CSRF-exempt).

### transaction (`backend/transaction/urls.py`)
```
api/transactions/            GET list (statement w/ running balance) / POST create
api/transactions/<id>/       DELETE (restores due)
```

### userauth (`backend/userauth/urls.py`)
```
register/ login/ logout/ refresh-token/ change-password/
reset-password/ reset-password/<uid>/<token>/
signup/  (email OTP verification)
info/    info/<str:id>
```

### leave (`backend/leave/urls.py`) — all endpoints admin-only (`IsAdminRole`)
```
api/leave/types/                 GET list
api/leave/types/create/          POST create
api/leave/types/<id>/            PUT/DELETE
api/leave/requests/              POST create request FOR an employee (payload includes employee_id)
api/leave/requests/admin/        GET all requests (filters: year/status/employee_id/leave_type_id)
api/leave/requests/<id>/action/  POST approve|reject|cancel (reason optional)
api/leave/balances/admin/        GET all balances (filters: year/employee_id/leave_type_id)
api/leave/balances/adjust/       POST set allocated_days for employee/type/year
```
Employees cannot create, list or approve leave — the admin does everything on their behalf.
Start/end dates are accepted as AD or BS (`YYYY-MM-DD`, year > 2060 treated as BS and converted).
Leave counts are integrated into attendance reports: `MonthlySummaryAPIView` returns `leave_days` (half=0.5) and `absent_working_days` excludes leave; `MonthlySummaryDetailedAPIView` day entries carry `leave: 'full'|'am'|'pm'`.

---

## 4. Frontend routes & key components

### Routes (`frontend/app/`)
- `/` — admin attendance dashboard (daily table + stats)
- `/login`
- `/attendance` — live attendance, manual punch dialog, AD/BS filter
- `/attendance/reports/monthly-summary`
- `/attendance/reports/monthly-summary-detailed`
- `/attendance/reports/late-arrivals`
- `/attendance/reports/early-departures`
- `/dashboard/branch/[id]`, `/dashboard/department/[id]`
- `/dashboard/staff`
- `/staff` — employee list (search/filters/capacity/pagination)
- `/staff/[id]` — profile, attendance tab, statement tab, hourly-wage toggle
- `/transactions` — manual transactions + CSV export
- `/settings` — tabs: Departments, Working Days & Holidays (HolidayManager), Preferences (AD/BS)
- `/employee-dashboard` — employee self-service (was BROKEN, endpoint now exists)
- `/leave` — admin-only leave management: create requests on behalf of employees (AD/BS date pickers), approve/reject/cancel, leave-type CRUD, balance adjust

### Components (`frontend/components/`)
`AppShell`, `dashboard-sidebar`, `Navbar`, `AddEmployeeModal`, `AddDepartmentModal`,
`AddUserModal`, `ConnectDeviceModal`, `BiometricEnrollmentModal`, `HolidayManager`,
`DateFormatPreferences`, `AttendanceDateFilter`, `PostAttendanceEventDialog`,
`TransactionFormDialog`, `attendance-report-tabs`, `AttendanceTable`, `StatCard`,
`DateDisplay`, `ad-calendar`, `nepali-bs-calendar`, `calendars`.

### Libs (`frontend/lib/`)
`api-client.ts` (JWT + refresh + retry), `date-utils.ts` (AD↔BS), `calendar-sync.ts`,
`report-export.ts` (CSV), `pdf-export.ts` (PDF), `utils.ts` (cn).

---

## 5. Feature inventory

| Area | Status |
|---|---|
| Attendance tracking (events, daily summaries, breaks, OT) | ✅ exists |
| Biometric device integration (iClock/ZKTeco, enroll, sync) | ✅ exists |
| Working days / holidays (enterprise·branch·department) + AD/BS calendar | ✅ exists |
| Dashboards + reports (daily, hierarchical, monthly summary + detailed, late/early/OT) | ✅ exists |
| PDF/CSV export | ✅ exists |
| Employee CRUD + org structure | ✅ exists |
| Transactions / statement / hourly auto-pay + due balance | ✅ exists (payroll-lite) |
| Auth (JWT, OTP signup, password reset) | ✅ exists |
| AD/BS dual dates everywhere | ✅ exists |
| **Leave management** (types, balances, requests, approvals; admin-only, AD/BS dates) | ✅ added 2026-08-14 |
| Payroll (salary structures, monthly runs, payslips, tax/SSF, loans) | ❌ missing (planned) |
| Notifications (in-app/email beyond OTP/reset) | ❌ missing |
| Recruitment / onboarding / offboarding | ❌ missing |
| Documents per employee (expiry tracking) | ❌ missing |
| Performance reviews | ❌ missing |

---

## 6. Known issues / conventions to remember

- **Working days**: Python weekday convention `Mon=0…Sun=6`; JS `getDay()` is `Sun=0`. Convert with `jsToPy = (day) => (day+6)%7` (frontend `HolidayManager`) — backend stores Mon=0.
- **BS dates**: `_parse_iso_date` in `enterprise/calendar_views.py` treats year > 2060 as BS and converts. Reuse this pattern anywhere dates are accepted.
- `DailyAttendance`/`Holiday` store `attendance_date_bs`; compute on save via `ad_to_bs` from `attendance/date_utils.py`.
- **Broken-endpoint policy**: any frontend `api-client.ts` call must have a matching backend route. (Fixed 2026-08-14: `employee-dashboard`, `connect-device`, `userauth users/create` alias.)
- Leave report markers use `L` (full) / `½` (half) in the monthly-summary-detailed grid; monthly summary gains `leave_days`.
- **Leave is admin-only** (2026-08-14): employees cannot submit/list/approve leave. The create endpoint requires `employee_id`; the whole leave API is behind `IsAdminRole` and the sidebar "Leave" item is hidden for non-admins. Leave request dates are entered in AD or BS via calendar pickers.
- **Paid leave auto-pays** (2026-08-14): approving a *paid* (`is_paid`) leave for an hourly employee auto-posts an `EmployeeTransaction` (`amount = days × daily_rate`, `daily_rate = scheduled shift hours × hourly_rate`, half-day = 0.5 × rate), increasing `due`, linked via `leave_request`. Cancelling an approved paid leave deletes that transaction (restores `due`) and refunds the balance. Non-hourly employees get no auto-pay (admin posts manually). Unpaid leave posts nothing. `EmployeeTransactionSerializer` exposes `leave_request`; `LeaveRequestSerializer` exposes `leave_paid_amount`.
