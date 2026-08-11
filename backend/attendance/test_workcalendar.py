from datetime import date

from django.test import TestCase

from enterprise.models import Employee, Enterprise, Branch, Department

from .models import Holiday
from .workcalendar import (
    get_department_working_days,
    get_enterprise_working_days,
    holiday_between,
    holiday_for,
    is_working_day,
    is_working_day_for_enterprise,
)


class WorkCalendarTests(TestCase):
    def setUp(self):
        self.enterprise = Enterprise.objects.create(name='Test Enterprise')
        self.branch = Branch.objects.create(enterprise=self.enterprise, name='Main')
        self.department = Department.objects.create(
            enterprise=self.enterprise,
            branch=self.branch,
            name='Engineering',
        )
        self.employee = Employee.objects.create(
            employee_code='EMP001',
            name='Alice',
            enterprise=self.enterprise,
            branch=self.branch,
            department=self.department,
        )
        # 2026-05-06 is a Wednesday (weekday 2)
        self.wednesday = date(2026, 5, 6)
        # 2026-05-09 is a Saturday (weekday 5)
        self.saturday = date(2026, 5, 9)

    def test_default_working_days_are_sun_fri(self):
        self.assertEqual(get_enterprise_working_days(self.enterprise), [0, 1, 2, 3, 4, 6])
        self.assertTrue(is_working_day(self.employee, self.wednesday))
        self.assertFalse(is_working_day(self.employee, self.saturday))

    def test_enterprise_working_days_override_default(self):
        self.enterprise.working_days = [0, 1, 2, 3, 4, 5, 6]
        self.enterprise.save()
        self.assertTrue(is_working_day(self.employee, self.saturday))

    def test_department_working_days_fall_back_to_enterprise(self):
        self.enterprise.working_days = [0, 1, 2]
        self.enterprise.save()
        self.assertEqual(get_department_working_days(self.department), [0, 1, 2])
        self.assertTrue(is_working_day(self.employee, self.wednesday))
        self.assertFalse(is_working_day(self.employee, self.saturday))

    def test_department_working_days_override_enterprise(self):
        self.enterprise.working_days = [0, 1, 2, 3, 4, 5, 6]
        self.enterprise.save()
        self.department.working_days = [0, 1, 2, 3, 4, 6]
        self.department.save()
        self.assertFalse(is_working_day(self.employee, self.saturday))

    def test_holiday_overrides_working_weekday(self):
        Holiday.objects.create(enterprise=self.enterprise, name='Dashain', date=self.wednesday)
        self.assertFalse(is_working_day(self.employee, self.wednesday))
        self.assertEqual(holiday_for(self.enterprise, self.wednesday).name, 'Dashain')
        self.assertIsNone(holiday_for(self.enterprise, self.saturday))

    def test_recurring_yearly_holiday_matches_month_and_day(self):
        Holiday.objects.create(
            enterprise=self.enterprise,
            name='Dashain',
            date=date(2026, 10, 8),
            repeats_yearly=True,
        )
        self.assertIsNone(holiday_for(self.enterprise, self.wednesday))
        self.assertEqual(holiday_for(self.enterprise, date(2027, 10, 8)).name, 'Dashain')

    def test_holiday_between_expands_recurring_holidays(self):
        Holiday.objects.create(
            enterprise=self.enterprise,
            name='Dashain',
            date=date(2026, 10, 8),
            repeats_yearly=True,
        )
        result = holiday_between(self.enterprise, date(2026, 1, 1), date(2027, 12, 31))
        dates = [item['date'] for item in result]
        self.assertIn(date(2026, 10, 8), dates)
        self.assertIn(date(2027, 10, 8), dates)
        self.assertEqual(len(dates), 2)

    def test_holiday_does_not_leak_across_enterprises(self):
        other = Enterprise.objects.create(name='Other')
        Holiday.objects.create(enterprise=other, name='Private', date=self.wednesday)
        self.assertIsNone(holiday_for(self.enterprise, self.wednesday))
        self.assertTrue(is_working_day(self.employee, self.wednesday))

    def test_holiday_stores_bs_date(self):
        holiday = Holiday.objects.create(enterprise=self.enterprise, name='Dashain', date=self.wednesday)
        self.assertIsNotNone(holiday.attendance_date_bs)

    def test_is_working_day_for_enterprise(self):
        Holiday.objects.create(enterprise=self.enterprise, name='Dashain', date=self.wednesday)
        self.assertFalse(is_working_day_for_enterprise(self.enterprise, self.wednesday))
        self.assertFalse(is_working_day_for_enterprise(self.enterprise, self.saturday))
        self.enterprise.working_days = [0, 1, 2, 3, 4, 5, 6]
        self.enterprise.save()
        self.assertTrue(is_working_day_for_enterprise(self.enterprise, self.saturday))
