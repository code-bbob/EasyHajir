from __future__ import annotations

from datetime import date as _date

from django.db import models, transaction
from django.utils import timezone

from enterprise.models import Employee
from .models import EmployeeTransaction


def _amount_for_summary(summary, employee: Employee) -> float | None:
    """Compute the payable amount for a fully checked-out day.

    - On a working day the flat daily amount (hourly_rate x scheduled shift
      hours) is posted.
    - On an off-day/holiday the day is paid as overtime: worked hours times
      the employee's overtime_rate (falling back to hourly_rate).

    Returns None when the employee is not paid hourly, has no hourly rate,
    has not checked out, or worked no positive time.
    """
    if employee.salary_type != 'hourly' or not employee.hourly_rate:
        return None
    if summary is None or summary.last_check_out is None:
        return None
    worked_minutes = int(summary.worked_minutes or 0)
    if worked_minutes <= 0:
        return None
    from attendance.workcalendar import is_working_day

    if is_working_day(employee, summary.attendance_date):
        rate = employee.hourly_rate
        return round(worked_minutes / 60 * rate, 2)
    ot_rate = employee.overtime_rate or employee.hourly_rate
    return round(worked_minutes / 60 * ot_rate, 2)


def _rate_for_summary(employee: Employee, attendance_date) -> float:
    from attendance.workcalendar import is_working_day

    if is_working_day(employee, attendance_date):
        return employee.hourly_rate
    return employee.overtime_rate or employee.hourly_rate


def _desc_for_summary(employee: Employee, summary) -> str:
    from attendance.workcalendar import is_working_day

    overtime = not is_working_day(employee, summary.attendance_date)
    rate = employee.overtime_rate or employee.hourly_rate if overtime else employee.hourly_rate
    minutes = int(summary.worked_minutes or 0)
    label = 'Overtime' if overtime else 'Daily salary'
    return f'{label}: {minutes // 60}h {minutes % 60}m @ rate {rate}'


@transaction.atomic
def post_transaction_for_day(employee: Employee, attendance_date) -> EmployeeTransaction | None:
    """Create or refresh the day's auto-posted daily-salary transaction.

    A transaction is only posted once the employee has actually checked out for
    that day. If the employee checked in but never checked out, nothing is
    posted (and no transaction is created). Manual transactions posted by an
    admin on the same day are never touched.
    """
    from attendance.models import DailyAttendance

    summary = DailyAttendance.objects.filter(
        employee=employee,
        attendance_date=attendance_date,
    ).first()

    amount = _amount_for_summary(summary, employee)
    if amount is None:
        return None

    existing = EmployeeTransaction.objects.filter(
        employee=employee,
        date=attendance_date,
        daily_salary=True,
    ).first()
    previous_amount = existing.amount if existing else 0

    if existing is not None:
        existing.amount = amount
        existing.enterprise = employee.enterprise
        existing.branch = employee.branch
        existing.department = employee.department
        existing.desc = _desc_for_summary(employee, summary)
        existing.save(update_fields=['amount', 'enterprise', 'branch', 'department', 'desc'])
        transaction_obj = existing
    else:
        transaction_obj = EmployeeTransaction.objects.create(
            employee=employee,
            amount=amount,
            date=attendance_date,
            daily_salary=True,
            enterprise=employee.enterprise,
            branch=employee.branch,
            department=employee.department,
            desc=_desc_for_summary(employee, summary),
        )

    delta = round(amount - previous_amount, 2)
    if delta:
        employee.due = round((employee.due or 0) + delta, 2)
        employee.save(update_fields=['due'])

    return transaction_obj


@transaction.atomic
def sync_transaction_for_day(employee: Employee, attendance_date) -> EmployeeTransaction | None:
    """Bring the auto-posted daily salary transaction in line with the day's attendance.

    Unlike ``post_transaction_for_day`` this also handles the day no longer
    qualifying (e.g. an admin deleted a wrong manual check-out): the
    auto-posted transaction is removed (which takes its amount back off the
    employee's due). Manual transactions are never touched.
    """
    from attendance.models import DailyAttendance

    if employee.salary_type != 'hourly' or not employee.hourly_rate:
        return None
    summary = DailyAttendance.objects.filter(employee=employee, attendance_date=attendance_date).first()
    if _amount_for_summary(summary, employee) is not None:
        return post_transaction_for_day(employee, attendance_date)

    existing = EmployeeTransaction.objects.filter(
        employee=employee, date=attendance_date, daily_salary=True,
    ).first()
    if existing is not None:
        # EmployeeTransaction.delete() takes the amount back off employee.due.
        existing.delete()
        employee.refresh_from_db(fields=['due'])
    return None


