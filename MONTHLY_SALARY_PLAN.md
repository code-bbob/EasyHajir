# Monthly Salary Posting — Implementation Plan

## Goal
Add monthly salary posting to the payroll system. Today there are only two implicit salary modes:

- **Hourly employees** (`is_hourly=True`): get auto-posted **daily** salary transactions on checkout (worked minutes × hourly_rate), plus overtime rates on off-days/holidays.
- **Non-hourly employees**: get **nothing** auto-posted — they only appear in payroll via manual transactions.

This adds a proper monthly salary mechanism for non-hourly employees.

## Scope / Rules
- **Eligibility**: monthly salary (fixed or daily-by-presence) applies **only to non-hourly employees**. Hourly employees keep the current daily-checkout behavior unchanged and are **not** eligible for monthly salary.
- **Single mode per employee**: each employee uses either `fixed_monthly` or `daily_by_presence` (or none).
- **Trigger**: automatic via a Django management command (cron/scheduler) **and** a manual admin endpoint.
- **Idempotent re-run**: posting the same month again **updates in place** (like daily salary does) — never duplicates transactions.
- **daily_by_presence** counts both attendance-present days **and** approved paid-leave days. Amount per day = `monthly_salary ÷ working_days_in_month`.

## Backend Changes

### 1. `backend/enterprise/models.py` — `Employee`
- Add `salary_mode = CharField(choices=[('none','None'),('fixed_monthly','Fixed monthly'),('daily_by_presence','Daily by presence')], default='none')`
- Add `monthly_salary = FloatField(null=True, blank=True)`

### 2. `backend/transaction/models.py` — `EmployeeTransaction`
- Add `monthly_salary = BooleanField(default=False)` (sibling to the existing `daily_salary` flag).
- The existing `delete()` override already restores `employee.due` — no change needed there.

### 3. `backend/transaction/services.py` — new functions
- `working_days_in_month(employee, year, month)` — count working days using existing `attendance.workcalendar.make_working_day_checker` / `is_working_day`.
- `paid_leave_days_in_month(employee, year, month)` — count approved paid-leave day overlap (reuse `leave.services` helpers).
- `monthly_daily_rate(employee, year, month)` = `monthly_salary / working_days_in_month`.
- `post_monthly_salary(employee, year, month)` — atomic:
  - **fixed_monthly**: single transaction `amount = monthly_salary`, `date` = last day of the month, `monthly_salary=True`; **updates existing transaction in place**.
  - **daily_by_presence**: one transaction per paid (present + paid-leave) working day, each `amount = monthly_daily_rate`, updated in place per day (keyed by employee+date+monthly_salary=True).
  - Adjusts `employee.due` by the delta.
  - No-op for hourly employees, or when no `salary_mode`/`monthly_salary` configured.
- `post_monthly_salary_for_enterprise(enterprise, year, month)` — iterate eligible non-hourly employees.

### 4. Management command — `backend/transaction/management/commands/post_monthly_salary.py`
- New directory under `transaction/` (mirroring `attendance/management/commands/`).
- Args: `--enterprise`, `--year`, `--month` (default = previous month), `--employee` (optional single employee).
- Calls the service function; idempotent (safe to re-run).

### 5. Manual admin endpoint — `backend/transaction/views.py` + `urls.py`
- `POST /api/salary/post-monthly/` (admin role), body `{ enterprise_id, year, month, employee_id? }`.
- Delegates to the same service function (idempotent).

### 6. Employee config plumbing
- `backend/enterprise/serializers.py`: add `salary_mode` + `monthly_salary` to `EmployeeSerializer` and `EmployeeCreateSerializer`.
- `backend/enterprise/views.py` `EmployeeDetailAPIView.put`: accept and persist `salary_mode` + `monthly_salary` (validate enum + non-negative amount).
- `backend/transaction/serializers.py` `EmployeeTransactionSerializer`: add `monthly_salary`.
- `backend/employee/serializers.py` `PayrollTransactionSerializer` + payroll views (`backend/employee/views.py`): surface `salary_mode`/`monthly_salary` in the employee/payroll payloads.

### 7. Migrations
- New migration for `Employee` (salary_mode, monthly_salary).
- New migration for `EmployeeTransaction` (monthly_salary flag).

### 8. Tests — `backend/transaction/tests.py` (+ maybe `enterprise/tests.py`)
- fixed_monthly posts correct amount, dated last day of month; **idempotent re-run**.
- daily_by_presence prorates by working days; excludes off-days/holidays; **includes paid-leave days**.
- hourly employee → no monthly posting (keeps daily checkout only).
- non-hourly employee with no config → no posting.
- manual endpoint + management command both work and are idempotent.

## Frontend Changes

### 9. Forms / display
- `frontend/components/AddEmployeeModal.tsx`, `frontend/app/staff/[id]/page.tsx`, `frontend/app/admin-payroll/page.tsx`:
  - Add a salary-mode selector (None / Fixed monthly / Daily by presence) and a monthly-salary input.
  - Show monthly rate and the prorated daily amount; replace the non-hourly "Fixed monthly" placeholder.
- `frontend/app/payroll/page.tsx`, `frontend/app/admin-payroll/page.tsx`: display the employee's monthly salary info.

### 10. Admin action
- Add a "Post monthly salary" button (month selector + run) calling the new endpoint.

### 11. `frontend/lib/api-client.ts`
- Add a `postMonthlySalary` method.
- Expose `salary_mode` / `monthly_salary` types.

## Key Existing Files (for reference)
| File | Role |
|------|------|
| `backend/enterprise/models.py` | `Employee` (due, is_hourly, hourly_rate, overtime_rate) |
| `backend/transaction/models.py` | `EmployeeTransaction` ledger (amount, date, daily_salary flag, leave_request) |
| `backend/transaction/services.py` | Core salary logic (`post_transaction_for_day`, `maybe_reconcile_transaction`) |
| `backend/transaction/views.py` + `urls.py` | Admin transaction list/manual-posting/delete API |
| `backend/employee/views.py` + `serializers.py` | Employee payroll summary/transactions/current-due |
| `backend/enterprise/serializers.py` + `views.py` | Employee create/detail (salary config) |
| `backend/attendance/workcalendar.py` | `is_working_day` / `make_working_day_checker` |
| `frontend/lib/api-client.ts` | Frontend API client |
| `frontend/components/AddEmployeeModal.tsx`, `frontend/app/staff/[id]/page.tsx`, `frontend/app/payroll/page.tsx`, `frontend/app/admin-payroll/page.tsx` | Frontend salary UI |
