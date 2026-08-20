# Leave System

Complete reference for the EziHR leave module — models, business rules, API surface, and frontend integration.

---

## 1. Models (`backend/leave/models.py`)

### LeaveType

Enterprise-scoped leave category (e.g. Sick, Annual, Maternity).

| Field | Type | Notes |
|---|---|---|
| `enterprise` | FK → Enterprise | |
| `name` | CharField | Display name |
| `code` | CharField | Short code, unique per enterprise |
| `default_days` | Float | Default yearly allocation (0.5 supported) |
| `is_paid` | Boolean | Whether approved days post a leave-pay transaction |
| `max_consecutive_days` | Float, nullable | Cap on a single request's span |
| `active` | Boolean | Soft-delete toggle |

### LeaveBalance

Per-employee, per-type, per-year allocation tracker.

| Field | Type | Notes |
|---|---|---|
| `employee` | FK → Employee | |
| `leave_type` | FK → LeaveType | |
| `year` | PositiveInteger | AD calendar year |
| `allocated_days` | Float | Total allowed for the year |
| `used_days` | Float | Consumed by approved requests |

Computed property: `available_days = allocated_days - used_days`

A unique constraint enforces one balance row per `(employee, leave_type, year)`. The `get_or_create_balance` service function lazily creates the row copying `default_days` from the type.

### LeaveRequest

The core request entity.

| Field | Type | Notes |
|---|---|---|
| `enterprise` | FK → Enterprise | |
| `employee` | FK → Employee | |
| `leave_type` | FK → LeaveType | |
| `start_date` | DateField (AD) | |
| `start_date_bs` | DateField | Auto-populated on save |
| `end_date` | DateField (AD) | |
| `end_date_bs` | DateField | Auto-populated on save |
| `leave_duration` | CharField | `full` / `am` / `pm` |
| `days` | Float | Working days consumed (computed on approval) |
| `reason` | TextField | |
| `status` | CharField | `pending` / `approved` / `rejected` / `cancelled` |
| `approved_by` | FK → Employee, nullable | |
| `approved_at` | DateTimeField, nullable | |
| `rejected_reason` | TextField | |

---

## 2. Lifecycle & Business Rules (`backend/leave/services.py`)

### Creating a request
1. Admin calls `POST /leave/api/requests/` with employee, leave type, dates, duration.
2. `LeaveRequestCreateSerializer.validate()` runs:
   - Employee belongs to the admin's enterprise.
   - Leave type is active.
   - Start ≤ end.
   - `max_consecutive_days` cap checked if set.
3. Balance is lazily created via `get_or_create_balance()`.
4. `available_days` validated against the request span.
5. Request is saved with status `pending`. Balance is **not** touched yet.

### Approval
`approve_leave_request(request, actor)`:
1. Validates status is `pending`.
2. Counts working days in the range via `count_working_days()`.
3. For `am`/`pm` duration, caps at 0.5 days.
4. Deducts from balance: `used_days += request.days`.
5. Sets `status = approved`, `approved_by`, `approved_at`.
6. If `leave_type.is_paid`, calls `post_paid_leave_transaction()`:
   - Calculates `daily_rate = salary / days_in_month`.
   - Creates a transaction: type = `other`, category = `other`, amount = `days × daily_rate`, description = "Leave Pay: <type> …".
7. Returns the updated request.

### Rejection
`reject_leave_request(request, actor, reason)`:
- Sets `status = rejected`, `rejected_reason`.
- No balance change (balance was never deducted).

### Cancellation
`cancel_leave_request(request)`:
- If currently `approved`: refunds `used_days` back to balance.
- If `is_paid`, reverses the auto-posted transaction via `reverse_paid_leave_transaction()`.
- Sets `status = cancelled`, resets `days` to 0.

### Working Day Counting
`count_working_days(enterprise, start, end)`:
- Iterates each AD date in the range.
- Skips dates where `is_working_day_for_enterprise()` returns False.
- Counts 1.0 for full days, 0.5 for `am`/`pm`.

