# Employee Self-Service Features

Last updated: 2026-08-20

---

## Overview

Non-admin employees can now log in and view their own payroll, attendance, leave, and profile data through dedicated self-service pages and API endpoints. Admin users continue to see the full admin interface with all employee data.

---

## Authentication & Role Logic

- **Login**: Returns `is_admin` boolean based on `employee.role == 'admin'` (fixed from a critical bug where `BooleanField(source='employee.role')` returned `True` for every non-empty string).
- **`useAuth()` hook** (`frontend/lib/hooks/useAuth.ts`): Provides `{ user, isAuthenticated, loading }` where `user.is_admin` drives all frontend gating.
- **Backend `EmployeeDetailAPIView`** (`backend/enterprise/views.py`): GET allows any authenticated user; non-admins can only fetch their own profile. DELETE requires admin.
- **Sidebar** (`frontend/components/dashboard-sidebar.tsx`): Non-admins see Dashboard, My Payroll, My Attendance, My Leave, My Profile. Staff section and branch/department selectors hidden from non-admins.
- **Page guards**: `/attendance`, `/transactions`, `/settings` redirect non-admins to `/employee-dashboard`. `/staff` redirects non-admins to `/staff/{their_own_id}`.

---

## Self-Service API Endpoints

All endpoints are under `employee/` app (`backend/employee/`), require `IsAuthenticated`, and are scoped to the logged-in employee only.

### Profile
| Method | URL | Description |
|--------|-----|-------------|
| GET | `/employee/api/profile/` | Own employee profile (uses `EmployeeSerializer`) |

### Payroll
| Method | URL | Description |
|--------|-----|-------------|
| GET | `/employee/api/payroll/summary/` | Monthly breakdown (present days, hours, earnings, deductions, net) |
| GET | `/employee/api/payroll/transactions/` | Paginated list of own transactions |
| GET | `/employee/api/payroll/current-due/` | Current outstanding due amount |

### Leave
| Method | URL | Description |
|--------|-----|-------------|
| GET | `/employee/api/leave/balances/` | Own leave balances (uses `leave.services.leave_balance_map`) |
| GET/POST | `/employee/api/leave/requests/` | List own requests (GET) or submit a new request (POST) |

### Attendance
| Method | URL | Description |
|--------|-----|-------------|
| GET | `/employee/api/attendance/monthly/?month=YYYY-MM` | Day-by-day attendance for own account |
| GET | `/employee/api/attendance/report/?start_date=&end_date=` | Detailed per-day report with events, breaks, holidays, leave markers — same response shape as admin `MonthlySummaryDetailedAPIView` |

**Registration** (`backend/employee/urls.py`):
```python
urlpatterns = [
    path('api/profile/',            EmployeeProfileAPIView.as_view()),
    path('api/payroll/summary/',    PayrollSummaryAPIView.as_view()),
    path('api/payroll/transactions/', PayrollTransactionsAPIView.as_view()),
    path('api/payroll/current-due/', PayrollCurrentDueAPIView.as_view()),
    path('api/leave/balances/',     EmployeeLeaveBalancesAPIView.as_view()),
    path('api/leave/requests/',     EmployeeLeaveRequestsAPIView.as_view()),
    path('api/attendance/monthly/', EmployeeAttendanceMonthlyAPIView.as_view()),
    path('api/attendance/report/',  EmployeeAttendanceReportAPIView.as_view()),
]
```

---

## Frontend API Client Methods

Defined in `frontend/lib/api-client.ts`:

```typescript
apiClient.employeeProfile.get()        // own profile
apiClient.myLeave.balances(year?)      // own leave balances
apiClient.myLeave.requests()           // own leave requests
apiClient.myLeave.submitRequest(...)   // submit a new leave request
apiClient.employeeAttendance.monthly(month?) // day-by-day attendance
apiClient.employeeAttendance.report({ startDate, endDate }) // detailed report
apiClient.payroll.summary()           // monthly payroll breakdown
apiClient.payroll.transactions(...)   // paginated transactions
apiClient.payroll.currentDue()        // current due
```

---

## Frontend Pages

### `/employee-dashboard`
Default landing page for non-admin employees. Rewritten to not render its own `<Navbar>` (AppShell handles it). Uses `StatCard` component and matches the design system (ochre palette, `p-3 rounded-2xl border` icons, `text-3xl font-bold tracking-tight`).

### `/payroll`
Monthly breakdown stat cards (present days, hours, earnings, deductions, net), paginated transactions table.

