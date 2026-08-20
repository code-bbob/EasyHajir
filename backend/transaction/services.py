from __future__ import annotations

from datetime import date as _date

from django.db import transaction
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
    if not employee.is_hourly or not employee.hourly_rate:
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
    if not employee.is_hourly or not employee.hourly_rate:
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
    if not employee.is_hourly or not employee.hourly_rate:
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
