from datetime import date, timedelta

from django.contrib.auth import get_user_model
from django.test import TestCase
from rest_framework.test import APIClient

from attendance.models import Holiday
from enterprise.models import Branch, Department, Employee, Enterprise

from .models import LeaveBalance, LeaveRequest, LeaveType

User = get_user_model()


class LeaveBase(TestCase):
    def setUp(self):
        self.enterprise = Enterprise.objects.create(name='Acme HR')
        self.branch = Branch.objects.create(enterprise=self.enterprise, name='Head Office')
        self.department = Department.objects.create(enterprise=self.enterprise, name='Operations')

        self.admin_user = User.objects.create_user(
            username='admin', email='admin@example.com', password='pw', name='Admin', is_staff=True
        )
        self.admin = Employee.objects.create(
            user=self.admin_user,
            enterprise=self.enterprise,
            branch=self.branch,
            department=self.department,
            employee_code='ADM001',
            name='Admin',
            role='admin',
        )

        self.emp_user = User.objects.create_user(
            username='jane', email='jane@example.com', password='pw', name='Jane'
        )
        self.employee = Employee.objects.create(
            user=self.emp_user,
            enterprise=self.enterprise,
            branch=self.branch,
            department=self.department,
            employee_code='EMP001',
            name='Jane Doe',
            role='employee',
        )

        self.leave_type = LeaveType.objects.create(
            enterprise=self.enterprise,
            name='Casual Leave',
            code='CL',
            default_days=10,
        )

        self.admin_client = APIClient()
        self.admin_client.force_authenticate(user=self.admin_user)
        self.emp_client = APIClient()
        self.emp_client.force_authenticate(user=self.emp_user)

    def _submit(self, employee=None, **payload):
        """Admin submits a leave request on behalf of an employee."""
        data = {'employee_id': (employee or self.employee).id, 'leave_type_id': self.leave_type.id}
        data.update(payload)
        return self.admin_client.post('/leave/api/leave/requests/', data, format='json')


class LeaveTypeTests(LeaveBase):
    def test_admin_can_list_types(self):
        response = self.admin_client.get('/leave/api/leave/types/')
        self.assertEqual(response.status_code, 200, response.content)
        self.assertEqual(len(response.json()['leave_types']), 1)

    def test_admin_can_create_type(self):
        response = self.admin_client.post(
            '/leave/api/leave/types/create/',
            {'name': 'Sick Leave', 'code': 'SL', 'default_days': 12},
            format='json',
        )
        self.assertEqual(response.status_code, 201, response.content)
        self.assertEqual(LeaveType.objects.filter(enterprise=self.enterprise).count(), 2)

    def test_employee_cannot_create_type(self):
        response = self.emp_client.post(
            '/leave/api/leave/types/create/', {'name': 'Sick', 'code': 'SL'}, format='json'
        )
        self.assertEqual(response.status_code, 403)

    def test_employee_cannot_list_types(self):
        response = self.emp_client.get('/leave/api/leave/types/')
        self.assertEqual(response.status_code, 403)


