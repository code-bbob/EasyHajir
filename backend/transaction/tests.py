from datetime import datetime, date

from django.contrib.auth import get_user_model
from django.test import TestCase
from django.utils import timezone
from rest_framework.test import APIClient

from attendance.models import AttendanceEvent
from attendance.services import record_device_event
from enterprise.models import Employee, Enterprise, Branch, Department

from .models import EmployeeTransaction
from .services import post_monthly_absence_salary, working_days_in_month


class EmployeeTransactionPostingTests(TestCase):
    def setUp(self):
        self.client = APIClient()
        self.enterprise = Enterprise.objects.create(name='Test Enterprise')
        self.branch = Branch.objects.create(enterprise=self.enterprise, name='Main')
        self.department = Department.objects.create(
            enterprise=self.enterprise,
            name='Engineering',
        )
        self.user = get_user_model().objects.create_user(
            username='admin',
            password='pass12345',
            email='admin@example.com',
            name='Admin User',
            is_staff=True,
        )
        self.employee = Employee.objects.create(
            employee_code='EMP001',
            name='Alice Example',
            user=self.user,
            enterprise=self.enterprise,
            branch=self.branch,
            department=self.department,
            salary_type='hourly',
            hourly_rate=100.0,
            role='admin',
            due=0,
        )
        self.user.employee = self.employee
        self.user.save()
        self.client.force_authenticate(user=self.user)

    def _base_time(self):
        return timezone.make_aware(datetime(2026, 5, 5, 9, 0, 0), timezone.get_current_timezone())

    def test_checkout_posts_transaction_with_worked_hours_times_rate(self):
        base = self._base_time()
        record_device_event(self.employee, AttendanceEvent.CHECK_IN, base)
        record_device_event(self.employee, AttendanceEvent.CHECK_OUT, base + timezone.timedelta(hours=8))

        txn = EmployeeTransaction.objects.get(employee=self.employee)
        self.assertEqual(txn.amount, 800.0)
        self.assertEqual(txn.enterprise, self.enterprise)
        self.assertEqual(txn.branch, self.branch)
        self.assertEqual(txn.department, self.department)
        self.assertEqual(txn.date, base.date())
        self.employee.refresh_from_db()
        self.assertEqual(self.employee.due, 800.0)

    def test_checkout_posts_transaction_for_employee_without_branch_or_department(self):
        self.employee.branch = None
        self.employee.department = None
        self.employee.save()
        base = self._base_time()
        record_device_event(self.employee, AttendanceEvent.CHECK_IN, base)
        record_device_event(self.employee, AttendanceEvent.CHECK_OUT, base + timezone.timedelta(hours=8))

        txn = EmployeeTransaction.objects.get(employee=self.employee)
        self.assertEqual(txn.amount, 800.0)
        self.assertIsNone(txn.branch)
        self.assertIsNone(txn.department)
        self.employee.refresh_from_db()
        self.assertEqual(self.employee.due, 800.0)

    def test_checkin_only_creates_no_transaction(self):
        record_device_event(self.employee, AttendanceEvent.CHECK_IN, self._base_time())
        self.assertFalse(EmployeeTransaction.objects.filter(employee=self.employee).exists())

    def test_break_time_is_deducted_from_amount(self):
        base = self._base_time()
        record_device_event(self.employee, AttendanceEvent.CHECK_IN, base)
        record_device_event(self.employee, AttendanceEvent.BREAK_OUT, base + timezone.timedelta(hours=2))
        record_device_event(self.employee, AttendanceEvent.BREAK_IN, base + timezone.timedelta(hours=3))
        record_device_event(self.employee, AttendanceEvent.CHECK_OUT, base + timezone.timedelta(hours=8))

        summary = record_device_event(self.employee, AttendanceEvent.CHECK_OUT, base + timezone.timedelta(hours=8))[0]
        self.assertEqual(summary.worked_minutes, 7 * 60)

        txn = EmployeeTransaction.objects.get(employee=self.employee)
        self.assertEqual(txn.amount, 700.0)

    def test_non_hourly_employee_gets_no_transaction(self):
        self.employee.salary_type = 'fixed_monthly'
        self.employee.save()
        base = self._base_time()
        record_device_event(self.employee, AttendanceEvent.CHECK_IN, base)
        record_device_event(self.employee, AttendanceEvent.CHECK_OUT, base + timezone.timedelta(hours=8))
        self.assertFalse(EmployeeTransaction.objects.filter(employee=self.employee).exists())

    def test_existing_transaction_refreshes_when_break_added_after_checkout(self):
        base = self._base_time()
        record_device_event(self.employee, AttendanceEvent.CHECK_IN, base)
        record_device_event(self.employee, AttendanceEvent.CHECK_OUT, base + timezone.timedelta(hours=8))
        self.assertEqual(EmployeeTransaction.objects.get(employee=self.employee).amount, 800.0)

        # Admin later records a missed 1-hour break -> amount should drop.
        record_device_event(self.employee, AttendanceEvent.BREAK_OUT, base + timezone.timedelta(hours=2))
        record_device_event(self.employee, AttendanceEvent.BREAK_IN, base + timezone.timedelta(hours=3))

        txn = EmployeeTransaction.objects.get(employee=self.employee)
        self.assertEqual(txn.amount, 700.0)
        self.assertEqual(EmployeeTransaction.objects.filter(employee=self.employee).count(), 1)

    def test_manual_checkout_on_prior_day_posts_transaction(self):
        base = self._base_time()
        record_device_event(self.employee, AttendanceEvent.CHECK_IN, base)

        prior_checkout = base + timezone.timedelta(hours=7)
        response = self.client.post(
            '/attendance/api/attendance/manual-event/',
            {
                'employee_id': self.employee.id,
                'event_type': 'checkout',
                'event_time': prior_checkout.isoformat(),
            },
            format='json',
        )
        self.assertEqual(response.status_code, 200, response.content)

        txn = EmployeeTransaction.objects.get(employee=self.employee)
        self.assertEqual(txn.date, base.date())
        self.assertEqual(txn.amount, 700.0)

    def test_manual_breakin_endpoint_updates_summary(self):
        base = self._base_time()
        record_device_event(self.employee, AttendanceEvent.CHECK_IN, base)

        response = self.client.post(
            '/attendance/api/attendance/manual-event/',
            {
                'employee_id': self.employee.id,
                'event_type': 'breakout',
                'event_time': (base + timezone.timedelta(hours=2)).isoformat(),
            },
            format='json',
        )
        self.assertEqual(response.status_code, 200, response.content)

        from attendance.models import DailyAttendance

        summary = DailyAttendance.objects.get(employee=self.employee, attendance_date=base.date())
        self.assertEqual(summary.worked_minutes, 2 * 60)

    def test_manual_event_rejects_event_from_other_enterprise(self):
        other_enterprise = Enterprise.objects.create(name='Other')
        other_employee = Employee.objects.create(
            employee_code='EMP999',
            name='Other Employee',
            enterprise=other_enterprise,
        )
        response = self.client.post(
            '/attendance/api/attendance/manual-event/',
            {'employee_id': other_employee.id, 'event_type': 'checkin'},
            format='json',
        )
        self.assertEqual(response.status_code, 404)

    def test_working_on_holiday_posts_overtime_rate(self):
        from attendance.models import Holiday

        base = self._base_time()
        Holiday.objects.create(enterprise=self.enterprise, name='Dashain', date=base.date())
        self.employee.overtime_rate = 150.0
        self.employee.save()

        record_device_event(self.employee, AttendanceEvent.CHECK_IN, base)
        record_device_event(self.employee, AttendanceEvent.CHECK_OUT, base + timezone.timedelta(hours=8))

        txn = EmployeeTransaction.objects.get(employee=self.employee, date=base.date())
        self.assertEqual(txn.amount, 1200.0)
        self.assertIn('Overtime', txn.desc)
        self.employee.refresh_from_db()
        self.assertEqual(self.employee.due, 1200.0)

    def test_working_on_weekly_off_posts_overtime_rate(self):
        base = self._base_time()
        off_day = base.date().weekday()
        self.department.working_days = [d for d in range(7) if d != off_day]
        self.department.save()
        self.employee.overtime_rate = 150.0
        self.employee.save()

        record_device_event(self.employee, AttendanceEvent.CHECK_IN, base)
        record_device_event(self.employee, AttendanceEvent.CHECK_OUT, base + timezone.timedelta(hours=8))

        txn = EmployeeTransaction.objects.get(employee=self.employee, date=base.date())
        self.assertEqual(txn.amount, 1200.0)

    def test_overtime_falls_back_to_hourly_rate_when_unset(self):
        from attendance.models import Holiday

        base = self._base_time()
        Holiday.objects.create(enterprise=self.enterprise, name='Dashain', date=base.date())
        self.assertIsNone(self.employee.overtime_rate)

        record_device_event(self.employee, AttendanceEvent.CHECK_IN, base)
        record_device_event(self.employee, AttendanceEvent.CHECK_OUT, base + timezone.timedelta(hours=8))

        txn = EmployeeTransaction.objects.get(employee=self.employee, date=base.date())
        self.assertEqual(txn.amount, 800.0)

    def test_unworked_holiday_creates_no_transaction(self):
        from attendance.models import Holiday

        base = self._base_time()
        Holiday.objects.create(enterprise=self.enterprise, name='Dashain', date=base.date())
        record_device_event(self.employee, AttendanceEvent.CHECK_IN, base)
        self.assertFalse(EmployeeTransaction.objects.filter(employee=self.employee, date=base.date()).exists())

    def test_department_working_days_override_enterprise_default(self):
        base = self._base_time()
        wd = base.date().weekday()
        self.enterprise.working_days = [wd]
        self.enterprise.save()
        self.department.working_days = [d for d in range(7) if d != wd]
        self.department.save()

        self.employee.overtime_rate = 150.0
        self.employee.save()
        record_device_event(self.employee, AttendanceEvent.CHECK_IN, base)
        record_device_event(self.employee, AttendanceEvent.CHECK_OUT, base + timezone.timedelta(hours=4))

        txn = EmployeeTransaction.objects.get(employee=self.employee, date=base.date())
        self.assertEqual(txn.amount, 600.0)


