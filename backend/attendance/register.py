"""Monthly attendance register: one row per employee per day.

Feeds two exports in the frontend:
- the per-employee "Monthly Attendance Report" (planned vs actual times,
  OT, late/early, remark), and
- the "Monthly Attendance Statistic" grid (employees x days, P/A/W/leave/holiday).

Everything is loaded in a handful of queries for the whole range, so it is
safe to run for every employee in an enterprise for a month.
"""
from __future__ import annotations

from datetime import date, datetime, timedelta

from django.utils import timezone

from .date_utils import ad_to_bs, format_bs_date
from .models import AttendanceEvent, DailyAttendance
from .services import _get_employee_schedule

# Day status codes (also used as the grid cell text).
PRESENT = 'P'
ABSENT = 'A'
WEEKEND = 'W'
HOLIDAY = 'H'
LEAVE = 'L'
HALF_LEAVE = 'HL'


def _bs(day: date) -> str | None:
    try:
        y, m, d = ad_to_bs(day)
        return format_bs_date(y, m, d)
    except Exception:
        return None


def _hm(value: datetime | None) -> str | None:
    return timezone.localtime(value).strftime('%H:%M') if value else None


def _minutes_between(later: datetime, earlier: datetime) -> int:
    return max(int((later - earlier).total_seconds() // 60), 0)


def build_attendance_register(enterprise, start: date, end: date, employees) -> dict:
    from leave.services import leave_markers_for_range

    from .workcalendar import get_working_days_for, holiday_between

    employees = list(
        employees.select_related('department', 'department__enterprise', 'branch', 'enterprise')
        .order_by('department__name', 'name', 'employee_code')
    )
    employee_ids = [employee.id for employee in employees]
    today = timezone.localdate()
    tz = timezone.get_current_timezone()

    days: list[date] = []
    cursor = start
    while cursor <= end:
        days.append(cursor)
        cursor += timedelta(days=1)

    holidays = {h['date']: h['name'] for h in holiday_between(enterprise, start, end)}
    leave_markers = leave_markers_for_range(enterprise, start, end)

    summaries = {
        (summary.employee_id, summary.attendance_date): summary
        for summary in DailyAttendance.objects.filter(
            employee_id__in=employee_ids, attendance_date__range=(start, end)
        )
    }

    # Breaks and "was this day entered manually" come from the raw events.
    breaks: dict[tuple[int, date], dict] = {}
    manual_days: set[tuple[int, date]] = set()
    for event in AttendanceEvent.objects.filter(
        employee_id__in=employee_ids, event_time__date__range=(start, end)
    ).order_by('event_time', 'id').only('employee_id', 'event_type', 'event_time', 'source'):
        key = (event.employee_id, timezone.localtime(event.event_time).date())
        if event.source == 'manual':
            manual_days.add(key)
        slot = breaks.setdefault(key, {'out': None, 'in': None})
        if event.event_type == AttendanceEvent.BREAK_OUT and slot['out'] is None:
            slot['out'] = event.event_time
        elif event.event_type == AttendanceEvent.BREAK_IN:
            slot['in'] = event.event_time

    rows = []
    for employee in employees:
        working_weekdays = set(get_working_days_for(employee))
        arrival, departure = _get_employee_schedule(employee)
        emp_leave = leave_markers.get(employee.id, {})
        totals = {
            'present': 0, 'absent': 0, 'weekend': 0, 'holiday': 0, 'leave': 0,
            'planned_minutes': 0, 'worked_minutes': 0, 'ot_minutes': 0,
            'late_count': 0, 'late_in_minutes': 0, 'early_out_minutes': 0,
        }
        day_rows = []
        for day in days:
            holiday_name = holidays.get(day)
            is_working = day.weekday() in working_weekdays and holiday_name is None
            leave = emp_leave.get(day)
            summary = summaries.get((employee.id, day))
            present = bool(summary and summary.present)
            future = day > today

            planned_in = timezone.make_aware(datetime.combine(day, arrival), tz)
            planned_out = timezone.make_aware(datetime.combine(day, departure), tz)
            planned_minutes = _minutes_between(planned_out, planned_in) if is_working else 0
            if is_working and leave == 'full':
                planned_minutes = 0
            elif is_working and leave in ('am', 'pm'):
                planned_minutes //= 2

            check_in = summary.first_check_in if present else None
            check_out = summary.last_check_out if present else None
            worked = int(summary.worked_minutes or 0) if present else 0
            day_breaks = breaks.get((employee.id, day), {})

            late_in = early_in = late_out = early_out = 0
            if is_working and check_in:
                if check_in > planned_in:
                    late_in = _minutes_between(check_in, planned_in)
                else:
                    early_in = _minutes_between(planned_in, check_in)
            if is_working and check_out:
                if check_out < planned_out:
                    early_out = _minutes_between(planned_out, check_out)
                else:
                    late_out = _minutes_between(check_out, planned_out)
            ot = max(worked - planned_minutes, 0) if present and check_out else 0

            if present:
                status = PRESENT
                remark = 'Present'
                if not is_working:
                    remark = f'Present ({holiday_name})' if holiday_name else 'Present (off day)'
                if leave in ('am', 'pm'):
                    remark += f' · Half leave ({leave.upper()})'
                if check_in and not check_out and day < today:
                    remark += ' · No check-out'
            elif holiday_name:
                status, remark = HOLIDAY, holiday_name
            elif not is_working:
                status, remark = WEEKEND, 'Weekend'
            elif leave == 'full':
                status, remark = LEAVE, 'Leave'
            elif leave in ('am', 'pm'):
                status, remark = HALF_LEAVE, f'Half leave ({leave.upper()})'
            elif future:
                status, remark = '', ''
            else:
                status, remark = ABSENT, 'Absent'
            if (employee.id, day) in manual_days:
                remark += ' (manual)'

            if status == PRESENT:
                totals['present'] += 1
            elif status == ABSENT:
                totals['absent'] += 1
            elif status == WEEKEND:
                totals['weekend'] += 1
            elif status == HOLIDAY:
                totals['holiday'] += 1
            elif status == LEAVE:
                totals['leave'] += 1
            elif status == HALF_LEAVE:
                totals['leave'] += 0.5
                totals['absent'] += 0.5
            if status == PRESENT and leave in ('am', 'pm'):
                totals['leave'] += 0.5
            if not future:
                totals['planned_minutes'] += planned_minutes
            totals['worked_minutes'] += worked
            totals['ot_minutes'] += ot
            totals['late_in_minutes'] += late_in
            totals['early_out_minutes'] += early_out
            if late_in:
                totals['late_count'] += 1

            day_rows.append({
                'date_ad': str(day),
                'date_bs': _bs(day),
                'status': status,
                'remark': remark,
                'is_working_day': is_working,
                'holiday': holiday_name,
                'leave': leave,
                'planned_in': arrival.strftime('%H:%M') if is_working else None,
                'planned_out': departure.strftime('%H:%M') if is_working else None,
                'planned_minutes': planned_minutes,
                'check_in': _hm(check_in),
                'check_out': _hm(check_out),
                'break_out': _hm(day_breaks.get('out')),
                'break_in': _hm(day_breaks.get('in')),
                'worked_minutes': worked,
                'ot_minutes': ot,
                'late_in_minutes': late_in,
                'late_out_minutes': late_out,
                'early_in_minutes': early_in,
                'early_out_minutes': early_out,
            })

        rows.append({
            'employee': {
                'id': employee.id,
                'name': employee.name,
                'employee_code': employee.employee_code,
                'department': employee.department.name if employee.department else None,
                'branch': employee.branch.name if employee.branch else None,
            },
            'days': day_rows,
            'totals': totals,
        })

    return {
        'enterprise': {'id': enterprise.id, 'name': enterprise.name},
        'start_date': str(start),
        'end_date': str(end),
        'start_date_bs': _bs(start),
        'end_date_bs': _bs(end),
        'generated_at': timezone.localtime().isoformat(),
        'days': [
            {'date_ad': str(day), 'date_bs': _bs(day), 'weekday': day.strftime('%a')}
            for day in days
        ],
        'employees': rows,
    }