class LeaveRequestTests(LeaveBase):
    def _mon_weekday(self, start):
        # Return the first weekday (Mon-Fri) on/after `start`.
        while start.weekday() >= 5:
            start += timedelta(days=1)
        return start

    def test_employee_cannot_create_request(self):
        response = self.emp_client.post(
            '/leave/api/leave/requests/',
            {
                'employee_id': self.employee.id,
                'leave_type_id': self.leave_type.id,
                'start_date': '2026-08-03',
            },
            format='json',
        )
        self.assertEqual(response.status_code, 403)

    def test_submit_full_day_and_approve_deducts_balance(self):
        mon = self._mon_weekday(date(2026, 8, 3))
        response = self._submit(
            start_date=str(mon),
            end_date=str(mon),
            leave_duration='full',
            reason='Personal',
        )
        self.assertEqual(response.status_code, 201, response.content)
        req_id = response.json()['request']['id']

        # Admin approves.
        approve = self.admin_client.post(
            f'/leave/api/leave/requests/{req_id}/action/',
            {'action': 'approve'},
            format='json',
        )
        self.assertEqual(approve.status_code, 200, approve.content)
        req = LeaveRequest.objects.get(id=req_id)
        self.assertEqual(req.status, 'approved')
        self.assertEqual(req.days, 1)

        balance = LeaveBalance.objects.get(employee=self.employee, leave_type=self.leave_type, year=mon.year)
        self.assertEqual(balance.allocated_days, 10)
        self.assertEqual(balance.used_days, 1)
        self.assertEqual(balance.available_days, 9)

    def test_only_working_days_consumed(self):
        # Fri + Sun are working days (Sun-Fri default); Sat between is free.
        friday = date(2026, 8, 7)
        sunday = date(2026, 8, 9)
        response = self._submit(start_date=str(friday), end_date=str(sunday))
        self.assertEqual(response.status_code, 201, response.content)
        req_id = response.json()['request']['id']
        approve = self.admin_client.post(
            f'/leave/api/leave/requests/{req_id}/action/', {'action': 'approve'}, format='json'
        )
        self.assertEqual(approve.status_code, 200, approve.content)
        self.assertEqual(LeaveRequest.objects.get(id=req_id).days, 2)

    def test_holiday_not_consumed(self):
        Holiday.objects.create(
            enterprise=self.enterprise, name='Company Day', date=date(2026, 8, 7)
        )
        thursday = date(2026, 8, 6)
        friday = date(2026, 8, 7)
        response = self._submit(start_date=str(thursday), end_date=str(friday))
        req_id = response.json()['request']['id']
        self.admin_client.post(
            f'/leave/api/leave/requests/{req_id}/action/', {'action': 'approve'}, format='json'
        )
        self.assertEqual(LeaveRequest.objects.get(id=req_id).days, 1)

    def test_half_day_consumes_half_day(self):
        mon = self._mon_weekday(date(2026, 8, 10))
        response = self._submit(start_date=str(mon), leave_duration='pm')
        self.assertEqual(response.status_code, 201, response.content)
        req_id = response.json()['request']['id']
        self.admin_client.post(
            f'/leave/api/leave/requests/{req_id}/action/', {'action': 'approve'}, format='json'
        )
        req = LeaveRequest.objects.get(id=req_id)
        self.assertEqual(req.days, 0.5)
        balance = LeaveBalance.objects.get(employee=self.employee, leave_type=self.leave_type, year=mon.year)
        self.assertEqual(balance.used_days, 0.5)

    def test_half_day_must_be_single_day(self):
        mon = self._mon_weekday(date(2026, 8, 10))
        response = self._submit(
            start_date=str(mon),
            end_date=str(mon + timedelta(days=1)),
            leave_duration='am',
        )
        self.assertEqual(response.status_code, 400, response.content)

    def test_overlap_rejected(self):
        mon = self._mon_weekday(date(2026, 8, 10))
        self._submit(start_date=str(mon), end_date=str(mon + timedelta(days=1)))
        response = self._submit(start_date=str(mon), end_date=str(mon))
        self.assertEqual(response.status_code, 400, response.content)
        self.assertIn('Overlaps', response.json()['error'])

    def test_approve_rejects_when_balance_insufficient(self):
        mon = self._mon_weekday(date(2026, 8, 10))
        # Allocate only 1 day.
        LeaveBalance.objects.create(
            enterprise=self.enterprise,
            employee=self.employee,
            leave_type=self.leave_type,
            year=2026,
            allocated_days=1,
        )
        response = self._submit(
            start_date=str(mon),
            end_date=str(mon + timedelta(days=4)),  # 5 working days
        )
        req_id = response.json()['request']['id']
        approve = self.admin_client.post(
            f'/leave/api/leave/requests/{req_id}/action/', {'action': 'approve'}, format='json'
        )
        self.assertEqual(approve.status_code, 400, approve.content)
        self.assertEqual(LeaveRequest.objects.get(id=req_id).status, 'pending')

    def test_reject_and_cancel(self):
        mon = self._mon_weekday(date(2026, 8, 10))
        response = self._submit(start_date=str(mon))
        req_id = response.json()['request']['id']

        reject = self.admin_client.post(
            f'/leave/api/leave/requests/{req_id}/action/',
            {'action': 'reject', 'reason': 'Busy week'},
            format='json',
        )
        self.assertEqual(reject.status_code, 200, reject.content)
        req = LeaveRequest.objects.get(id=req_id)
        self.assertEqual(req.status, 'rejected')
        self.assertEqual(req.rejected_reason, 'Busy week')
        self.assertFalse(LeaveBalance.objects.filter(employee=self.employee, used_days__gt=0).exists())

        # Cancel a rejected request is allowed by action endpoint.
        cancel = self.admin_client.post(
            f'/leave/api/leave/requests/{req_id}/action/', {'action': 'cancel'}, format='json'
        )
        self.assertEqual(cancel.status_code, 200, cancel.content)
        self.assertEqual(LeaveRequest.objects.get(id=req_id).status, 'cancelled')

    def test_cancel_approved_refunds_balance(self):
        mon = self._mon_weekday(date(2026, 8, 10))
        response = self._submit(start_date=str(mon))
        req_id = response.json()['request']['id']
        self.admin_client.post(
            f'/leave/api/leave/requests/{req_id}/action/', {'action': 'approve'}, format='json'
        )
        balance = LeaveBalance.objects.get(employee=self.employee, leave_type=self.leave_type, year=2026)
        self.assertEqual(balance.used_days, 1)

        self.admin_client.post(
            f'/leave/api/leave/requests/{req_id}/action/', {'action': 'cancel'}, format='json'
        )
        balance.refresh_from_db()
        self.assertEqual(balance.used_days, 0)

    def test_bs_date_accepted(self):
        # 2083-05-15 BS converts to an AD date.
        from attendance.date_utils import bs_to_ad

        expected = bs_to_ad(2083, 5, 15)
        response = self._submit(start_date='2083-05-15')
        self.assertEqual(response.status_code, 201, response.content)
        req = LeaveRequest.objects.get(id=response.json()['request']['id'])
        self.assertEqual(req.start_date, expected)
        self.assertIsNotNone(req.start_date_bs)

    def test_admin_sees_all_requests(self):
        other = Employee.objects.create(
            enterprise=self.enterprise, branch=self.branch, department=self.department,
            employee_code='EMP002', name='Bob',
        )
        LeaveRequest.objects.create(
            enterprise=self.enterprise,
            employee=other,
            leave_type=self.leave_type,
            start_date=date(2026, 8, 3),
            end_date=date(2026, 8, 3),
        )
        response = self.admin_client.get('/leave/api/leave/requests/admin/?year=2026')
        self.assertEqual(response.status_code, 200)
        self.assertEqual(len(response.json()['requests']), 1)

    def test_admin_cannot_create_for_other_enterprise_employee(self):
        other_ent = Enterprise.objects.create(name='Other')
        other_emp = Employee.objects.create(
            enterprise=other_ent, branch=self.branch, department=self.department,
            employee_code='EXT001', name='External',
        )
        response = self._submit(employee=other_emp, start_date='2026-08-03')
        self.assertEqual(response.status_code, 400, response.content)

    def test_employee_role_cannot_approve(self):
        mon = self._mon_weekday(date(2026, 8, 10))
        response = self._submit(start_date=str(mon))
        req_id = response.json()['request']['id']
        approve = self.emp_client.post(
            f'/leave/api/leave/requests/{req_id}/action/', {'action': 'approve'}, format='json'
        )
        self.assertEqual(approve.status_code, 403)


