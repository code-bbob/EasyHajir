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


@transaction.atomic
def post_monthly_absence_salary(
    employee: Employee,
    year: int,
    month: int,
    date_format: str = 'ad',
) -> dict:
    """Post the monthly salary and absence deduction for the given month.

    Two transactions are posted today:
      1. Positive  = full monthly_salary (salary accrual)
      2. Negative  = absent_days × per_day_rate (deduction, if any)

    Paid full-day leaves count as present (no deduction for them).
    Re-runnable: previous salary+deduction pair for the month is replaced.
    """
    today = _date.today()
    label = _month_label(year, month, date_format)
    salary_txn_desc = f'Monthly salary: {label}'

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
    old_txns = EmployeeTransaction.objects.filter(
        employee=employee,
        monthly_salary=True,
        desc__startswith=f'Monthly salary: {label}',
    ) | EmployeeTransaction.objects.filter(
        employee=employee,
        monthly_salary=True,
        desc__startswith=f'Salary deduction for {label}',
    )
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
    working = working_days_in_month(employee, year, month, date_format)
    working_count = len(working)

    net_due = employee.monthly_salary
    if working_count <= 0:
        employee.due = round((employee.due or 0) + net_due, 2)
        employee.save(update_fields=['due'])
        return result

    present = present_days_in_month(employee, year, month, date_format)
    paid_leave = paid_leave_days_in_month(employee, year, month, date_format)
    absent_count = max(0, working_count - len(present) - len(paid_leave))

    per_day = round(employee.monthly_salary / working_count, 2)
    deduction = round(absent_count * per_day, 2)

    result['working_days'] = working_count
    result['absent_days'] = absent_count
    result['per_day_rate'] = per_day

    if deduction > 0:
        deduction_desc = (
            f'Salary deduction for {label}: '
            f'{absent_count} absent day{"s" if absent_count != 1 else ""} × '
            f'Rs. {per_day:,.2f}/day = Rs. {deduction:,.2f}'
        )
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
def post_monthly_absence_salary_for_enterprise(
    enterprise,
    year: int,
    month: int,
    date_format: str = 'ad',
    employee_id=None,
) -> dict:
    """Post monthly salary + absence deductions for all eligible employees."""
    qs = Employee.objects.filter(
        enterprise=enterprise,
        salary_type__in=['fixed_monthly', 'daily_by_presence'],
    )
    if employee_id is not None:
        qs = qs.filter(id=employee_id)

    results = []
    for emp in qs:
        if not emp.monthly_salary:
            continue
        results.append(post_monthly_absence_salary(emp, year, month, date_format))

    total_deduction = round(sum(abs(r['deduction_amount']) for r in results), 2)
    return {
        'year': year,
        'month': month,
        'date_format': date_format,
        'enterprise_id': enterprise.id,
        'processed_employees': len(results),
        'total_deduction': total_deduction,
        'results': results,
    }