class EmployeeTransactionListAPITests(TestCase):
    def setUp(self):
        self.client = APIClient()
        self.enterprise = Enterprise.objects.create(name='Test Enterprise')
        self.branch = Branch.objects.create(enterprise=self.enterprise, name='Main')
        self.department = Department.objects.create(
            enterprise=self.enterprise,
            name='Engineering',
        )
        self.user = get_user_model().objects.create_user(
            username='admin',
            password='pass12345',
            email='admin@example.com',
            name='Admin User',
            is_staff=True,
        )
        self.employee = Employee.objects.create(
            employee_code='EMP001',
            name='Alice Example',
            user=self.user,
            enterprise=self.enterprise,
            branch=self.branch,
            department=self.department,
            salary_type='hourly',
            hourly_rate=100.0,
            role='admin',
            due=0,
        )
        self.user.employee = self.employee
        self.user.save()
        self.client.force_authenticate(user=self.user)

    def _make_txn(self, date, amount, employee=None, desc='pay'):
        employee = employee or self.employee
        return EmployeeTransaction.objects.create(
            employee=employee,
            amount=amount,
            enterprise=self.enterprise,
            branch=employee.branch,
            department=employee.department,
            date=date,
            desc=desc,
        )

    def test_list_returns_ascending_transactions_with_running_balance(self):
        self._make_txn(date(2026, 5, 3), 300.0, desc='3h @ 100.0')
        self._make_txn(date(2026, 5, 4), 500.0, desc='5h @ 100.0')
        self.employee.due = 800.0
        self.employee.save()

        response = self.client.get('/transaction/api/transactions/?employee_id=%d' % self.employee.id)
        self.assertEqual(response.status_code, 200, response.content)

        data = response.json()
        txn_dates = [row['date'] for row in data['transactions']]
        self.assertEqual(txn_dates, ['2026-05-03', '2026-05-04'])
        self.assertEqual(data['transactions'][0]['running_balance'], 300.0)
        self.assertEqual(data['transactions'][1]['running_balance'], 800.0)
        self.assertEqual(data['employee']['due'], 800.0)
        self.assertEqual(data['summary']['closing_balance'], 800.0)
        self.assertEqual(data['summary']['total_amount'], 800.0)

    def test_employee_filter_uses_due_as_closing_balance(self):
        self._make_txn(date(2026, 5, 3), 300.0)
        self.employee.due = 300.0
        self.employee.save()

        response = self.client.get('/transaction/api/transactions/?employee_id=%d' % self.employee.id)
        data = response.json()
        self.assertEqual(data['summary']['closing_balance'], 300.0)
        self.assertEqual(data['employee']['id'], self.employee.id)

    def test_date_range_keeps_running_balance_continuous(self):
        self._make_txn(date(2026, 4, 20), 400.0)
        self._make_txn(date(2026, 5, 3), 300.0)
        self._make_txn(date(2026, 5, 4), 500.0)

        response = self.client.get(
            '/transaction/api/transactions/?employee_id=%d&start_date=2026-05-01&end_date=2026-05-31' % self.employee.id
        )
        data = response.json()
        self.assertEqual(len(data['transactions']), 2)
        self.assertEqual(data['transactions'][0]['running_balance'], 700.0)
        self.assertEqual(data['transactions'][1]['running_balance'], 1200.0)
        self.assertEqual(data['summary']['opening_balance'], 400.0)
        self.assertEqual(data['summary']['total_amount'], 800.0)
        self.assertEqual(data['summary']['closing_balance'], 1200.0)

    def test_other_enterprise_employee_is_rejected(self):
        other_enterprise = Enterprise.objects.create(name='Other')
        other_employee = Employee.objects.create(
            employee_code='EMP999',
            name='Other Employee',
            enterprise=other_enterprise,
        )
        response = self.client.get('/transaction/api/transactions/?employee_id=%d' % other_employee.id)
        self.assertEqual(response.status_code, 404)

    def test_non_admin_gets_forbidden(self):
        plain_user = get_user_model().objects.create_user(
            username='plain',
            password='pass12345',
            email='plain@example.com',
            name='Plain User',
        )
        self.client.force_authenticate(user=plain_user)
        response = self.client.get('/transaction/api/transactions/')
        self.assertEqual(response.status_code, 403)

    def test_list_without_filters_returns_all_enterprise_transactions(self):
        self._make_txn(date(2026, 5, 3), 300.0)
        other = Employee.objects.create(
            employee_code='EMP002',
            name='Bob Example',
            enterprise=self.enterprise,
            branch=self.branch,
            department=self.department,
            salary_type='hourly',
            hourly_rate=50.0,
        )
        self._make_txn(date(2026, 5, 4), 200.0, employee=other)

        response = self.client.get('/transaction/api/transactions/')
        data = response.json()
        self.assertEqual(data['summary']['transaction_count'], 2)
        self.assertEqual(len(data['transactions']), 2)

    def test_manual_payment_transaction_decreases_due(self):
        self.employee.due = 800.0
        self.employee.save()

        response = self.client.post(
            '/transaction/api/transactions/',
            {
                'employee_id': self.employee.id,
                'amount': -5000.0,
                'date': '2026-05-10',
                'desc': 'Salary paid',
            },
            format='json',
        )
        self.assertEqual(response.status_code, 201, response.content)
        data = response.json()
        self.assertEqual(data['amount'], -5000.0)
        self.assertEqual(data['date'], '2026-05-10')

        self.employee.refresh_from_db()
        self.assertEqual(self.employee.due, -4200.0)

    def test_manual_earning_transaction_increases_due(self):
        self.employee.due = 0.0
        self.employee.save()

        response = self.client.post(
            '/transaction/api/transactions/',
            {
                'employee_id': self.employee.id,
                'amount': 500.0,
                'date': '2026-05-11',
                'desc': 'Bonus',
            },
            format='json',
        )
        self.assertEqual(response.status_code, 201, response.content)
        self.employee.refresh_from_db()
        self.assertEqual(self.employee.due, 500.0)

    def test_manual_transactions_on_same_day_are_allowed_and_accumulate_due(self):
        self._make_txn(date(2026, 5, 3), 300.0, desc='daily salary')

        response = self.client.post(
            '/transaction/api/transactions/',
            {
                'employee_id': self.employee.id,
                'amount': -5000.0,
                'date': '2026-05-03',
                'desc': 'Salary paid',
            },
            format='json',
        )
        self.assertEqual(response.status_code, 201, response.content)
        self.assertFalse(response.json()['daily_salary'])

        response = self.client.post(
            '/transaction/api/transactions/',
            {
                'employee_id': self.employee.id,
                'amount': -2000.0,
                'date': '2026-05-03',
                'desc': 'Advance paid',
            },
            format='json',
        )
        self.assertEqual(response.status_code, 201, response.content)

        self.employee.refresh_from_db()
        self.assertEqual(self.employee.due, -7000.0)
        self.assertEqual(EmployeeTransaction.objects.filter(employee=self.employee, date=date(2026, 5, 3)).count(), 3)

    def test_auto_posted_daily_salary_is_flagged_and_not_clobbered_by_manual(self):
        base = timezone.make_aware(datetime(2026, 5, 5, 9, 0, 0), timezone.get_current_timezone())
        record_device_event(self.employee, AttendanceEvent.CHECK_IN, base)
        record_device_event(self.employee, AttendanceEvent.CHECK_OUT, base + timezone.timedelta(hours=8))

        daily = EmployeeTransaction.objects.get(employee=self.employee, date=base.date())
        self.assertTrue(daily.daily_salary)
        self.assertEqual(daily.amount, 800.0)

        # Manual payment on the same day must not touch the auto-posted row.
        response = self.client.post(
            '/transaction/api/transactions/',
            {
                'employee_id': self.employee.id,
                'amount': -500.0,
                'date': str(base.date()),
                'desc': 'Advance paid',
            },
            format='json',
        )
        self.assertEqual(response.status_code, 201, response.content)

        daily.refresh_from_db()
        self.assertEqual(daily.amount, 800.0)
        self.assertEqual(EmployeeTransaction.objects.filter(employee=self.employee, date=base.date(), daily_salary=True).count(), 1)

        self.employee.refresh_from_db()
        self.assertEqual(self.employee.due, 300.0)

    def test_rereconcile_updates_daily_salary_in_place(self):
        base = timezone.make_aware(datetime(2026, 5, 5, 9, 0, 0), timezone.get_current_timezone())
        record_device_event(self.employee, AttendanceEvent.CHECK_IN, base)
        record_device_event(self.employee, AttendanceEvent.CHECK_OUT, base + timezone.timedelta(hours=8))
        self.employee.refresh_from_db()
        self.assertEqual(self.employee.due, 800.0)

        # Recording a break later refreshes the daily transaction in place.
        record_device_event(self.employee, AttendanceEvent.BREAK_OUT, base + timezone.timedelta(hours=5))
        record_device_event(self.employee, AttendanceEvent.BREAK_IN, base + timezone.timedelta(hours=6))

        txn = EmployeeTransaction.objects.get(employee=self.employee, date=base.date(), daily_salary=True)
        self.assertEqual(txn.amount, 700.0)
        self.assertEqual(EmployeeTransaction.objects.filter(employee=self.employee, date=base.date(), daily_salary=True).count(), 1)

        self.employee.refresh_from_db()
        self.assertEqual(self.employee.due, 700.0)

    def test_manual_transaction_accepts_bs_date(self):
        from attendance.date_utils import ad_to_bs, format_bs_date

        ad = date(2026, 5, 10)
        y, m, d = ad_to_bs(ad)
        bs_date = format_bs_date(y, m, d)

        response = self.client.post(
            '/transaction/api/transactions/',
            {
                'employee_id': self.employee.id,
                'amount': -1000.0,
                'date': bs_date,
                'date_format': 'bs',
                'desc': 'Advance paid',
            },
            format='json',
        )
        self.assertEqual(response.status_code, 201, response.content)
        self.assertEqual(response.json()['date'], str(ad))
        self.employee.refresh_from_db()
        self.assertEqual(self.employee.due, -1000.0)

    def test_delete_transaction_restores_due(self):
        self.employee.due = -4200.0
        self.employee.save()
        txn = self._make_txn(date(2026, 5, 10), -5000.0, desc='Salary paid')

        response = self.client.delete(f'/transaction/api/transactions/{txn.id}/')
        self.assertEqual(response.status_code, 200, response.content)
        self.assertEqual(response.json()['due'], 800.0)

        self.assertFalse(EmployeeTransaction.objects.filter(id=txn.id).exists())
        self.employee.refresh_from_db()
        self.assertEqual(self.employee.due, 800.0)

    def test_delete_rejects_other_enterprise_transaction(self):
        other_enterprise = Enterprise.objects.create(name='Other')
        other_employee = Employee.objects.create(
            employee_code='EMP999',
            name='Other Employee',
            enterprise=other_enterprise,
        )
        other_txn = EmployeeTransaction.objects.create(
            employee=other_employee,
            amount=100.0,
            enterprise=other_enterprise,
            date=date(2026, 5, 3),
        )

        response = self.client.delete(f'/transaction/api/transactions/{other_txn.id}/')
        self.assertEqual(response.status_code, 404)