class LeaveReportIntegrationTests(LeaveBase):
    def _submit_and_approve(self, start, end=None, duration='full'):
        response = self._submit(
            start_date=str(start),
            end_date=str(end or start),
            leave_duration=duration,
        )
        self.assertEqual(response.status_code, 201, response.content)
        req_id = response.json()['request']['id']
        approve = self.admin_client.post(
            f'/leave/api/leave/requests/{req_id}/action/', {'action': 'approve'}, format='json'
        )
        self.assertEqual(approve.status_code, 200, approve.content)
        return req_id

    def test_monthly_summary_counts_leave_days_and_excludes_absent(self):
        # Mon 2026-08-03 and Tue 2026-08-04: full-day leave (2 working days).
        self._submit_and_approve(date(2026, 8, 3), date(2026, 8, 4))

        response = self.admin_client.get(
            '/attendance/api/reports/monthly-summary/?year=2026&month=8&employee_id=%d' % self.employee.id
        )
        self.assertEqual(response.status_code, 200, response.content)
        summary = response.json()['summary'][0]
        self.assertEqual(summary['leave_days'], 2)
        # August 2026 has 26 Sun-Fri working days; the two leave days are not absent.
        self.assertEqual(summary['working_days'], 26)
        self.assertEqual(summary['absent_working_days'], 24)

    def test_monthly_summary_counts_half_day(self):
        self._submit_and_approve(date(2026, 8, 3), duration='pm')
        response = self.admin_client.get(
            '/attendance/api/reports/monthly-summary/?year=2026&month=8&employee_id=%d' % self.employee.id
        )
        self.assertEqual(response.status_code, 200, response.content)
        self.assertEqual(response.json()['summary'][0]['leave_days'], 0.5)

    def test_detailed_report_marks_leave_days(self):
        self._submit_and_approve(date(2026, 8, 3), date(2026, 8, 4))
        self._submit_and_approve(date(2026, 8, 6), duration='am')

        response = self.admin_client.get(
            '/attendance/api/reports/monthly-summary-detailed/?year=2026&month=8&employee_id=%d' % self.employee.id
        )
        self.assertEqual(response.status_code, 200, response.content)
        row = response.json()['rows'][0]
        by_date = {d['attendance_date']: d for d in row['days']}
        self.assertEqual(by_date['2026-08-03']['leave'], 'full')
        self.assertEqual(by_date['2026-08-04']['leave'], 'full')
        self.assertEqual(by_date['2026-08-06']['leave'], 'am')
        # Unrelated day has no leave marker.
        self.assertIsNone(by_date['2026-08-10'].get('leave'))


