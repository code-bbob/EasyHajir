"""Working-day / holiday calendar helpers.

A working day for an employee is decided by two rules that combine:

    is_working_day(employee, date) =
        weekday(date) in department/enterprise working_days
        AND date is not a holiday for the employee's enterprise

Weekday lists use Python's convention (Mon=0 ... Sun=6). The default is
the Nepali standard Sun-Fri working week with Saturday (5) off.
"""
from __future__ import annotations

from datetime import date as _date

from django.db.models import Q

from .models import Holiday

DEFAULT_WORKING_DAYS = [0, 1, 2, 3, 4, 6]  # Sun-Fri, Saturday (5) off


def get_enterprise_working_days(enterprise):
    """Return the company-wide working weekday list."""
    value = getattr(enterprise, 'working_days', None)
    if not value:
        return list(DEFAULT_WORKING_DAYS)
    return list(value)


def get_department_working_days(department):
    """Return a department's working weekdays, falling back to the enterprise default."""
    enterprise_working_days = None
    if department is not None:
        enterprise_working_days = get_enterprise_working_days(department.enterprise)
        value = getattr(department, 'working_days', None)
        if value:
            return list(value)
    if enterprise_working_days is None:
        return list(DEFAULT_WORKING_DAYS)
    return enterprise_working_days


def get_working_days_for(employee):
    """Return the working weekday list that applies to an employee."""
    department = getattr(employee, 'department', None)
    if department is not None:
        return get_department_working_days(department)
    enterprise = getattr(employee, 'enterprise', None)
    if enterprise is not None:
        return get_enterprise_working_days(enterprise)
    return list(DEFAULT_WORKING_DAYS)


def holiday_for(enterprise, day) -> Holiday | None:
    """Return the holiday applying on ``day`` for the enterprise, if any.

    Recurring (yearly) holidays match any date with the same month/day.
    """
    if enterprise is None:
        return None
    recurring = list(
        Holiday.objects.filter(
            enterprise=enterprise,
            repeats_yearly=True,
        ).values_list('id', flat=True)
    )
    query = Holiday.objects.filter(enterprise=enterprise)
    if recurring:
        query = query.filter(
            Q(repeats_yearly=False, date=day)
            | Q(repeats_yearly=True, date__month=day.month, date__day=day.day)
        )
    else:
        query = query.filter(repeats_yearly=False, date=day)
    return query.first()


def is_working_day(employee, day) -> bool:
    """Return True when ``day`` is a working day for the employee."""
    if day.weekday() not in get_working_days_for(employee):
        return False
    enterprise = getattr(employee, 'enterprise', None)
    if enterprise is not None and holiday_for(enterprise, day) is not None:
        return False
    return True


def is_working_day_for_enterprise(enterprise, day) -> bool:
    """Return True when ``day`` is a working day using the company-wide rule."""
    if day.weekday() not in get_enterprise_working_days(enterprise):
        return False
    if holiday_for(enterprise, day) is not None:
        return False
    return True


def holiday_between(enterprise, start, end) -> list[dict]:
    """Return holiday dicts for the enterprise within [start, end] (inclusive).

    Recurring yearly holidays are expanded for each year in the range.
    """
    if enterprise is None:
        return []
    holidays = list(
        Holiday.objects.filter(
            enterprise=enterprise,
        )
    )
    results = []
    for holiday in holidays:
        if holiday.repeats_yearly:
            year = start.year
            while year <= end.year:
                try:
                    candidate = _date(year, holiday.date.month, holiday.date.day)
                except ValueError:
                    year += 1
                    continue
                if start <= candidate <= end:
                    results.append({'id': holiday.id, 'name': holiday.name, 'date': candidate})
                year += 1
        else:
            if start <= holiday.date <= end:
                results.append({'id': holiday.id, 'name': holiday.name, 'date': holiday.date})
    results.sort(key=lambda item: item['date'])
    return results