class MonthlySalaryFixture(TestCase):
    """Shared setup (a salaried admin employee, May 2026) with no tests of its
    own, so subclasses don't re-run another class's tests."""

    def setUp(self):
        self.client = APIClient()
        self.enterprise = Enterprise.objects.create(name='Posting Enterprise')
        self.branch = Branch.objects.create(enterprise=self.enterprise, name='Main')
        self.department = Department.objects.create(
            enterprise=self.enterprise,
            name='Engineering',
        )
        self.admin = get_user_model().objects.create_user(
            username='posting-admin',
            password='pass12345',
            email='postadmin@example.com',
            name='Post Admin',
            is_staff=True,
        )
        self.employee = Employee.objects.create(
            employee_code='P800',
            name='Payroll Person',
            user=self.admin,
            enterprise=self.enterprise,
            branch=self.branch,
            department=self.department,
            salary_type='fixed_monthly',
            monthly_salary=30000.0,
            role='admin',
            due=0,
            # These posting tests check per-absent-day maths; hourly-rate
            # deduction (the default) has its own test classes.
            deduction_method='absent_days',
        )
        self.admin.employee = self.employee
        self.admin.save()
        self.client.force_authenticate(user=self.admin)
        self.year, self.month = 2026, 5
        self.working = working_days_in_month(self.employee, self.year, self.month)
        self.assertTrue(self.working)

    def _make_present(self, day: date):
        from attendance.models import DailyAttendance

        DailyAttendance.objects.update_or_create(
            employee=self.employee,
            attendance_date=day,
            defaults={
                'first_check_in': timezone.make_aware(datetime.combine(day, datetime.min.time()), timezone.get_current_timezone()),
                'last_check_out': timezone.make_aware(datetime.combine(day, datetime.min.time().replace(hour=18)), timezone.get_current_timezone()),
                'present': True,
            },
        )