### `/my-attendance`
Month navigation, stat cards (present / hours / absent), daily attendance table. Loads data from `apiClient.employeeAttendance.report()`.

### `/my-leave`
Stat cards (available / used / allocated), balances table, requests table, new-request form. Loads from `apiClient.myLeave.balances()` and `apiClient.myLeave.requests()`.

### `/staff/{id}` (detail page)
The single staff detail page serves both admins and non-admins:
- **Admins**: Attendance, statement, and leave tabs use admin-only endpoints (`getMonthlySummaryDetailed`, `transactions.list`, `leave.adminBalances`/`adminRequests`). Edit button, tabs, and transaction form are all visible.
- **Non-admins**: Attendance tab uses `apiClient.employeeAttendance.report()`, statement tab uses `apiClient.payroll.transactions()` (adapted to statement shape), leave tab uses `apiClient.myLeave.balances()`/`requests()`. Edit button and transaction form are hidden. Tabs are visible for all users.

---

## Admin vs Self-Service Endpoint Mapping

| Feature | Admin Endpoint | Self-Service Endpoint |
|---------|---------------|----------------------|
| Attendance report | `GET /attendance/api/reports/summary-detailed/` | `GET /employee/api/attendance/report/` |
| Transaction list | `GET /transaction/api/transactions/` | `GET /employee/api/payroll/transactions/` |
| Leave balances | `GET /leave/api/admin/balances/?employee_id=` | `GET /employee/api/leave/balances/` |
| Leave requests | `GET /leave/api/admin/requests/?employee_id=` | `GET /employee/api/leave/requests/` |

---

## Key Files

| File | Purpose |
|------|---------|
| `backend/employee/views.py` | All 8 self-service view classes |
| `backend/employee/urls.py` | URL registration for employee app |
| `backend/enterprise/views.py` | `EmployeeDetailAPIView` — admin guard on GET/DELETE |
| `backend/userauth/serializers.py` | `UserInfoSerializer` — `is_admin` fix |
| `frontend/lib/api-client.ts` | `employeeProfile`, `myLeave`, `employeeAttendance`, `payroll` sections |
| `frontend/lib/hooks/useAuth.ts` | Auth hook providing `user.is_admin` |
| `frontend/components/AppShell.tsx` | Admin-only API gating for sidebar data |
| `frontend/components/dashboard-sidebar.tsx` | Non-admin nav items |
| `frontend/app/employee-dashboard/page.tsx` | Employee dashboard page |
| `frontend/app/payroll/page.tsx` | Employee payroll page |
| `frontend/app/my-attendance/page.tsx` | Employee attendance page |
| `frontend/app/my-leave/page.tsx` | Employee leave page |
| `frontend/app/staff/[id]/page.tsx` | Shared detail page with admin/self-service branching |
| `frontend/app/staff/page.tsx` | Staff list — redirects non-admins |
| `frontend/app/attendance/page.tsx` | Admin guard |
| `frontend/app/transactions/page.tsx` | Admin guard |
| `frontend/app/settings/page.tsx` | Auth + admin guard |

---

## Response Shapes

### Attendance Report (`/employee/api/attendance/report/`)

```json
{
  "start_date": "2026-01-01",
  "end_date": "2026-01-31",
  "start_date_ad": "2026-01-01",
  "start_date_bs": "2082-10-17",
  "end_date_ad": "2026-01-31",
  "end_date_bs": "2082-11-17",
  "days_in_range": 31,
  "rows": [
    {
      "employee": { "id": 1, "name": "...", "employee_code": "..." },
      "days": [
        {
          "attendance_date": "2026-01-01",
          "attendance_date_ad": "2026-01-01",
          "attendance_date_bs": "2082-10-17",
          "present": true,
          "is_working_day": true,
          "holiday": null,
          "leave": null,
          "break_out": null,
          "break_in": null,
          "break_sessions": []
        }
      ]
    }
  ],
  "count": 1
}
```

### Payroll Summary (`/employee/api/payroll/summary/`)

```json
{
  "employee": { "id": 1, "name": "...", "employee_code": "..." },
  "summary": {
    "month": "2026-01",
    "present_days": 22,
    "total_hours": 176.0,
    "total_earned": 50000.0,
    "total_deductions": 5000.0,
    "net": 45000.0
  }
}
```

### Leave Balances (`/employee/api/leave/balances/`)

```json
{
  "balances": [
    {
      "leave_type": "Annual",
      "allocated": 15,
      "used": 5,
      "available": 10
    }
  ]
}
```