class LeaveBalancesTests(LeaveBase):
    def test_admin_balances_initialised_from_default(self):
        # Approval initialises a balance row; admin sees it.
        mon = date(2026, 8, 3)
        self._submit(start_date=str(mon))
        req_id = LeaveRequest.objects.get(employee=self.employee).id
        self.admin_client.post(
            f'/leave/api/leave/requests/{req_id}/action/', {'action': 'approve'}, format='json'
        )
        response = self.admin_client.get('/leave/api/leave/balances/admin/?year=2026')
        self.assertEqual(response.status_code, 200)
        data = response.json()['balances']
        self.assertEqual(len(data), 1)
        self.assertEqual(data[0]['allocated_days'], 10)
        self.assertEqual(data[0]['available_days'], 9)

    def test_employee_cannot_list_balances(self):
        response = self.emp_client.get('/leave/api/leave/balances/admin/?year=2026')
        self.assertEqual(response.status_code, 403)

    def test_admin_adjust_allocated(self):
        response = self.admin_client.post(
            '/leave/api/leave/balances/adjust/',
            {
                'employee_id': self.employee.id,
                'leave_type_id': self.leave_type.id,
                'year': 2026,
                'allocated_days': 15,
            },
            format='json',
        )
        self.assertEqual(response.status_code, 200, response.content)
        balance = LeaveBalance.objects.get(employee=self.employee, leave_type=self.leave_type, year=2026)
        self.assertEqual(balance.allocated_days, 15)

    def test_admin_balance_list(self):
        self.admin_client.post(
            '/leave/api/leave/balances/adjust/',
            {
                'employee_id': self.employee.id,
                'leave_type_id': self.leave_type.id,
                'year': 2026,
                'allocated_days': 12,
            },
            format='json',
        )
        response = self.admin_client.get('/leave/api/leave/balances/admin/?year=2026')
        self.assertEqual(response.status_code, 200)
        self.assertEqual(len(response.json()['balances']), 1)