class MonthlySalaryPostingTests(MonthlySalaryFixture):
    """Tests for the monthly absence-deduction salary posting."""

    def test_no_absence_posts_salary_only(self):
        """All working days present → salary posted, no deduction."""
        for day in self.working:
            self._make_present(day)

        result = post_monthly_absence_salary(self.employee, self.year, self.month)

        self.assertEqual(result['absent_days'], 0)
        self.assertEqual(result['salary_amount'], 30000.0)
        self.assertEqual(result['deduction_amount'], 0.0)
        txns = EmployeeTransaction.objects.filter(employee=self.employee, monthly_salary=True)
        self.assertEqual(txns.count(), 1)
        salary_txn = txns.get(amount=30000.0)
        self.assertIn('Monthly salary', salary_txn.desc)
        self.employee.refresh_from_db()
        self.assertEqual(self.employee.due, 30000.0)

    def test_absence_posts_salary_and_deduction(self):
        """Some days absent → salary posted + deduction posted."""
        present_day = self.working[0]
        self._make_present(present_day)

        result = post_monthly_absence_salary(self.employee, self.year, self.month)

        working_count = len(self.working)
        absent_count = working_count - 1
        per_day = round(30000.0 / working_count, 2)
        expected_deduction = round(absent_count * per_day, 2)

        self.assertEqual(result['absent_days'], absent_count)
        self.assertEqual(result['salary_amount'], 30000.0)
        self.assertEqual(result['deduction_amount'], -expected_deduction)

        txns = EmployeeTransaction.objects.filter(employee=self.employee, monthly_salary=True)
        self.assertEqual(txns.count(), 2)
        self.assertTrue(txns.filter(amount=30000.0).exists())
        self.assertTrue(txns.filter(amount=-expected_deduction).exists())
        self.employee.refresh_from_db()
        self.assertEqual(self.employee.due, round(30000.0 - expected_deduction, 2))

    def test_paid_full_leave_counts_as_present(self):
        """Approved full-day paid leave → not counted as absent."""
        from leave.models import LeaveRequest, LeaveType

        leave_type = LeaveType.objects.create(
            enterprise=self.enterprise, name='Casual', code='CL', is_paid=True,
        )
        # Mark 2 days as present, leave 1 day with approved paid leave
        self._make_present(self.working[0])
        self._make_present(self.working[1])
        LeaveRequest.objects.create(
            enterprise=self.enterprise,
            employee=self.employee,
            leave_type=leave_type,
            start_date=self.working[2],
            end_date=self.working[2],
            leave_duration='full',
            status='approved',
            days=1,
        )

        result = post_monthly_absence_salary(self.employee, self.year, self.month)

        working_count = len(self.working)
        absent_count = working_count - 3  # 2 present + 1 paid leave
        self.assertEqual(result['absent_days'], absent_count)

    def test_unpaid_leave_counts_as_absent(self):
        """Approved full-day UNPAID leave → counted as absent."""
        from leave.models import LeaveRequest, LeaveType

        leave_type = LeaveType.objects.create(
            enterprise=self.enterprise, name='Unpaid', code='UP', is_paid=False,
        )
        self._make_present(self.working[0])
        LeaveRequest.objects.create(
            enterprise=self.enterprise,
            employee=self.employee,
            leave_type=leave_type,
            start_date=self.working[1],
            end_date=self.working[1],
            leave_duration='full',
            status='approved',
            days=1,
        )

        result = post_monthly_absence_salary(self.employee, self.year, self.month)

        working_count = len(self.working)
        absent_count = working_count - 1  # 1 present, unpaid leave NOT counted as present
        self.assertEqual(result['absent_days'], absent_count)

    def test_half_day_leave_counts_as_absent(self):
        """Half-day approved paid leave → NOT counted as present (only full-day counts)."""
        from leave.models import LeaveRequest, LeaveType

        leave_type = LeaveType.objects.create(
            enterprise=self.enterprise, name='Casual', code='CL', is_paid=True,
        )
        self._make_present(self.working[0])
        LeaveRequest.objects.create(
            enterprise=self.enterprise,
            employee=self.employee,
            leave_type=leave_type,
            start_date=self.working[1],
            end_date=self.working[1],
            leave_duration='half',
            status='approved',
            days=0.5,
        )

        result = post_monthly_absence_salary(self.employee, self.year, self.month)

        working_count = len(self.working)
        absent_count = working_count - 1  # only the one present day counts
        self.assertEqual(result['absent_days'], absent_count)

    def test_hourly_employee_skipped(self):
        """Hourly employees get no monthly absence posting."""
        self.employee.salary_type = 'hourly'
        self.employee.hourly_rate = 100.0
        self.employee.monthly_salary = None
        self.employee.save()

        result = post_monthly_absence_salary(self.employee, self.year, self.month)

        self.assertEqual(result['salary_amount'], 0.0)
        self.assertFalse(EmployeeTransaction.objects.filter(employee=self.employee, monthly_salary=True).exists())

    def test_rerun_replaces_previous(self):
        """Re-running replaces the previous salary+deduction pair."""
        self._make_present(self.working[0])
        post_monthly_absence_salary(self.employee, self.year, self.month)
        self.assertEqual(EmployeeTransaction.objects.filter(employee=self.employee, monthly_salary=True).count(), 2)

        # Add more presence
        self._make_present(self.working[1])
        result = post_monthly_absence_salary(self.employee, self.year, self.month)

        txns = EmployeeTransaction.objects.filter(employee=self.employee, monthly_salary=True)
        self.assertEqual(txns.count(), 2)
        self.assertTrue(result['replaced'])
        working_count = len(self.working)
        absent_count = working_count - 2
        per_day = round(30000.0 / working_count, 2)
        expected_net = round(30000.0 - absent_count * per_day, 2)
        self.employee.refresh_from_db()
        self.assertEqual(self.employee.due, expected_net)

    def test_no_monthly_salary_is_noop(self):
        """Employee with no monthly_salary → no posting."""
        self.employee.monthly_salary = None
        self.employee.save()

        result = post_monthly_absence_salary(self.employee, self.year, self.month)
        self.assertEqual(result['salary_amount'], 0.0)
        self.assertFalse(EmployeeTransaction.objects.filter(employee=self.employee, monthly_salary=True).exists())

    def test_preview_matches_posting_and_writes_nothing(self):
        self._make_present(self.working[0])
        response = self.client.get(
            '/transaction/api/salary/preview/',
            {'year': self.year, 'month': self.month, 'date_format': 'ad'},
        )
        self.assertEqual(response.status_code, 200)
        row = response.data['rows'][0]
        self.assertEqual(row['status'], 'ready')
        self.assertEqual(row['working_days'], len(self.working))
        self.assertEqual(row['absent_days'], len(self.working) - 1)
        self.assertFalse(EmployeeTransaction.objects.filter(employee=self.employee).exists())

        result = post_monthly_absence_salary(self.employee, self.year, self.month)
        self.assertEqual(-result['deduction_amount'], row['deduction'])
        self.assertEqual(result['per_day_rate'], row['per_day_rate'])

        again = self.client.get(
            '/transaction/api/salary/preview/',
            {'year': self.year, 'month': self.month, 'date_format': 'ad'},
        )
        self.assertEqual(again.data['rows'][0]['status'], 'posted')
        self.assertEqual(again.data['totals']['posted'], 1)

    def test_preview_does_not_double_count_present_day_on_paid_leave(self):
        from leave.models import LeaveRequest, LeaveType

        leave_type = LeaveType.objects.create(enterprise=self.enterprise, name='Casual', code='CL', is_paid=True)
        self._make_present(self.working[0])
        LeaveRequest.objects.create(
            enterprise=self.enterprise, employee=self.employee, leave_type=leave_type,
            start_date=self.working[0], end_date=self.working[0],
            leave_duration='full', status='approved', days=1,
        )
        response = self.client.get('/transaction/api/salary/preview/', {'year': self.year, 'month': self.month})
        row = response.data['rows'][0]
        self.assertEqual(row['paid_leave_days'], 0)
        self.assertEqual(row['absent_days'], len(self.working) - 1)

    def test_future_days_in_current_month_are_not_absences(self):
        from unittest import mock

        mid_month = self.working[len(self.working) // 2]
        for day in self.working:
            if day <= mid_month:
                self._make_present(day)
        with mock.patch('django.utils.timezone.localdate', return_value=mid_month):
            result = post_monthly_absence_salary(self.employee, self.year, self.month)
        self.assertEqual(result['absent_days'], 0)
        self.assertEqual(result['deduction_amount'], 0.0)

    def test_preview_requires_year_and_month(self):
        response = self.client.get('/transaction/api/salary/preview/', {'month': self.month})
        self.assertEqual(response.status_code, 400)

    def test_post_monthly_endpoint(self):
        """Endpoint accepts year+month and processes employees."""
        response = self.client.post(
            '/transaction/api/salary/post-monthly/',
            {'year': self.year, 'month': self.month},
            format='json',
        )
        self.assertEqual(response.status_code, 200, response.content)
        self.assertEqual(response.json()['processed_employees'], 1)
        self.assertIn('total_deduction', response.json())

    def test_post_monthly_endpoint_missing_params(self):
        response = self.client.post('/transaction/api/salary/post-monthly/', {'month': self.month}, format='json')
        self.assertEqual(response.status_code, 400)

    def test_post_monthly_endpoint_invalid_month(self):
        response = self.client.post(
            '/transaction/api/salary/post-monthly/',
            {'year': self.year, 'month': 13},
            format='json',
        )
        self.assertEqual(response.status_code, 400)

    def test_post_monthly_endpoint_accepts_bs_date_format(self):
        response = self.client.post(
            '/transaction/api/salary/post-monthly/',
            {'year': self.year, 'month': self.month, 'date_format': 'bs'},
            format='json',
        )
        self.assertEqual(response.status_code, 200, response.content)
        self.assertEqual(response.json()['date_format'], 'bs')

    def test_management_command_posts_and_dry_run_does_not(self):
        from io import StringIO
        from django.core.management import call_command

        out = StringIO()
        call_command(
            'post_monthly_salary',
            enterprise=self.enterprise.id,
            year=self.year,
            month=self.month,
            stdout=out,
        )
        self.assertTrue(EmployeeTransaction.objects.filter(employee=self.employee, monthly_salary=True).exists())

        # Dry run should not write.
        EmployeeTransaction.objects.filter(employee=self.employee, monthly_salary=True).delete()
        call_command(
            'post_monthly_salary',
            enterprise=self.enterprise.id,
            year=self.year,
            month=self.month,
            dry_run=True,
            stdout=out,
        )
        self.assertFalse(EmployeeTransaction.objects.filter(employee=self.employee, monthly_salary=True).exists())


class HolidayChangeResyncTests(MonthlySalaryFixture):
    """Adding/editing/removing a holiday updates already-posted pay, so the
    staff statement matches the live payroll without a manual re-post."""

    def _deduction(self):
        txn = EmployeeTransaction.objects.filter(
            employee=self.employee, monthly_salary=True, amount__lt=0,
        ).first()
        return txn.amount if txn else 0.0

    def test_adding_holiday_on_absent_day_reposts_salaried_month(self):
        self._make_present(self.working[0])
        post_monthly_absence_salary(self.employee, self.year, self.month, post_date=date(2026, 6, 1))
        before = self._deduction()
        working_count = len(self.working)
        self.assertEqual(before, -round((working_count - 1) * round(30000.0 / working_count, 2), 2))

        response = self.client.post(
            '/enterprise/api/holidays/', {'name': 'Festival', 'date': str(self.working[1])}, format='json'
        )
        self.assertEqual(response.status_code, 201, response.content)
        self.assertEqual(response.json()['payroll_resync']['months_reposted'], 1)

        per_day = round(30000.0 / (working_count - 1), 2)
        expected = -round((working_count - 2) * per_day, 2)
        self.assertEqual(self._deduction(), expected)
        # Entries keep their original posting date instead of jumping to today.
        dates = set(
            EmployeeTransaction.objects.filter(employee=self.employee, monthly_salary=True)
            .values_list('date', flat=True)
        )
        self.assertEqual(dates, {date(2026, 6, 1)})
        self.employee.refresh_from_db()
        self.assertEqual(self.employee.due, round(30000.0 + expected, 2))

        # Deleting the holiday restores the original figures.
        holiday_id = response.json()['holiday']['id']
        self.client.delete(f'/enterprise/api/holidays/{holiday_id}/')
        self.assertEqual(self._deduction(), before)
        self.employee.refresh_from_db()
        self.assertEqual(self.employee.due, round(30000.0 + before, 2))

    def test_unposted_month_is_left_alone(self):
        response = self.client.post(
            '/enterprise/api/holidays/', {'name': 'Festival', 'date': str(self.working[1])}, format='json'
        )
        self.assertEqual(response.json()['payroll_resync'], {'daily_updated': 0, 'months_reposted': 0})
        self.assertFalse(EmployeeTransaction.objects.filter(employee=self.employee).exists())

    def test_holiday_change_reprices_hourly_daily_pay(self):
        hourly = Employee.objects.create(
            employee_code='H1', name='Hourly Person', enterprise=self.enterprise,
            salary_type='hourly', hourly_rate=100.0, overtime_rate=150.0, due=0,
        )
        day = self.working[2]
        tz = timezone.get_current_timezone()
        start = timezone.make_aware(datetime.combine(day, datetime.min.time().replace(hour=9)), tz)
        record_device_event(hourly, AttendanceEvent.CHECK_IN, start)
        record_device_event(hourly, AttendanceEvent.CHECK_OUT, start + timezone.timedelta(hours=8))
        self.assertEqual(EmployeeTransaction.objects.get(employee=hourly).amount, 800.0)

        response = self.client.post('/enterprise/api/holidays/', {'name': 'Festival', 'date': str(day)}, format='json')
        self.assertEqual(response.json()['payroll_resync']['daily_updated'], 1)
        txn = EmployeeTransaction.objects.get(employee=hourly)
        self.assertEqual(txn.amount, 1200.0)
        self.assertIn('Overtime', txn.desc)
        hourly.refresh_from_db()
        self.assertEqual(hourly.due, 1200.0)

        # Moving the holiday off that day puts it back to the normal rate.
        holiday_id = response.json()['holiday']['id']
        self.client.put(
            f'/enterprise/api/holidays/{holiday_id}/', {'date': str(self.working[3])}, format='json'
        )
        self.assertEqual(EmployeeTransaction.objects.get(employee=hourly).amount, 800.0)
        hourly.refresh_from_db()
        self.assertEqual(hourly.due, 800.0)

    def test_renaming_holiday_does_not_repost(self):
        response = self.client.post(
            '/enterprise/api/holidays/', {'name': 'Festival', 'date': str(self.working[1])}, format='json'
        )
        holiday_id = response.json()['holiday']['id']
        response = self.client.put(f'/enterprise/api/holidays/{holiday_id}/', {'name': 'Big Festival'}, format='json')
        self.assertIsNone(response.json()['payroll_resync'])


class MonthlySalaryUnpostTests(MonthlySalaryFixture):
    """Undoing a monthly run removes its entries and restores the balance."""

    def test_unpost_removes_salary_and_deduction_and_restores_due(self):
        self.employee.due = 500.0  # e.g. an earlier balance
        self.employee.save()
        self._make_present(self.working[0])
        post_monthly_absence_salary(self.employee, self.year, self.month)
        self.employee.refresh_from_db()
        self.assertNotEqual(self.employee.due, 500.0)
        manual = EmployeeTransaction.objects.create(
            employee=self.employee, amount=-100.0, date=date(2026, 5, 20), enterprise=self.enterprise, desc='Advance',
        )
        self.employee.refresh_from_db()
        due_with_manual = self.employee.due

        response = self.client.post(
            '/transaction/api/salary/unpost-monthly/', {'year': self.year, 'month': self.month}, format='json'
        )
        self.assertEqual(response.status_code, 200, response.content)
        body = response.json()
        self.assertEqual(body['unposted_employees'], 1)
        self.assertEqual(body['removed_transactions'], 2)

        self.assertFalse(EmployeeTransaction.objects.filter(employee=self.employee, monthly_salary=True).exists())
        self.assertTrue(EmployeeTransaction.objects.filter(id=manual.id).exists())
        self.employee.refresh_from_db()
        self.assertEqual(self.employee.due, round(due_with_manual - body['reversed_amount'], 2))
        self.assertEqual(self.employee.due, 500.0)  # back to the balance before posting

        preview = self.client.get(
            '/transaction/api/salary/preview/', {'year': self.year, 'month': self.month, 'date_format': 'ad'}
        ).json()
        self.assertEqual(preview['rows'][0]['status'], 'ready')

    def test_unpost_single_employee_leaves_others(self):
        other = Employee.objects.create(
            employee_code='P801', name='Other Person', enterprise=self.enterprise,
            salary_type='fixed_monthly', monthly_salary=20000.0, due=0,
        )
        post_monthly_absence_salary(self.employee, self.year, self.month)
        post_monthly_absence_salary(other, self.year, self.month)

        response = self.client.post(
            '/transaction/api/salary/unpost-monthly/',
            {'year': self.year, 'month': self.month, 'employee_id': other.id},
            format='json',
        )
        self.assertEqual(response.json()['unposted_employees'], 1)
        self.assertFalse(EmployeeTransaction.objects.filter(employee=other, monthly_salary=True).exists())
        self.assertTrue(EmployeeTransaction.objects.filter(employee=self.employee, monthly_salary=True).exists())
        other.refresh_from_db()
        self.assertEqual(other.due, 0)

    def test_unpost_only_touches_the_requested_month(self):
        post_monthly_absence_salary(self.employee, self.year, self.month)
        post_monthly_absence_salary(self.employee, self.year, self.month + 1)
        self.client.post('/transaction/api/salary/unpost-monthly/', {'year': self.year, 'month': self.month}, format='json')
        remaining = EmployeeTransaction.objects.filter(employee=self.employee, monthly_salary=True)
        self.assertTrue(remaining.exists())
        self.assertTrue(all('June 2026' in t.desc for t in remaining))


class HourlyRateFixture(MonthlySalaryFixture):
    """Hourly-rate deduction: salary / basis days per absent day, and
    salary / basis / shift hours per hour short. Shift is the default
    09:00-18:00 (9h). Salary 31000 with a basis of 31 gives Rs. 1000/day and
    Rs. 111.11/hour (1000/540 per minute)."""

    def setUp(self):
        super().setUp()
        self.employee.monthly_salary = 31000.0
        self.employee.deduction_method = 'hourly_rate'
        self.employee.deduction_working_days_mode = 'manual'
        self.employee.deduction_working_days = 31
        self.employee.deduction_grace_hours = 0  # grace is covered by HourlyDeductionGraceTests
        self.employee.save()

    def _punch(self, day, check_in, check_out=None):
        from attendance.models import DailyAttendance

        tz = timezone.get_current_timezone()

        def at(hm):
            hour, minute = map(int, hm.split(':'))
            return timezone.make_aware(datetime.combine(day, datetime.min.time().replace(hour=hour, minute=minute)), tz)

        DailyAttendance.objects.update_or_create(
            employee=self.employee,
            attendance_date=day,
            defaults={
                'first_check_in': at(check_in),
                'last_check_out': at(check_out) if check_out else None,
                'present': True,
                'worked_minutes': 0,
            },
        )

    def _full_month_except(self, *skip):
        for day in self.working:
            if day not in skip:
                self._punch(day, '09:00', '18:00')

    def _calc(self):
        from .services import compute_monthly_salary

        return compute_monthly_salary(self.employee, self.year, self.month)



class HourlyRateDeductionTests(HourlyRateFixture):
    """Rates and day rules with no grace (grace 0)."""

    def test_full_attendance_has_no_deduction(self):
        self._full_month_except()
        calc = self._calc()
        self.assertEqual((calc['deduction'], calc['net']), (0.0, 31000.0))
        self.assertEqual((calc['per_day_rate'], calc['per_hour_rate']), (1000.0, 111.11))

    def test_one_absent_day_deducts_salary_over_basis(self):
        self._full_month_except(self.working[3])
        calc = self._calc()
        self.assertEqual(calc['absent_days'], 1)
        self.assertEqual(calc['absence_deduction'], 1000.0)
        self.assertEqual(calc['deduction'], 1000.0)
        self.assertEqual(calc['net'], 30000.0)

    def test_two_hours_short_deducts_two_hours_at_hourly_rate(self):
        self._full_month_except(self.working[4])
        self._punch(self.working[4], '09:00', '16:00')  # 7h of a 9h shift
        calc = self._calc()
        self.assertEqual(calc['short_minutes'], 120)
        self.assertEqual(calc['shortfall_deduction'], 222.22)  # 31000 / 31 / 9 * 2
        self.assertEqual(calc['deduction'], 222.22)
        self.assertEqual(calc['short_days'], [{'date': self.working[4].isoformat(), 'short_minutes': 120}])

    def test_absence_and_short_time_add_up(self):
        self._full_month_except(self.working[3], self.working[4])
        self._punch(self.working[4], '09:00', '16:00')
        self.assertEqual(self._calc()['deduction'], 1222.22)

    def test_late_arrival_made_up_by_staying_late_is_not_deducted(self):
        self._full_month_except(self.working[5])
        self._punch(self.working[5], '09:30', '18:30')
        self.assertEqual(self._calc()['deduction'], 0.0)

    def test_minutes_are_counted_exactly(self):
        self._full_month_except(self.working[5])
        self._punch(self.working[5], '09:17', '18:00')  # 17 minutes short
        calc = self._calc()
        self.assertEqual(calc['short_minutes'], 17)
        self.assertEqual(calc['deduction'], round(17 * 31000 / 31 / 540, 2))  # 31.48

    def test_breaks_are_not_subtracted(self):
        from attendance.models import DailyAttendance

        self._full_month_except()
        # worked_minutes (which excludes breaks) is ignored; only check-in -> check-out counts.
        DailyAttendance.objects.filter(employee=self.employee, attendance_date=self.working[6]).update(worked_minutes=420)
        self.assertEqual(self._calc()['deduction'], 0.0)

    def test_missing_check_out_is_not_deducted_but_reported(self):
        self._full_month_except(self.working[7])
        self._punch(self.working[7], '09:00')
        calc = self._calc()
        self.assertEqual(calc['deduction'], 0.0)
        self.assertEqual(calc['incomplete_days'], [self.working[7].isoformat()])

    def _leave(self, day, duration, paid=True):
        from leave.models import LeaveRequest, LeaveType

        leave_type, _ = LeaveType.objects.get_or_create(
            enterprise=self.enterprise, code='PL' if paid else 'UL',
            defaults={'name': 'Paid' if paid else 'Unpaid', 'is_paid': paid},
        )
        LeaveRequest.objects.create(
            enterprise=self.enterprise, employee=self.employee, leave_type=leave_type,
            start_date=day, end_date=day, leave_duration=duration, status='approved',
            days=1 if duration == 'full' else 0.5,
        )

    def test_paid_full_leave_is_not_deducted(self):
        self._full_month_except(self.working[8])
        self._leave(self.working[8], 'full')
        self.assertEqual(self._calc()['deduction'], 0.0)

    def test_unpaid_leave_is_deducted_like_an_absence(self):
        self._full_month_except(self.working[8])
        self._leave(self.working[8], 'full', paid=False)
        self.assertEqual(self._calc()['deduction'], 1000.0)

    def test_paid_half_leave_expects_half_the_shift(self):
        self._full_month_except(self.working[9], self.working[10], self.working[11])
        self._leave(self.working[9], 'am')
        self._punch(self.working[9], '13:30', '18:00')  # 4.5h = half shift: nothing short
        self._leave(self.working[10], 'pm')
        self._punch(self.working[10], '09:00', '12:00')  # 3h of 4.5h: 1.5h short
        self._leave(self.working[11], 'am')  # half leave, but absent for the other half
        calc = self._calc()
        self.assertEqual(calc['short_minutes'], 90)
        self.assertEqual(calc['shortfall_deduction'], 166.67)  # 1000 / 9 * 1.5
        self.assertEqual(calc['absent_days'], 0.5)
        self.assertEqual(calc['absence_deduction'], 500.0)
        self.assertEqual(calc['deduction'], 666.67)

    def test_auto_basis_uses_working_days_in_month(self):
        self.employee.deduction_working_days_mode = 'auto'
        self.employee.save()
        self._full_month_except(self.working[3])
        calc = self._calc()
        self.assertEqual(calc['working_days_basis'], len(self.working))
        self.assertEqual(calc['deduction'], round(31000 / len(self.working), 2))

    def test_deduction_is_capped_at_monthly_salary(self):
        self.employee.deduction_working_days = 1
        self.employee.save()
        calc = self._calc()  # absent every working day at 31000/day
        self.assertTrue(calc['capped'])
        self.assertEqual((calc['deduction'], calc['net']), (31000.0, 0.0))

    def test_weekend_and_holiday_absence_never_deducts(self):
        from attendance.models import Holiday

        self._full_month_except(self.working[12])
        Holiday.objects.create(enterprise=self.enterprise, name='Festival', date=self.working[12])
        self.assertEqual(self._calc()['deduction'], 0.0)

    def test_posting_records_hourly_deduction_and_undo_restores(self):
        self._full_month_except(self.working[3], self.working[4])
        self._punch(self.working[4], '09:00', '16:00')
        post_monthly_absence_salary(self.employee, self.year, self.month)
        deduction = EmployeeTransaction.objects.get(employee=self.employee, amount__lt=0)
        self.assertEqual(deduction.amount, -1222.22)
        self.assertTrue(deduction.desc.startswith('Salary deduction for May 2026: 1 absent day'))
        self.assertIn('2h 00m short', deduction.desc)
        self.assertIn('31 working days, 9h shift', deduction.desc)
        self.employee.refresh_from_db()
        self.assertEqual(self.employee.due, 29777.78)

        preview = self.client.get(
            '/transaction/api/salary/preview/', {'year': self.year, 'month': self.month, 'date_format': 'ad'}
        ).json()['rows'][0]
        self.assertEqual((preview['deduction'], preview['status']), (1222.22, 'posted'))

        self.client.post('/transaction/api/salary/unpost-monthly/', {'year': self.year, 'month': self.month}, format='json')
        self.employee.refresh_from_db()
        self.assertEqual(self.employee.due, 0)

    def test_absent_days_method_is_unchanged(self):
        self.employee.deduction_method = 'absent_days'
        self.employee.save()
        self._full_month_except(self.working[3], self.working[4])
        self._punch(self.working[4], '09:00', '16:00')  # short day is present: no deduction here
        calc = self._calc()
        self.assertEqual(calc['absent_days'], 1)
        self.assertEqual(calc['deduction'], round(round(31000 / len(self.working), 2), 2))


class DeductionSettingsAPITests(MonthlySalaryFixture):
    def _put(self, data):
        return self.client.put(f'/enterprise/api/employees/{self.employee.id}/', data, format='json')

    def test_saves_and_returns_deduction_settings(self):
        response = self._put({
            'deduction_method': 'hourly_rate',
            'deduction_working_days_mode': 'manual',
            'deduction_working_days': 31,
        })
        self.assertEqual(response.status_code, 200, response.content)
        self.employee.refresh_from_db()
        self.assertEqual(
            (self.employee.deduction_method, self.employee.deduction_working_days_mode, self.employee.deduction_working_days),
            ('hourly_rate', 'manual', 31),
        )
        detail = self.client.get(f'/enterprise/api/employees/{self.employee.id}/').json()
        detail = detail.get('employee', detail)
        self.assertEqual(detail['deduction_method'], 'hourly_rate')
        self.assertEqual(detail['deduction_working_days'], 31)

    def test_rejects_bad_values(self):
        for bad in (
            {'deduction_method': 'weekly'},
            {'deduction_working_days_mode': 'sometimes'},
            {'deduction_working_days_mode': 'manual'},  # no number entered
            {'deduction_working_days_mode': 'manual', 'deduction_working_days': 0},
            {'deduction_working_days_mode': 'manual', 'deduction_working_days': 32},
            {'deduction_working_days_mode': 'manual', 'deduction_working_days': 30.5},
            {'deduction_working_days_mode': 'manual', 'deduction_working_days': 'abc'},
            {'deduction_method': 'hourly_rate', 'arrival_time': '18:00', 'departure_time': '09:00'},
        ):
            response = self._put(bad)
            self.assertEqual(response.status_code, 400, (bad, response.content))
        self.employee.refresh_from_db()
        self.assertEqual(self.employee.deduction_method, 'absent_days')  # unchanged from the fixture
        self.assertEqual(self.employee.deduction_working_days_mode, 'auto')


class HourlyDeductionGraceTests(HourlyRateFixture):
    """Grace hours: the month's accumulated short time up to the grace is free;
    only the excess is deducted. Default grace = one shift (9h here)."""

    def setUp(self):
        super().setUp()
        self.employee.deduction_grace_hours = None
        self.employee.save()

    def _short_days(self, n, check_out='16:00'):
        """n working days of 2h short (09:00-16:00), the rest of the month full."""
        days = self.working[3:3 + n]
        self._full_month_except(*days)
        for day in days:
            self._punch(day, '09:00', check_out)

    def test_default_grace_is_one_shift(self):
        self._short_days(4)  # 8h short <= 9h grace
        calc = self._calc()
        self.assertEqual((calc['grace_minutes'], calc['grace_mode']), (540, 'default'))
        self.assertEqual(calc['short_minutes'], 480)
        self.assertEqual((calc['charged_short_minutes'], calc['deduction']), (0, 0.0))

    def test_short_exactly_equal_to_grace_is_free(self):
        self.employee.deduction_grace_hours = 6
        self.employee.save()
        self._short_days(3)  # exactly 6h
        self.assertEqual(self._calc()['deduction'], 0.0)

    def test_only_excess_over_default_grace_is_deducted(self):
        self._short_days(5)  # 10h short - 9h grace = 1h
        calc = self._calc()
        self.assertEqual(calc['charged_short_minutes'], 60)
        self.assertEqual(calc['deduction'], 111.11)  # 31000 / 31 / 9

    def test_custom_grace(self):
        self.employee.deduction_grace_hours = 2.5
        self.employee.save()
        self._short_days(2)  # 4h short - 2.5h = 1.5h
        calc = self._calc()
        self.assertEqual((calc['grace_minutes'], calc['grace_mode']), (150, 'custom'))
        self.assertEqual(calc['charged_short_minutes'], 90)
        self.assertEqual(calc['deduction'], 166.67)

    def test_default_grace_follows_the_shift(self):
        from datetime import time

        self.employee.arrival_time = time(10, 0)
        self.employee.departure_time = time(16, 0)  # 6h shift -> 6h grace
        self.employee.save()
        days = self.working[3:6]
        self._full_month_except(*days)  # full days are 09:00-18:00, over 6h
        for day in days:
            self._punch(day, '10:00', '13:30')  # 2.5h short x 3 = 7.5h
        calc = self._calc()
        self.assertEqual(calc['grace_minutes'], 360)
        self.assertEqual(calc['charged_short_minutes'], 90)
        self.assertEqual(calc['deduction'], round(90 * 31000 / 31 / 360, 2))  # 250.0

    def test_extra_hours_do_not_offset_another_days_shortfall(self):
        self.employee.deduction_grace_hours = 0
        self.employee.save()
        self._full_month_except(self.working[3], self.working[4])
        self._punch(self.working[3], '07:00', '20:00')  # 4h extra: not credited
        self._punch(self.working[4], '09:00', '16:00')  # 2h short
        self.assertEqual(self._calc()['deduction'], 222.22)

    def test_grace_does_not_cover_absences(self):
        self._full_month_except(self.working[3])
        self.assertEqual(self._calc()['deduction'], 1000.0)

    def test_description_shows_grace(self):
        self._short_days(5)
        post_monthly_absence_salary(self.employee, self.year, self.month)
        desc = EmployeeTransaction.objects.get(employee=self.employee, amount__lt=0).desc
        self.assertIn('10h 00m short − 9h 00m grace = 1h 00m × Rs. 111.11/hr = Rs. 111.11', desc)

    def test_absence_with_short_time_within_grace(self):
        self._full_month_except(*self.working[3:6])  # day 5 absent
        for day in self.working[3:5]:
            self._punch(day, '09:00', '16:00')
        post_monthly_absence_salary(self.employee, self.year, self.month)
        txn = EmployeeTransaction.objects.get(employee=self.employee, amount__lt=0)
        self.assertEqual(txn.amount, -1000.0)
        self.assertIn('4h 00m short, within 9h 00m grace', txn.desc)


class GraceHoursAPITests(MonthlySalaryFixture):
    def _put(self, data):
        return self.client.put(f'/enterprise/api/employees/{self.employee.id}/', data, format='json')

    def test_set_and_clear_grace(self):
        self.assertEqual(self._put({'deduction_grace_hours': 4.5}).status_code, 200)
        self.employee.refresh_from_db()
        self.assertEqual(self.employee.deduction_grace_hours, 4.5)
        self.assertEqual(self._put({'deduction_grace_hours': 0}).status_code, 200)
        self.employee.refresh_from_db()
        self.assertEqual(self.employee.deduction_grace_hours, 0)
        self.assertEqual(self._put({'deduction_grace_hours': ''}).status_code, 200)
        self.employee.refresh_from_db()
        self.assertIsNone(self.employee.deduction_grace_hours)

    def test_rejects_bad_grace(self):
        for bad in (-1, 'abc', 745, 'nan'):
            self.assertEqual(self._put({'deduction_grace_hours': bad}).status_code, 400, bad)


class PayrollIsolationTests(MonthlySalaryFixture):
    """Changing one person and re-posting / undoing must not touch anyone else:
    same ledger rows (ids, amounts, dates, text) and same balance."""

    POST = '/transaction/api/salary/post-monthly/'
    UNPOST = '/transaction/api/salary/unpost-monthly/'

    def setUp(self):
        super().setUp()
        self.other_branch = Branch.objects.create(enterprise=self.enterprise, name='Other')
        self.bob = Employee.objects.create(
            employee_code='P801', name='Bob', enterprise=self.enterprise, branch=self.branch,
            salary_type='fixed_monthly', monthly_salary=20000.0, due=0,
        )
        self.cat = Employee.objects.create(
            employee_code='P802', name='Cat', enterprise=self.enterprise, branch=self.other_branch,
            salary_type='fixed_monthly', monthly_salary=25000.0, due=0,
            deduction_method='hourly_rate', deduction_grace_hours=0,
        )
        # Everyone present on every working day except one each, so all have deductions.
        for emp in (self.employee, self.bob, self.cat):
            for day in self.working[1:]:
                self._present(emp, day)
        # A payment to Bob outside payroll must never be touched.
        self.client.post('/transaction/api/transactions/', {
            'employee_id': self.bob.id, 'amount': -5000, 'desc': 'Advance', 'date': '2026-05-10',
        }, format='json')
        self.bob_payment = EmployeeTransaction.objects.filter(employee=self.bob, monthly_salary=False).first()

    def _present(self, emp, day, check_out_hour=18):
        from attendance.models import DailyAttendance

        tz = timezone.get_current_timezone()
        DailyAttendance.objects.update_or_create(
            employee=emp, attendance_date=day,
            defaults={
                'first_check_in': timezone.make_aware(datetime.combine(day, datetime.min.time().replace(hour=9)), tz),
                'last_check_out': timezone.make_aware(datetime.combine(day, datetime.min.time().replace(hour=check_out_hour)), tz),
                'present': True,
            },
        )

    def _snapshot(self, emp):
        emp.refresh_from_db()
        rows = list(
            EmployeeTransaction.objects.filter(employee=emp).order_by('id').values_list('id', 'amount', 'date', 'desc')
        )
        return emp.due, rows

    def _post(self, **extra):
        response = self.client.post(self.POST, {'year': self.year, 'month': self.month, 'date_format': 'ad', **extra}, format='json')
        self.assertEqual(response.status_code, 200, response.content)
        return response.json()

    def _post_all_then_backdate(self):
        self._post()
        # Pretend the run happened on June 1 so any re-dating would show up.
        EmployeeTransaction.objects.filter(monthly_salary=True).update(date=date(2026, 6, 1))
        return {emp.id: self._snapshot(emp) for emp in (self.employee, self.bob, self.cat)}

    def test_setup_has_entries_for_everyone(self):
        before = self._post_all_then_backdate()
        for emp in (self.employee, self.bob, self.cat):
            self.assertGreaterEqual(len(before[emp.id][1]), 2)
        self.assertIsNotNone(self.bob_payment)

    def test_repost_one_after_attendance_change_leaves_others_alone(self):
        before = self._post_all_then_backdate()
        self._present(self.employee, self.working[0])  # fix the one absence
        result = self._post(employee_id=self.employee.id)
        self.assertEqual(result['processed_employees'], 1)
        self.assertEqual(self._snapshot(self.bob), before[self.bob.id])
        self.assertEqual(self._snapshot(self.cat), before[self.cat.id])
        due, rows = self._snapshot(self.employee)
        self.assertEqual(due, 30000.0)
        self.assertNotEqual(rows, before[self.employee.id][1])

    def test_repost_one_after_settings_change_leaves_others_alone(self):
        before = self._post_all_then_backdate()
        self.client.put(f'/enterprise/api/employees/{self.employee.id}/', {
            'monthly_salary': 40000, 'deduction_method': 'hourly_rate', 'deduction_grace_hours': 0,
        }, format='json')
        self._post(employee_id=self.employee.id)
        self.assertEqual(self._snapshot(self.bob), before[self.bob.id])
        self.assertEqual(self._snapshot(self.cat), before[self.cat.id])

    def test_repost_keeps_original_posting_date(self):
        self._post_all_then_backdate()
        self._present(self.employee, self.working[0])
        self._post(employee_id=self.employee.id)
        dates = set(EmployeeTransaction.objects.filter(employee=self.employee, monthly_salary=True).values_list('date', flat=True))
        self.assertEqual(dates, {date(2026, 6, 1)})

    def test_undo_one_leaves_others_alone(self):
        before = self._post_all_then_backdate()
        response = self.client.post(self.UNPOST, {'year': self.year, 'month': self.month, 'employee_id': self.employee.id}, format='json')
        self.assertEqual(response.json()['unposted_employees'], 1)
        self.assertEqual(self._snapshot(self.bob), before[self.bob.id])
        self.assertEqual(self._snapshot(self.cat), before[self.cat.id])
        self.assertEqual(self._snapshot(self.employee), (0, []))

    def test_deleting_one_persons_manual_punch_then_reposting_leaves_others_alone(self):
        from attendance.models import DailyAttendance

        DailyAttendance.objects.filter(employee=self.employee, attendance_date=self.working[0]).delete()
        self.client.post('/attendance/api/attendance/manual-punch/', {
            'employee_ids': [self.employee.id], 'date': self.working[0].isoformat(),
            'check_in': '09:00', 'check_out': '18:00',
        }, format='json')
        before = self._post_all_then_backdate()
        punches = self.client.get('/attendance/api/attendance/manual-punches/', {
            'start_date': self.working[0].isoformat(), 'end_date': self.working[0].isoformat(),
        }).json()['results']
        self.assertEqual(len(punches), 2)
        for punch in punches:
            self.assertEqual(self.client.delete(f"/attendance/api/attendance/manual-punches/{punch['id']}/").status_code, 200)
        self.assertEqual(self._snapshot(self.bob), before[self.bob.id])
        self.assertEqual(self._snapshot(self.cat), before[self.cat.id])
        self._post(employee_id=self.employee.id)
        self.assertEqual(self._snapshot(self.bob), before[self.bob.id])
        self.assertEqual(self._snapshot(self.cat), before[self.cat.id])

    def test_post_only_unposted_skips_people_already_posted(self):
        self._post(employee_id=self.bob.id)
        EmployeeTransaction.objects.filter(monthly_salary=True).update(date=date(2026, 6, 1))
        bob_before = self._snapshot(self.bob)
        self._present(self.bob, self.working[0])  # would change Bob's figures if re-posted
        result = self._post(only_unposted=True)
        self.assertEqual(result['processed_employees'], 2)
        self.assertEqual(result['skipped_already_posted'], 1)
        self.assertEqual(self._snapshot(self.bob), bob_before)
        self.assertTrue(EmployeeTransaction.objects.filter(employee=self.cat, monthly_salary=True).exists())

    def test_branch_filter_limits_posting_and_undo(self):
        result = self._post(branch_id=self.other_branch.id)
        self.assertEqual([r['employee_id'] for r in result['results']], [self.cat.id])
        self.assertFalse(EmployeeTransaction.objects.filter(employee__in=[self.employee, self.bob], monthly_salary=True).exists())

        before = self._post_all_then_backdate()
        response = self.client.post(self.UNPOST, {'year': self.year, 'month': self.month, 'branch_id': self.branch.id}, format='json')
        self.assertEqual(response.json()['unposted_employees'], 2)
        self.assertEqual(self._snapshot(self.cat), before[self.cat.id])
        self.assertEqual(self._snapshot(self.bob)[1], [(self.bob_payment.id, -5000.0, date(2026, 5, 10), 'Advance')])

    def test_department_filter_limits_posting(self):
        result = self._post(department_id=self.department.id)
        self.assertEqual([r['employee_id'] for r in result['results']], [self.employee.id])

    def test_bad_or_foreign_filter_is_rejected_and_nothing_posted(self):
        foreign = Enterprise.objects.create(name='Elsewhere')
        foreign_branch = Branch.objects.create(enterprise=foreign, name='X')
        for extra in ({'branch_id': foreign_branch.id}, {'branch_id': 'abc'}, {'department_id': 999999}):
            response = self.client.post(self.POST, {'year': self.year, 'month': self.month, **extra}, format='json')
            self.assertEqual(response.status_code, 400, extra)
            response = self.client.post(self.UNPOST, {'year': self.year, 'month': self.month, **extra}, format='json')
            self.assertEqual(response.status_code, 400, extra)
        self.assertFalse(EmployeeTransaction.objects.filter(monthly_salary=True).exists())


class HourlyDeductionDefaultTests(MonthlySalaryFixture):
    def test_new_employees_default_to_hourly_rate_deduction(self):
        response = self.client.post('/enterprise/api/employees/create/', {
            'name': 'Newbie', 'employee_code': 'N1', 'salary_type': 'fixed_monthly', 'monthly_salary': 10000,
            'enterprise_id': self.enterprise.id, 'branch_id': self.branch.id,
        }, format='json')
        self.assertIn(response.status_code, (200, 201), response.content)
        newbie = Employee.objects.get(employee_code='N1', enterprise=self.enterprise)
        self.assertEqual(newbie.deduction_method, 'hourly_rate')
        self.assertEqual(Employee(name='x').deduction_method, 'hourly_rate')

    def test_migration_switches_old_default_but_not_overnight_shifts(self):
        import importlib
        from datetime import time

        from django.apps import apps

        migration = importlib.import_module('enterprise.migrations.0013_deduction_hourly_by_default')
        day = Employee.objects.create(name='Day', employee_code='D1', enterprise=self.enterprise,
                                      deduction_method='absent_days')
        night = Employee.objects.create(name='Night', employee_code='D2', enterprise=self.enterprise,
                                        deduction_method='absent_days',
                                        arrival_time=time(22, 0), departure_time=time(6, 0))
        migration.switch_existing_to_hourly(apps, None)
        day.refresh_from_db()
        night.refresh_from_db()
        self.assertEqual(day.deduction_method, 'hourly_rate')
        self.assertEqual(night.deduction_method, 'absent_days')

    def test_overnight_shift_falls_back_to_per_absent_day(self):
        from datetime import time

        from .services import compute_monthly_salary

        self.employee.deduction_method = 'hourly_rate'
        self.employee.arrival_time = time(22, 0)
        self.employee.departure_time = time(6, 0)
        self.employee.save()
        calc = compute_monthly_salary(self.employee, self.year, self.month)
        self.assertEqual(calc['deduction_method'], 'absent_days')
        self.assertEqual(calc['absent_days'], len(self.working))
