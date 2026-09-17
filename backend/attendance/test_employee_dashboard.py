from datetime import timedelta

from django.contrib.auth import get_user_model
from django.test import TestCase
from django.utils import timezone
from rest_framework.test import APIClient

from attendance.date_utils import ad_to_bs, format_bs_date
from attendance.models import DailyAttendance
from enterprise.models import Branch, Department, Employee, Enterprise

User = get_user_model()


class EmployeeDashboardAPITests(TestCase):
    def setUp(self):
        self.enterprise = Enterprise.objects.create(name='Acme HR')
        self.branch = Branch.objects.create(enterprise=self.enterprise, name='Head Office')
        self.department = Department.objects.create(enterprise=self.enterprise, name='Operations')

        self.user = User.objects.create_user(
            username='employee',
            email='employee@example.com',
            password='password123',
            name='Jane Doe',
        )
        self.employee = Employee.objects.create(
            user=self.user,
            enterprise=self.enterprise,
            branch=self.branch,
            department=self.department,
            employee_code='EMP001',
            name='Jane Doe',
            role='employee',
        )
        self.client = APIClient()
        self.client.force_authenticate(user=self.user)

    def test_dashboard_shape(self):
        response = self.client.get('/attendance/api/employee-dashboard/')
        self.assertEqual(response.status_code, 200, response.content)
        data = response.json()
        self.assertEqual(data['employee']['name'], 'Jane Doe')
        self.assertIn('today_attendance', data)
        self.assertIn('present_days', data['stats'])
        self.assertIn('absent_days', data['stats'])
        self.assertIn('total_worked_hours', data['stats'])
        self.assertIn('current_month', data['stats'])
        self.assertEqual(len(data['recent_history']), 7)

    def test_stats_count_present_days(self):
        today = timezone.localdate()
        daily = DailyAttendance.objects.create(
            employee=self.employee,
            attendance_date=today,
            first_check_in=timezone.now(),
            last_check_out=timezone.now(),
            worked_minutes=480,
            present=True,
        )
        daily.attendance_date_bs = format_bs_date(*ad_to_bs(today))
        daily.save(update_fields=['attendance_date_bs'])

        response = self.client.get('/attendance/api/employee-dashboard/')
        data = response.json()
        self.assertEqual(data['stats']['present_days'], 1)
        self.assertEqual(data['stats']['total_worked_hours'], 8.0)
        self.assertEqual(data['today_attendance']['present'], True)

    def test_recent_history_entries(self):
        today = timezone.localdate()
        yest = today - timedelta(days=1)
        DailyAttendance.objects.create(
            employee=self.employee,
            attendance_date=yest,
            first_check_in=timezone.now() - timedelta(days=1),
            last_check_out=timezone.now() - timedelta(days=1),
            worked_minutes=300,
            present=True,
        )
        response = self.client.get('/attendance/api/employee-dashboard/')
        history = response.json()['recent_history']
        entry = next(h for h in history if h['attendance_date'] == str(yest))
        self.assertTrue(entry['present'])
        self.assertEqual(entry['worked_minutes'], 300)

    def test_unlinked_user_forbidden(self):
        orphan = User.objects.create_user(
            username='orphan', email='orphan@example.com', password='x', name='Orphan'
        )
        self.client.force_authenticate(user=orphan)
        response = self.client.get('/attendance/api/employee-dashboard/')
        self.assertEqual(response.status_code, 403)