class PaidLeaveTransactionTests(LeaveBase):
    def setUp(self):
        super().setUp()
        # Hourly employee, 9:00-18:00 shift default -> daily rate = 9h x 100 = 900.
        self.employee.salary_type = 'hourly'
        self.employee.hourly_rate = 100
        self.employee.save(update_fields=['salary_type', 'hourly_rate'])
        self.leave_type.is_paid = True
        self.leave_type.save(update_fields=['is_paid'])

    def _approve(self, req_id):
        return self.admin_client.post(
            f'/leave/api/leave/requests/{req_id}/action/', {'action': 'approve'}, format='json'
        )

    def test_paid_leave_posts_transaction_on_approve(self):
        from transaction.models import EmployeeTransaction

        mon = date(2026, 8, 3)
        response = self._submit(start_date=str(mon), end_date=str(mon + timedelta(days=1)))
        self.assertEqual(response.status_code, 201, response.content)
        req_id = response.json()['request']['id']

        approve = self._approve(req_id)
        self.assertEqual(approve.status_code, 200, approve.content)
        self.assertEqual(approve.json()['request']['leave_paid_amount'], 1800)

        txn = EmployeeTransaction.objects.get(employee=self.employee)
        self.assertEqual(txn.amount, 1800)
        self.assertEqual(txn.date, mon)
        self.assertEqual(txn.leave_request_id, req_id)
        self.assertIn('Paid leave', txn.desc)
        self.employee.refresh_from_db()
        self.assertEqual(self.employee.due, 1800)

    def test_paid_leave_half_day_posts_half_amount(self):
        from transaction.models import EmployeeTransaction

        mon = date(2026, 8, 3)
        response = self._submit(start_date=str(mon), leave_duration='pm')
        req_id = response.json()['request']['id']
        approve = self._approve(req_id)
        self.assertEqual(approve.status_code, 200, approve.content)
        self.assertEqual(approve.json()['request']['leave_paid_amount'], 450)
        txn = EmployeeTransaction.objects.get(employee=self.employee)
        self.assertEqual(txn.amount, 450)
        self.employee.refresh_from_db()
        self.assertEqual(self.employee.due, 450)

    def test_unpaid_leave_posts_no_transaction(self):
        from transaction.models import EmployeeTransaction

        self.leave_type.is_paid = False
        self.leave_type.save(update_fields=['is_paid'])
        mon = date(2026, 8, 3)
        response = self._submit(start_date=str(mon))
        req_id = response.json()['request']['id']
        approve = self._approve(req_id)
        self.assertEqual(approve.status_code, 200, approve.content)
        self.assertFalse(EmployeeTransaction.objects.filter(employee=self.employee).exists())
        self.employee.refresh_from_db()
        self.assertEqual(self.employee.due or 0, 0)

    def test_non_hourly_paid_leave_posts_no_transaction(self):
        from transaction.models import EmployeeTransaction

        self.employee.salary_type = 'fixed_monthly'
        self.employee.save(update_fields=['salary_type'])
        mon = date(2026, 8, 3)
        response = self._submit(start_date=str(mon))
        req_id = response.json()['request']['id']
        self._approve(req_id)
        self.assertFalse(EmployeeTransaction.objects.filter(employee=self.employee).exists())
        self.employee.refresh_from_db()
        self.assertEqual(self.employee.due or 0, 0)

    def test_cancel_approved_paid_leave_reverses_transaction(self):
        from transaction.models import EmployeeTransaction

        mon = date(2026, 8, 3)
        response = self._submit(start_date=str(mon))
        req_id = response.json()['request']['id']
        self._approve(req_id)
        self.assertEqual(EmployeeTransaction.objects.filter(employee=self.employee).count(), 1)
        self.employee.refresh_from_db()
        self.assertEqual(self.employee.due, 900)

        cancel = self.admin_client.post(
            f'/leave/api/leave/requests/{req_id}/action/', {'action': 'cancel'}, format='json'
        )
        self.assertEqual(cancel.status_code, 200, cancel.content)
        self.assertFalse(EmployeeTransaction.objects.filter(employee=self.employee).exists())
        self.employee.refresh_from_db()
        self.assertEqual(self.employee.due, 0)
        balance = LeaveBalance.objects.get(employee=self.employee, leave_type=self.leave_type, year=2026)
        self.assertEqual(balance.used_days, 0)

    def test_statement_shows_leave_request_link(self):
        mon = date(2026, 8, 3)
        response = self._submit(start_date=str(mon))
        req_id = response.json()['request']['id']
        self._approve(req_id)

        statement = self.admin_client.get(
            '/transaction/api/transactions/?employee_id=%d&page=1' % self.employee.id
        )
        self.assertEqual(statement.status_code, 200, statement.content)
        txn = statement.json()['transactions'][0]
        self.assertEqual(txn['leave_request']['id'], req_id)
        self.assertEqual(txn['leave_request']['leave_type'], 'Casual Leave')
