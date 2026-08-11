from datetime import datetime, date

from django.contrib.auth import get_user_model
from django.test import TestCase
from django.utils import timezone
from rest_framework.test import APIClient

from attendance.models import AttendanceEvent
from attendance.services import record_device_event
from enterprise.models import Employee, Enterprise, Branch, Department

from .models import EmployeeTransaction


class EmployeeTransactionPostingTests(TestCase):
    def setUp(self):
        self.client = APIClient()
        self.enterprise = Enterprise.objects.create(name='Test Enterprise')
        self.branch = Branch.objects.create(enterprise=self.enterprise, name='Main')
        self.department = Department.objects.create(
            enterprise=self.enterprise,
            branch=self.branch,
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
            is_hourly=True,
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
        self.employee.is_hourly = False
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
            branch=self.branch,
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
            is_hourly=True,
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
            is_hourly=True,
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
