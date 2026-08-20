"""Leave domain logic: date parsing, working-day counting, balance, approval.

Only working days count against the leave balance (weekends and holidays are
free). Half-day requests (am/pm) consume 0.5 days and must cover a single day.
Leave balance year is the AD calendar year of the leave start date.
"""
from __future__ import annotations

from datetime import date, timedelta

from django.db import transaction as db_transaction
from django.utils import timezone

from attendance.workcalendar import is_working_day


class LeaveError(Exception):
    """Raised for any domain-rule violation in the leave flow."""


def parse_leave_date(value) -> date | None:
    """Accept 'YYYY-MM-DD' as AD or BS (year > 2060 is treated as BS)."""
    if not value:
        return None
    value = str(value).strip()
    try:
        from attendance.date_utils import bs_to_ad, parse_nepali_date_string

        y, m, d = parse_nepali_date_string(value)
        if y > 2060:
            return bs_to_ad(y, m, d)
        return date(y, m, d)
    except (TypeError, ValueError):
        try:
            from datetime import datetime

            return datetime.strptime(value, '%Y-%m-%d').date()
        except ValueError:
            return None


def working_days_in_range(employee, start: date, end: date) -> list[date]:
    """Return the working days (weekdays minus holidays) in [start, end]."""
    days = []
    day = start
    while day <= end:
        if is_working_day(employee, day):
            days.append(day)
        day += timedelta(days=1)
    return days


def compute_leave_days(employee, start: date, end: date, leave_duration: str) -> float:
    """Number of balance days consumed by a request.

    Half days (am/pm) consume 0.5 for a single day. Full days consume one per
    working day in the range; weekends and holidays are free.
    """
    if leave_duration in ('am', 'pm'):
        return 0.5
    return float(len(working_days_in_range(employee, start, end)))


def balance_year_for(start_date: date) -> int:
    return start_date.year


def get_or_create_balance(employee, leave_type, year: int) -> 'LeaveBalance':
    """Return the LeaveBalance, initialising allocation from the type default."""
    from .models import LeaveBalance

    balance, _ = LeaveBalance.objects.get_or_create(
        employee=employee,
        leave_type=leave_type,
        year=year,
        defaults={'enterprise_id': employee.enterprise_id, 'allocated_days': leave_type.default_days},
    )
    return balance


def available_days(employee, leave_type, year: int) -> float:
    return get_or_create_balance(employee, leave_type, year).available_days


def overlapping_request(employee, start: date, end: date, exclude_id=None):
    """Return an active (pending/approved) request that overlaps [start, end]."""
    from django.db.models import Q

    from .models import LeaveRequest

    qs = LeaveRequest.objects.filter(
        employee=employee,
        status__in=['pending', 'approved'],
    )
    if exclude_id:
        qs = qs.exclude(id=exclude_id)
    return (
        qs.filter(Q(start_date__lte=end) & Q(end_date__gte=start))
        .select_related('leave_type')
        .first()
    )


def _recompute_days(request) -> float:
    if request.leave_duration in ('am', 'pm'):
        return 0.5
    return float(len(working_days_in_range(request.employee, request.start_date, request.end_date)))


@db_transaction.atomic
def approve_leave_request(request, approver) -> 'LeaveRequest':
    """Approve a request: recompute working-day count and deduct the balance.

    The approval is rejected if the remaining balance is insufficient.
    """
    from .models import LeaveRequest

    if request.status != 'pending':
        raise LeaveError(f'Only pending requests can be approved (currently {request.status}).')

    days = _recompute_days(request)
    if days <= 0:
        raise LeaveError('Request covers no working days; nothing to approve.')

    year = balance_year_for(request.start_date)
    balance = get_or_create_balance(request.employee, request.leave_type, year)
    if days > balance.available_days:
        raise LeaveError(
            f'Insufficient balance: {days} day(s) requested, only '
            f'{balance.available_days} available for {request.leave_type.name} in {year}.'
        )

    balance.used_days = balance.used_days + days
    balance.save(update_fields=['used_days', 'updated_at'])

    request.days = days
    request.status = LeaveRequest.STATUS_CHOICES[1][0]
    request.approved_by = approver
    request.approved_at = timezone.now()
    request.save(update_fields=['days', 'status', 'approved_by', 'approved_at', 'updated_at'])

    # Paid leave auto-posts the leave-pay transaction (amount = days x daily rate).
    if request.leave_type.is_paid:
        from transaction.services import post_paid_leave_transaction

        post_paid_leave_transaction(request)

    return request


@db_transaction.atomic
def reject_leave_request(request, approver, reason: str = '') -> 'LeaveRequest':
    from .models import LeaveRequest

    if request.status != 'pending':
        raise LeaveError(f'Only pending requests can be rejected (currently {request.status}).')
    request.status = LeaveRequest.STATUS_CHOICES[2][0]
    request.approved_by = approver
    request.approved_at = timezone.now()
    request.rejected_reason = reason or ''
    request.save(update_fields=['status', 'approved_by', 'approved_at', 'rejected_reason', 'updated_at'])
    return request


def leave_markers_for_range(enterprise, start: date, end: date) -> dict:
    """Map employee_id -> {date(AD): 'full'|'am'|'pm'} for approved leave in range."""
    from django.db.models import Q

    from .models import LeaveRequest

    requests = (
        LeaveRequest.objects.filter(
            enterprise=enterprise,
            status='approved',
        )
        .filter(Q(start_date__lte=end) & Q(end_date__gte=start))
        .only('id', 'employee_id', 'leave_duration', 'start_date', 'end_date')
    )
    markers: dict = {}
    for req in requests:
        if req.leave_duration in ('am', 'pm'):
            if start <= req.start_date <= end:
                markers.setdefault(req.employee_id, {})[req.start_date] = req.leave_duration
        else:
            day = req.start_date
            while day <= req.end_date:
                if start <= day <= end:
                    markers.setdefault(req.employee_id, {})[day] = 'full'
                day += timedelta(days=1)
    return markers


@db_transaction.atomic
def cancel_leave_request(request) -> 'LeaveRequest':
    """Cancel a request. An approved cancellation refunds the used balance."""
    from .models import LeaveRequest

    if request.status == 'cancelled':
        return request
    if request.status == 'approved':
        year = balance_year_for(request.start_date)
        balance = get_or_create_balance(request.employee, request.leave_type, year)
        balance.used_days = max(0.0, balance.used_days - request.days)
        balance.save(update_fields=['used_days', 'updated_at'])
        # Paid leave: reverse the auto-posted leave-pay transaction.
        from transaction.services import reverse_paid_leave_transaction

        reverse_paid_leave_transaction(request)
        request.days = 0
    request.status = LeaveRequest.STATUS_CHOICES[3][0]
    request.save(update_fields=['days', 'status', 'updated_at'])
    return request