def maybe_reconcile_transaction(employee: Employee, attendance_date, *, is_checkout: bool) -> EmployeeTransaction | None:
    """Reconcile the day's transaction after an attendance event was recorded.

    - On a checkout event the transaction is created or refreshed.
    - On any other event the transaction is only refreshed if it already
      exists, so later break edits keep the posted amount accurate while a
      check-in without check-out never creates a transaction.
    """
    if employee.salary_type != 'hourly' or not employee.hourly_rate:
        return None

    if is_checkout:
        return post_transaction_for_day(employee, attendance_date)

    has_existing = EmployeeTransaction.objects.filter(
        employee=employee,
        date=attendance_date,
    ).exists()
    if has_existing:
        return post_transaction_for_day(employee, attendance_date)
    return None


def scheduled_shift_minutes(employee: Employee) -> int:
    """Scheduled shift length for a day (employee -> department -> 9:00-18:00)."""
    from datetime import datetime, time as _time

    from attendance.services import _get_employee_schedule

    arrival_time, departure_time = _get_employee_schedule(employee)
    arrival = datetime.combine(_date.today(), arrival_time or _time(hour=9, minute=0))
    departure = datetime.combine(_date.today(), departure_time or _time(hour=18, minute=0))
    minutes = int((departure - arrival).total_seconds() // 60)
    return minutes if minutes > 0 else 540


def paid_leave_daily_rate(employee: Employee) -> float | None:
    """Payable amount for one full paid-leave day for an hourly employee.

    Returns None when the employee is not paid hourly or has no rate (e.g.
    salaried staff), in which case no leave transaction is auto-posted.
    """
    if employee.salary_type != 'hourly' or not employee.hourly_rate:
        return None
    return round(scheduled_shift_minutes(employee) / 60 * employee.hourly_rate, 2)


@transaction.atomic
def post_paid_leave_transaction(request_obj) -> EmployeeTransaction | None:
    """Auto-post the paid-leave transaction when a paid leave is approved.

    Amount = leave days (working days, half = 0.5) x the employee's daily rate.
    A transaction is only posted once, per leave request; cancelling the leave
    later reverses it via ``reverse_paid_leave_transaction``.
    """
    from leave.models import LeaveRequest

    if request_obj.status != 'approved' or not request_obj.leave_type.is_paid:
        return None

    employee = request_obj.employee
    daily_rate = paid_leave_daily_rate(employee)
    if daily_rate is None:
        return None

    existing = EmployeeTransaction.objects.filter(leave_request_id=request_obj.id).first()
    if existing is not None:
        return existing

    amount = round(request_obj.days * daily_rate, 2)
    if amount <= 0:
        return None

    txn = EmployeeTransaction.objects.create(
        employee=employee,
        amount=amount,
        date=request_obj.start_date,
        daily_salary=False,
        enterprise=employee.enterprise,
        branch=employee.branch,
        department=employee.department,
        leave_request=request_obj,
        desc=f'Paid leave: {request_obj.leave_type.name} ({request_obj.days} day(s))',
    )
    employee.due = round((employee.due or 0) + amount, 2)
    employee.save(update_fields=['due'])
    return txn


@transaction.atomic
def reverse_paid_leave_transaction(request_obj) -> None:
    """Delete the auto-posted paid-leave transaction (restores employee due)."""
    txn = EmployeeTransaction.objects.filter(leave_request_id=request_obj.id).first()
    if txn is not None:
        txn.delete()


# ---------------------------------------------------------------------------
# Monthly salary posting (absence-deduction model)
# ---------------------------------------------------------------------------
# For each non-hourly employee with a monthly_salary, we compute the number of
# absent working days in the requested month, calculate the deduction, and post
# a single transaction today with the deduction (negative amount).
# Re-running for the same employee+month replaces the previous deduction.


def _month_bounds_ad(year: int, month: int) -> tuple[_date, _date]:
    """Return (first_day, last_day) in AD for an AD year/month."""
    import calendar as _calendar

    last_day = _calendar.monthrange(year, month)[1]
    return _date(year, month, 1), _date(year, month, last_day)


def _month_bounds_from_bs(bs_year: int, bs_month: int) -> tuple[_date, _date]:
    """Convert a BS year/month to AD month bounds."""
    from attendance.date_utils import get_nepali_month_days, bs_to_ad

    first_ad = bs_to_ad(bs_year, bs_month, 1)
    bs_days = get_nepali_month_days(bs_year, bs_month)
    last_ad = bs_to_ad(bs_year, bs_month, bs_days)
    return first_ad, last_ad


def _get_month_bounds(year: int, month: int, date_format: str = 'ad') -> tuple[_date, _date]:
    if date_format == 'bs':
        return _month_bounds_from_bs(year, month)
    return _month_bounds_ad(year, month)


def _month_label(year: int, month: int, date_format: str = 'ad') -> str:
    if date_format == 'bs':
        return f'{year}-{month:02d} BS'
    import calendar as _calendar

    return f'{_calendar.month_name[month]} {year}'


@transaction.atomic
def working_days_in_month(employee: Employee, year: int, month: int, date_format: str = 'ad') -> list[_date]:
    """Working days for the employee within the month (AD or BS)."""
    from datetime import timedelta

    from attendance.workcalendar import is_working_day

    start, end = _get_month_bounds(year, month, date_format)
    days = []
    day = start
    while day <= end:
        if is_working_day(employee, day):
            days.append(day)
        day += timedelta(days=1)
    return days


@transaction.atomic
def paid_leave_days_in_month(employee: Employee, year: int, month: int, date_format: str = 'ad') -> set[_date]:
    """Approved full-day PAID leave days within the month."""
    from datetime import timedelta as _timedelta

    from attendance.workcalendar import is_working_day
    from leave.models import LeaveRequest

    start, end = _get_month_bounds(year, month, date_format)
    requests = LeaveRequest.objects.filter(
        employee=employee,
        enterprise=employee.enterprise,
        status='approved',
        leave_type__is_paid=True,
        leave_duration='full',
        start_date__lte=end,
        end_date__gte=start,
    ).select_related('leave_type')

    paid_days: set[_date] = set()
    for req in requests:
        day = max(req.start_date, start)
        while day <= min(req.end_date, end):
            if is_working_day(employee, day):
                paid_days.add(day)
            day += _timedelta(days=1)
    return paid_days


def paid_half_leave_days_in_month(employee: Employee, year: int, month: int, date_format: str = 'ad') -> set[_date]:
    """Working days with approved half-day (first or second half) PAID leave."""
    from attendance.workcalendar import is_working_day
    from leave.models import LeaveRequest

    start, end = _get_month_bounds(year, month, date_format)
    days = LeaveRequest.objects.filter(
        employee=employee,
        enterprise=employee.enterprise,
        status='approved',
        leave_type__is_paid=True,
        leave_duration__in=('am', 'pm'),
        start_date__gte=start,
        start_date__lte=end,
    ).values_list('start_date', flat=True)
    return {day for day in days if is_working_day(employee, day)}


def present_days_in_month(employee: Employee, year: int, month: int, date_format: str = 'ad') -> set[_date]:
    """Working days the employee was present (check-in OR DailyAttendance.present=True).

    Only returns dates that are also working days so that clock-ins on
    dayoffs (weekends, holidays) don't inflate the present count.
    """
    from attendance.models import DailyAttendance

    start, end = _get_month_bounds(year, month, date_format)
    rows = DailyAttendance.objects.filter(
        employee=employee,
        attendance_date__gte=start,
        attendance_date__lte=end,
    ).filter(
        models.Q(first_check_in__isnull=False) | models.Q(present=True),
    ).values_list('attendance_date', flat=True)
    present_dates = set(rows)

    # Restrict to actual working days only.
    working = set(working_days_in_month(employee, year, month, date_format))
    return present_dates & working


def compute_monthly_salary(employee: Employee, year: int, month: int, date_format: str = 'ad') -> dict:
    """Work out one employee's salary for a month without writing anything.

    This is the single source of truth for the absence-deduction model: the
    preview endpoint shows it and ``post_monthly_absence_salary`` posts it.
    """
    monthly = float(employee.monthly_salary or 0)
    working = working_days_in_month(employee, year, month, date_format)
    working_count = len(working)
    if working_count <= 0 or not monthly:
        return {
            'deduction_method': employee.deduction_method,
            'monthly_salary': monthly,
            'working_days': working_count,
            'present_days': 0,
            'paid_leave_days': 0,
            'absent_days': 0,
            'upcoming_days': 0,
            'per_day_rate': 0.0,
            'deduction': 0.0,
            'net': monthly,
        }

    # Days that haven't happened yet can't be absences: only elapsed working
    # days are checked, so a mid-month run doesn't deduct the rest of the month.
    today = timezone.localdate()
    elapsed = [d for d in working if d <= today]
    upcoming = working_count - len(elapsed)

    present = present_days_in_month(employee, year, month, date_format)
    paid_leave = paid_leave_days_in_month(employee, year, month, date_format) - present

    if employee.deduction_method == Employee.DEDUCTION_HOURLY_RATE and _has_daytime_shift(employee):
        return _compute_hourly_rate_deduction(
            employee, year, month, date_format,
            monthly=monthly, working=working, elapsed=elapsed, upcoming=upcoming,
            present=present, paid_leave=paid_leave,
        )

    elapsed_set = set(elapsed)
    absent_count = max(0, len(elapsed) - len(present & elapsed_set) - len(paid_leave & elapsed_set))
    per_day = round(monthly / working_count, 2)
    deduction = round(absent_count * per_day, 2)
    return {
        'deduction_method': Employee.DEDUCTION_ABSENT_DAYS,
        'monthly_salary': monthly,
        'working_days': working_count,
        'present_days': len(present),
        'paid_leave_days': len(paid_leave),
        'absent_days': absent_count,
        'upcoming_days': upcoming,
        'per_day_rate': per_day,
        'absence_deduction': deduction,
        'deduction': deduction,
        'net': round(monthly - deduction, 2),
    }


def _has_daytime_shift(employee: Employee) -> bool:
    """Hourly-rate deduction needs departure after arrival (same day). An
    overnight shift can't be measured in hours, so it falls back to
    per-absent-day deduction."""
    from attendance.services import _get_employee_schedule

    arrival, departure = _get_employee_schedule(employee)
    return bool(arrival and departure and departure > arrival)


def _compute_hourly_rate_deduction(
    employee: Employee,
    year: int,
    month: int,
    date_format: str,
    *,
    monthly: float,
    working: list[_date],
    elapsed: list[_date],
    upcoming: int,
    present: set[_date],
    paid_leave: set[_date],
) -> dict:
    """Hourly-rate deduction for a salaried employee.

    basis   = entered working days (deduction_working_days) or, on auto, the
              working days in the month
    per day = salary / basis;  per hour = per day / shift hours, where the
              shift is arrival -> departure time
    For every elapsed working day:
      - paid full-day leave: nothing expected, no deduction
      - paid half-day leave: half the shift expected
      - absent: the expected time is deducted (a whole day = salary / basis)
      - present: shortfall = expected - (check-out - check-in), breaks ignored
        and staying late makes up for arriving late. Extra time on a day is
        never credited; the shortfalls are added up over the month
      - present but no check-out (or no check-in) on a past day: not deducted,
        reported in incomplete_days so an admin can fix the punches
    Grace: the month's accumulated short time up to the grace hours
    (deduction_grace_hours, default one day = the shift) is not deducted; only
    the time beyond it is charged at per hour. Grace covers short time only,
    not absences. Weekends, holidays and future days never deduct. The total
    deduction is capped at the monthly salary.
    """
    from attendance.models import DailyAttendance

    if (
        employee.deduction_working_days_mode == Employee.DEDUCTION_DAYS_MANUAL
        and employee.deduction_working_days
    ):
        basis = int(employee.deduction_working_days)
        basis_mode = Employee.DEDUCTION_DAYS_MANUAL
    else:
        basis = len(working)
        basis_mode = Employee.DEDUCTION_DAYS_AUTO

    shift_minutes = scheduled_shift_minutes(employee)
    per_day_exact = monthly / basis
    per_minute_exact = per_day_exact / shift_minutes

    start, end = _get_month_bounds(year, month, date_format)
    summaries = {
        summary.attendance_date: summary
        for summary in DailyAttendance.objects.filter(employee=employee, attendance_date__range=(start, end))
    }
    paid_half = paid_half_leave_days_in_month(employee, year, month, date_format)
    today = timezone.localdate()

    absent_units = 0.0  # whole days absent; 0.5 for an absent paid-half-leave day
    short_minutes = 0
    short_days = []
    incomplete_days = []
    for day in elapsed:
        if day in paid_leave:
            continue
        expected = shift_minutes / 2 if day in paid_half else shift_minutes
        if day not in present:
            absent_units += expected / shift_minutes
            continue
        summary = summaries.get(day)
        check_in = summary.first_check_in if summary else None
        check_out = summary.last_check_out if summary else None
        if not check_in or not check_out or check_out < check_in:
            if day < today:
                incomplete_days.append(day.isoformat())
            continue  # still at work today, or punches incomplete: no deduction
        span_minutes = int((check_out - check_in).total_seconds() // 60)
        shortfall = max(0, int(expected - span_minutes))
        if shortfall:
            short_minutes += shortfall
            short_days.append({'date': day.isoformat(), 'short_minutes': shortfall})

    if employee.deduction_grace_hours is None:
        grace_minutes = shift_minutes
        grace_mode = 'default'
    else:
        grace_minutes = int(round(float(employee.deduction_grace_hours) * 60))
        grace_mode = 'custom'
    charged_short_minutes = max(0, short_minutes - grace_minutes)

    absence_deduction = round(absent_units * per_day_exact, 2)
    shortfall_deduction = round(charged_short_minutes * per_minute_exact, 2)
    total = round(absence_deduction + shortfall_deduction, 2)
    capped = total > monthly
    deduction = round(min(total, monthly), 2)
    absent_days = int(absent_units) if float(absent_units).is_integer() else absent_units
    return {
        'deduction_method': Employee.DEDUCTION_HOURLY_RATE,
        'monthly_salary': monthly,
        'working_days': len(working),
        'present_days': len(present),
        'paid_leave_days': len(paid_leave),
        'paid_half_leave_days': len(paid_half),
        'absent_days': absent_days,
        'upcoming_days': upcoming,
        'working_days_basis': basis,
        'working_days_basis_mode': basis_mode,
        'shift_minutes': shift_minutes,
        'per_day_rate': round(per_day_exact, 2),
        'per_hour_rate': round(per_minute_exact * 60, 2),
        'absence_deduction': absence_deduction,
        'short_minutes': short_minutes,
        'short_days': short_days,
        'grace_minutes': grace_minutes,
        'grace_mode': grace_mode,
        'charged_short_minutes': charged_short_minutes,
        'shortfall_deduction': shortfall_deduction,
        'incomplete_days': incomplete_days,
        'capped': capped,
        'deduction': deduction,
        'net': round(monthly - deduction, 2),
    }


def deduction_description(label: str, calc: dict) -> str:
    """Ledger text for a month's deduction. Always starts with
    'Salary deduction for {label}' (used to find/undo a month's entries)."""
    def days_text(n):
        return f'{n:g} absent day{"" if n == 1 else "s"}'

    def hm(minutes):
        h, m = divmod(int(minutes), 60)
        return f'{h}h {m:02d}m'

    if calc.get('deduction_method') == Employee.DEDUCTION_HOURLY_RATE:
        parts = []
        if calc['absence_deduction']:
            parts.append(f'{days_text(calc["absent_days"])} × Rs. {calc["per_day_rate"]:,.2f}/day = Rs. {calc["absence_deduction"]:,.2f}')
        if calc['shortfall_deduction']:
            parts.append(
                f'{hm(calc["short_minutes"])} short − {hm(calc["grace_minutes"])} grace = '
                f'{hm(calc["charged_short_minutes"])} × Rs. {calc["per_hour_rate"]:,.2f}/hr = '
                f'Rs. {calc["shortfall_deduction"]:,.2f}'
            )
        elif calc['short_minutes']:
            parts.append(f'{hm(calc["short_minutes"])} short, within {hm(calc["grace_minutes"])} grace')
        basis = f'{calc["working_days_basis"]} working days, {calc["shift_minutes"] / 60:g}h shift'
        text = f'Salary deduction for {label}: ' + '; '.join(parts) + f' ({basis})'
        if calc.get('capped'):
            text += f'; capped at monthly salary Rs. {calc["monthly_salary"]:,.2f}'
        return text
    return (
        f'Salary deduction for {label}: '
        f'{days_text(calc["absent_days"])} × '
        f'Rs. {calc["per_day_rate"]:,.2f}/day = Rs. {calc["deduction"]:,.2f}'
    )


def _posted_month_txns(employee: Employee, label: str):
    """The salary + absence-deduction pair a monthly run posted for ``label``."""
    return EmployeeTransaction.objects.filter(
        employee=employee,
        monthly_salary=True,
    ).filter(
        models.Q(desc__startswith=f'Monthly salary: {label}')
        | models.Q(desc__startswith=f'Salary deduction for {label}')
    )


def _is_month_posted(employee: Employee, label: str) -> bool:
    return EmployeeTransaction.objects.filter(
        employee=employee,
        monthly_salary=True,
        desc__startswith=f'Monthly salary: {label}',
    ).exists()


def preview_monthly_payroll(
    enterprise,
    year: int,
    month: int,
    date_format: str = 'ad',
    branch_id=None,
    department_id=None,
) -> dict:
    """Dry run of the monthly pay run: per-employee breakdown, nothing saved.

    Salaried staff show the absence-deduction calculation. Hourly staff are
    paid per day from attendance, so their row shows what has already been
    posted for the month.
    """
    start, end = _get_month_bounds(year, month, date_format)
    label = _month_label(year, month, date_format)

    qs = Employee.objects.filter(enterprise=enterprise).select_related('branch', 'department').order_by('name')
    if branch_id:
        qs = qs.filter(branch_id=branch_id)
    if department_id:
        qs = qs.filter(department_id=department_id)

    rows = []
    for emp in qs:
        base = {
            'employee_id': emp.id,
            'employee_name': emp.name,
            'employee_code': emp.employee_code,
            'branch': emp.branch.name if emp.branch else None,
            'department': emp.department.name if emp.department else None,
            'salary_type': emp.salary_type,
            'due': float(emp.due or 0),
        }
        if emp.salary_type == 'hourly':
            earned = EmployeeTransaction.objects.filter(
                employee=emp,
                monthly_salary=False,
                date__gte=start,
                date__lte=end,
                amount__gt=0,
            ).aggregate(total=models.Sum('amount'))['total'] or 0.0
            rows.append({
                **base,
                'hourly_rate': emp.hourly_rate,
                'overtime_rate': emp.overtime_rate,
                'working_days': len(working_days_in_month(emp, year, month, date_format)),
                'present_days': len(present_days_in_month(emp, year, month, date_format)),
                'earned': round(float(earned), 2),
                'net': round(float(earned), 2),
                'status': 'auto',
            })
            continue

        calc = compute_monthly_salary(emp, year, month, date_format)
        rows.append({
            **base,
            **calc,
            'status': 'missing_salary' if not emp.monthly_salary else (
                'posted' if _is_month_posted(emp, label) else 'ready'
            ),
        })

    salaried = [r for r in rows if r['salary_type'] != 'hourly' and r['status'] != 'missing_salary']
    return {
        'year': year,
        'month': month,
        'date_format': date_format,
        'label': label,
        'period_start': start.isoformat(),
        'period_end': end.isoformat(),
        'totals': {
            'gross': round(sum(r['monthly_salary'] for r in salaried), 2),
            'deductions': round(sum(r['deduction'] for r in salaried), 2),
            'net': round(sum(r['net'] for r in salaried), 2),
            'hourly_earned': round(sum(r['earned'] for r in rows if r['salary_type'] == 'hourly'), 2),
            'posted': sum(1 for r in rows if r['status'] == 'posted'),
            'ready': sum(1 for r in rows if r['status'] == 'ready'),
            'missing_salary': sum(1 for r in rows if r['status'] == 'missing_salary'),
            'employees': len(rows),
        },
        'rows': rows,
    }


@transaction.atomic
def post_monthly_absence_salary(
    employee: Employee,
    year: int,
    month: int,
    date_format: str = 'ad',
    post_date: _date | None = None,
) -> dict:
    """Post the monthly salary and absence deduction for the given month.

    Two transactions are posted today:
      1. Positive  = full monthly_salary (salary accrual)
      2. Negative  = absent_days × per_day_rate (deduction, if any)

    Paid full-day leaves count as present (no deduction for them).
    Re-runnable: previous salary+deduction pair for the month is replaced.
    ``post_date`` dates the new pair (defaults to today); automatic re-syncs
    pass the original posting date so the statement entries don't move.
    """
    label = _month_label(year, month, date_format)
    salary_txn_desc = f'Monthly salary: {label}'
    if post_date is None:
        # A re-post keeps the date of the original posting so the person's
        # statement doesn't reshuffle; a first posting is dated today.
        post_date = (
            _posted_month_txns(employee, label)
            .filter(desc__startswith=salary_txn_desc)
            .values_list('date', flat=True)
            .first()
        )
    today = post_date or _date.today()

    result = {
        'employee_id': employee.id,
        'employee_name': employee.name,
        'salary_type': employee.salary_type,
        'monthly_salary': employee.monthly_salary,
        'salary_amount': 0.0,
        'deduction_amount': 0.0,
        'absent_days': 0,
        'working_days': 0,
        'per_day_rate': 0.0,
        'salary_desc': '',
        'deduction_desc': '',
        'replaced': False,
    }

    if employee.salary_type == 'hourly' or not employee.monthly_salary:
        return result

    # --- clean up previous pair for this month ---
    old_txns = _posted_month_txns(employee, label)
    if old_txns.exists():
        for txn in old_txns:
            txn.delete()
        result['replaced'] = True
        # EmployeeTransaction.delete() restores due in the DB; re-sync so the
        # net below starts from the restored baseline.
        employee.refresh_from_db()

    # --- transaction 1: salary accrual (positive) ---
    salary_txn = EmployeeTransaction.objects.create(
        employee=employee,
        amount=employee.monthly_salary,
        date=today,
        monthly_salary=True,
        enterprise=employee.enterprise,
        branch=employee.branch,
        department=employee.department,
        desc=salary_txn_desc,
    )
    result['salary_amount'] = employee.monthly_salary
    result['salary_desc'] = salary_txn_desc

    # --- transaction 2: absence deduction (negative, if any) ---
    calc = compute_monthly_salary(employee, year, month, date_format)
    working_count = calc['working_days']

    net_due = employee.monthly_salary
    if working_count <= 0:
        employee.due = round((employee.due or 0) + net_due, 2)
        employee.save(update_fields=['due'])
        return result

    absent_count = calc['absent_days']
    per_day = calc['per_day_rate']
    deduction = calc['deduction']

    result['working_days'] = working_count
    result['absent_days'] = absent_count
    result['per_day_rate'] = per_day

    if deduction > 0:
        deduction_desc = deduction_description(label, calc)
        EmployeeTransaction.objects.create(
            employee=employee,
            amount=-deduction,
            date=today,
            monthly_salary=True,
            enterprise=employee.enterprise,
            branch=employee.branch,
            department=employee.department,
            desc=deduction_desc,
        )
        net_due -= deduction
        result['deduction_amount'] = -deduction
        result['deduction_desc'] = deduction_desc

    employee.due = round((employee.due or 0) + net_due, 2)
    employee.save(update_fields=['due'])

    return result


@transaction.atomic
def unpost_monthly_salary(employee: Employee, year: int, month: int, date_format: str = 'ad') -> dict:
    """Undo a monthly run for one employee: delete that month's salary and
    deduction entries. EmployeeTransaction.delete() takes each amount back off
    the employee's due, so the balance returns to what it was before posting."""
    label = _month_label(year, month, date_format)
    txns = list(_posted_month_txns(employee, label))
    net = round(sum(float(txn.amount or 0) for txn in txns), 2)
    for txn in txns:
        txn.delete()
    return {
        'employee_id': employee.id,
        'employee_name': employee.name,
        'removed_transactions': len(txns),
        'reversed_amount': net,
    }


@transaction.atomic
def unpost_monthly_salary_for_enterprise(
    enterprise,
    year: int,
    month: int,
    date_format: str = 'ad',
    employee_id=None,
    branch_id=None,
    department_id=None,
) -> dict:
    """Undo a monthly run for every employee (or one, or one branch/department)
    in the enterprise. Only the selected people are touched."""
    label = _month_label(year, month, date_format)
    employee_ids = (
        EmployeeTransaction.objects.filter(employee__enterprise=enterprise, monthly_salary=True)
        .filter(
            models.Q(desc__startswith=f'Monthly salary: {label}')
            | models.Q(desc__startswith=f'Salary deduction for {label}')
        )
        .values_list('employee_id', flat=True)
        .distinct()
    )
    employees = Employee.objects.filter(id__in=list(employee_ids), enterprise=enterprise)
    if employee_id is not None:
        employees = employees.filter(id=employee_id)
    if branch_id:
        employees = employees.filter(branch_id=branch_id)
    if department_id:
        employees = employees.filter(department_id=department_id)
    results = [unpost_monthly_salary(employee, year, month, date_format) for employee in employees]
    return {
        'label': label,
        'unposted_employees': len(results),
        'removed_transactions': sum(r['removed_transactions'] for r in results),
        'reversed_amount': round(sum(r['reversed_amount'] for r in results), 2),
        'results': results,
    }


@transaction.atomic
def post_monthly_absence_salary_for_enterprise(
    enterprise,
    year: int,
    month: int,
    date_format: str = 'ad',
    employee_id=None,
    branch_id=None,
    department_id=None,
    only_unposted: bool = False,
) -> dict:
    """Post monthly salary + absence deductions for eligible employees.

    Narrow it with employee_id / branch_id / department_id. With
    only_unposted, employees whose month is already posted are skipped, so
    their entries aren't replaced."""
    qs = Employee.objects.filter(
        enterprise=enterprise,
        salary_type__in=['fixed_monthly', 'daily_by_presence'],
    )
    if employee_id is not None:
        qs = qs.filter(id=employee_id)
    if branch_id:
        qs = qs.filter(branch_id=branch_id)
    if department_id:
        qs = qs.filter(department_id=department_id)

    label = _month_label(year, month, date_format)
    results = []
    skipped_posted = 0
    for emp in qs:
        if not emp.monthly_salary:
            continue
        if only_unposted and _is_month_posted(emp, label):
            skipped_posted += 1
            continue
        results.append(post_monthly_absence_salary(emp, year, month, date_format))

    total_deduction = round(sum(abs(r['deduction_amount']) for r in results), 2)
    return {
        'year': year,
        'month': month,
        'date_format': date_format,
        'enterprise_id': enterprise.id,
        'processed_employees': len(results),
        'skipped_already_posted': skipped_posted,
        'total_deduction': total_deduction,
        'results': results,
    }



def holiday_affected_dates(holiday, enterprise) -> set[_date]:
    """Concrete AD dates a holiday covers. Yearly holidays repeat on the same
    AD month/day, so every year that has posted transactions is included."""
    if not getattr(holiday, 'repeats_yearly', False):
        return {holiday.date}
    first = (
        EmployeeTransaction.objects.filter(employee__enterprise=enterprise)
        .order_by('date')
        .values_list('date', flat=True)
        .first()
    )
    start_year = min(first.year if first else holiday.date.year, holiday.date.year)
    dates = set()
    for year in range(start_year, timezone.localdate().year + 2):
        try:
            dates.add(_date(year, holiday.date.month, holiday.date.day))
        except ValueError:  # 29 Feb in a non-leap year
            continue
    return dates


@transaction.atomic
def resync_posted_pay_for_dates(enterprise, dates) -> dict:
    """Re-post already-posted pay that depends on whether ``dates`` are working days.

    Called after a holiday is added, edited or removed, so staff statements
    match the live payroll calculation without a manual re-post:
    - hourly staff: each auto-posted daily salary transaction on those dates
      is recomputed (holiday work is paid at the overtime rate);
    - salaried staff: every month already posted that contains one of those
      dates is re-posted (working-day count, per-day rate and absences change),
      keeping the original posting date.
    Months that were never posted are left alone; the payroll preview already
    reflects the change.
    """
    from attendance.date_utils import ad_to_bs

    dates = sorted(set(dates))
    result = {'daily_updated': 0, 'months_reposted': 0}
    if not dates:
        return result

    daily = (
        EmployeeTransaction.objects.filter(employee__enterprise=enterprise, daily_salary=True, date__in=dates)
        .select_related('employee')
    )
    for employee_id, day in {(txn.employee_id, txn.date) for txn in daily}:
        employee = Employee.objects.get(id=employee_id)
        sync_transaction_for_day(employee, day)
        result['daily_updated'] += 1

    months = set()
    for day in dates:
        months.add((day.year, day.month, 'ad'))
        bs_year, bs_month, _ = ad_to_bs(day)
        months.add((bs_year, bs_month, 'bs'))

    for year, month, date_format in sorted(months):
        label = _month_label(year, month, date_format)
        posted = (
            EmployeeTransaction.objects.filter(
                employee__enterprise=enterprise,
                monthly_salary=True,
                desc__startswith=f'Monthly salary: {label}',
            )
            .order_by('employee_id', 'date')
        )
        first_post = {}
        for txn in posted:
            first_post.setdefault(txn.employee_id, txn.date)
        for employee_id, posted_on in first_post.items():
            employee = Employee.objects.get(id=employee_id)
            post_monthly_absence_salary(employee, year, month, date_format, post_date=posted_on)
            result['months_reposted'] += 1
    return result