### Balance Year
`balance_year_for(date)`:
- Returns the AD year of the given date. Balance records are keyed by AD year.

---

## 3. API Endpoints (`backend/leave/views.py`)

All endpoints require `IsAuthenticated` + `IsAdminRole`.

| Method | Path | Purpose |
|---|---|---|
| GET | `/leave/api/types/` | List leave types |
| POST | `/leave/api/types/` | Create leave type |
| PUT | `/leave/api/types/{id}/` | Update leave type |
| DELETE | `/leave/api/types/{id}/` | Delete leave type |
| POST | `/leave/api/requests/` | Create leave request |
| GET | `/leave/api/requests/` | List all requests (filterable by status, employee, leave_type, year) |
| POST | `/leave/api/requests/{id}/action/` | Approve / reject / cancel |
| GET | `/leave/api/balances/` | List balances (filterable by employee, leave_type, year) |
| POST | `/leave/api/balances/` | Create or update a balance allocation |

---

## 4. Integration with Attendance

### How leave shows in attendance reports

The function `leave_markers_for_range(enterprise, start, end)` in `leave/services.py:165` returns:

```
{employee_id: {date(AD): 'full' | 'am' | 'pm'}}
```

This is consumed by three endpoints:

#### Monthly Summary (`MonthlySummaryAPIView`)
- Calls `leave_markers_for_range()` for the full month range.
- For each employee/day: if no check-in + approved leave marker → counted as **leave**, not absent.
- Sends `leave_days` as an aggregate stat per employee row.

#### Monthly Summary Detailed (`MonthlySummaryDetailedAPIView`)
- Also calls `leave_markers_for_range()`.
- Each day entry includes a `leave` field (`'full'` / `'am'` / `'pm'` / `null`).
- Frontend renders: `L` for full day, `½` for half day.

#### Daily Dashboard (`DashboardAPIView`)
- Calls `leave_markers_for_range()` for the single attendance date.
- Each serialized row includes a `leave` field.
- Frontend renders a blue "On Leave" pill instead of red "Absent".

#### Staff Detail Page (`/staff/{id}`)
- Reads `leave` from the monthly-summary-detailed endpoint per day.
- Renders `StatusPill` with `leave` tone (blue) for days with approved leave.
- `absentDays` stat excludes leave days: `absentDays = workingDays - presentDays - leaveDays`.
- A dedicated "Leave" summary ticket shows the total leave days in range.

### Attendance status priority (per day)
1. Non-working day → "Day off" (off tone)
2. Holiday → "Holiday" (holiday tone)
3. Approved leave → "On Leave" (blue tone)
4. Checked in → "Present" (green tone)
5. No check-in, no leave → "Absent" (red tone)

---

## 5. Financial Impact

When a **paid** leave is approved:
- A transaction is auto-posted to the employee's statement.
- `type=other`, `category=other`, `amount = leave_days × daily_rate`.
- `daily_rate = salary / days_in_current_month`.

When a paid leave is **cancelled**:
- The transaction is reversed (voided via `reverse_paid_leave_transaction()`).
- The balance is refunded.

Unpaid leave types (`is_paid=False`) do not generate any financial transactions.

---

## 6. Frontend Pages

### `/leave` (admin-only)
Three tabs:
- **Leave Types** — CRUD for leave categories. Shows default days, paid/unpaid badge.
- **Balances** — Per-employee allocation grid. Filter by employee, leave type, year. Adjust allocated days.
- **Requests** — List of all requests. Filter by status, employee, type, year. Actions: approve / reject / cancel.

### Attendance views that display leave
| Page | Leave rendering |
|---|---|
| `/attendance` (daily roll) | Blue "On Leave" pill per employee row |
| `/staff/{id}` (attendance tab) | Blue `StatusPill` per day; Leave summary ticket |
| `/attendance/reports/monthly-summary` | `Leave` column (blue) in aggregate table |
| `/attendance/reports/monthly-summary-detailed` | `L` / `½` markers per day cell |
| `/dashboard/branch/{id}` | Blue "On Leave" pill |
| `/dashboard/department/{id}` | Blue "On Leave" pill |
