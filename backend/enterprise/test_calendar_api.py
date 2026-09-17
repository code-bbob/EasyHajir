from datetime import date

from django.contrib.auth import get_user_model
from django.test import TestCase
from rest_framework.test import APIClient

from attendance.models import Holiday

from .models import Branch, Department, Employee, Enterprise

User = get_user_model()


class HolidayWorkingDaysAPITests(TestCase):
    def setUp(self):
        self.enterprise = Enterprise.objects.create(name='Acme HR')
        self.branch = Branch.objects.create(enterprise=self.enterprise, name='Head Office')
        self.department = Department.objects.create(
            enterprise=self.enterprise,
            name='Operations',
        )

        self.user = User.objects.create_user(
            username='admin',
            email='admin@example.com',
            password='password123',
            name='Admin User',
            is_staff=True,
        )
        self.employee = Employee.objects.create(
            user=self.user,
            enterprise=self.enterprise,
            branch=self.branch,
            department=self.department,
            employee_code='EMP001',
            name='Admin User',
            role='admin',
        )
        self.client = APIClient()
        self.client.force_authenticate(user=self.user)

    def test_create_holiday_and_list(self):
        response = self.client.post(
            '/enterprise/api/holidays/',
            {
                'name': 'Dashain',
                'date': '2026-10-08',
                'holiday_type': 'public',
                'repeats_yearly': True,
            },
            format='json',
        )
        self.assertEqual(response.status_code, 201, response.content)
        self.assertEqual(response.json()['holiday']['name'], 'Dashain')
        self.assertIsNotNone(response.json()['holiday']['date_bs'])

        list_response = self.client.get('/enterprise/api/holidays/')
        self.assertEqual(list_response.status_code, 200)
        self.assertEqual(len(list_response.json()['holidays']), 1)

    def test_create_holiday_accepts_bs_date(self):
        # 2083-07-24 BS is roughly 2026-11-08 AD
        response = self.client.post(
            '/enterprise/api/holidays/',
            {'name': 'Tihar', 'date': '2083-07-24'},
            format='json',
        )
        self.assertEqual(response.status_code, 201, response.content)
        holiday = response.json()['holiday']
        self.assertEqual(holiday['name'], 'Tihar')
        # Should have been stored as an AD date whose BS round-trips to 2083-07-24
        self.assertEqual(holiday['date_bs'], '2083-07-24')

    def test_update_and_delete_holiday(self):
        holiday = Holiday.objects.create(
            enterprise=self.enterprise,
            name='Dashain',
            date=date(2026, 10, 8),
        )
        update = self.client.put(
            f'/enterprise/api/holidays/{holiday.id}/',
            {'name': 'Dashain 2083', 'repeats_yearly': True},
            format='json',
        )
        self.assertEqual(update.status_code, 200, update.content)
        holiday.refresh_from_db()
        self.assertEqual(holiday.name, 'Dashain 2083')
        self.assertTrue(holiday.repeats_yearly)

        delete = self.client.delete(f'/enterprise/api/holidays/{holiday.id}/')
        self.assertEqual(delete.status_code, 200)
        self.assertFalse(Holiday.objects.filter(id=holiday.id).exists())

    def test_holiday_scoped_to_own_enterprise(self):
        other = Enterprise.objects.create(name='Other')
        other_holiday = Holiday.objects.create(
            enterprise=other,
            name='Private',
            date=date(2026, 10, 8),
        )
        response = self.client.delete(f'/enterprise/api/holidays/{other_holiday.id}/')
        self.assertEqual(response.status_code, 404)

    def test_invalid_holiday_date_rejected(self):
        response = self.client.post(
            '/enterprise/api/holidays/',
            {'name': 'Bad', 'date': 'not-a-date'},
            format='json',
        )
        self.assertEqual(response.status_code, 400)

    def test_working_days_get_and_update_enterprise(self):
        get_response = self.client.get('/enterprise/api/working-days/')
        self.assertEqual(get_response.status_code, 200)
        data = get_response.json()
        self.assertEqual(data['enterprise_working_days'], [0, 1, 2, 3, 4, 6])

        update = self.client.post(
            '/enterprise/api/working-days/',
            {'working_days': [0, 1, 2, 3, 4, 5, 6]},
            format='json',
        )
        self.assertEqual(update.status_code, 200, update.content)
        self.enterprise.refresh_from_db()
        self.assertEqual(self.enterprise.working_days, [0, 1, 2, 3, 4, 5, 6])

    def test_working_days_update_department(self):
        update = self.client.post(
            '/enterprise/api/working-days/',
            {'working_days': [0, 1, 2, 3, 4], 'department_id': self.department.id},
            format='json',
        )
        self.assertEqual(update.status_code, 200, update.content)
        self.department.refresh_from_db()
        self.assertEqual(self.department.working_days, [0, 1, 2, 3, 4])

    def test_working_days_accepts_department_update_via_department_endpoint(self):
        update = self.client.put(
            f'/enterprise/api/departments/{self.department.id}/',
            {'working_days': [0, 1, 2, 3, 4, 6]},
            format='json',
        )
        self.assertEqual(update.status_code, 200, update.content)
        self.department.refresh_from_db()
        self.assertEqual(self.department.working_days, [0, 1, 2, 3, 4, 6])

    def test_working_days_get_includes_branches_and_departments(self):
        get_response = self.client.get('/enterprise/api/working-days/')
        self.assertEqual(get_response.status_code, 200)
        data = get_response.json()
        self.assertIn('branches', data)
        self.assertIn('departments', data)
        branch_entry = next(b for b in data['branches'] if b['id'] == self.branch.id)
        self.assertEqual(branch_entry['name'], 'Head Office')
        self.assertEqual(branch_entry['working_days'], [0, 1, 2, 3, 4, 6])
        department_entry = next(d for d in data['departments'] if d['id'] == self.department.id)
        self.assertEqual(department_entry['working_days'], [0, 1, 2, 3, 4, 6])

    def test_working_days_update_branch(self):
        update = self.client.post(
            '/enterprise/api/working-days/',
            {'working_days': [0, 1, 2, 3, 4], 'branch_id': self.branch.id},
            format='json',
        )
        self.assertEqual(update.status_code, 200, update.content)
        self.branch.refresh_from_db()
        self.assertEqual(self.branch.working_days, [0, 1, 2, 3, 4])

        get_response = self.client.get('/enterprise/api/working-days/')
        branch_entry = next(b for b in get_response.json()['branches'] if b['id'] == self.branch.id)
        self.assertEqual(branch_entry['working_days'], [0, 1, 2, 3, 4])

    def test_working_days_update_invalid_branch_rejected(self):
        update = self.client.post(
            '/enterprise/api/working-days/',
            {'working_days': [0, 1, 2, 3, 4], 'branch_id': 9999},
            format='json',
        )
        self.assertEqual(update.status_code, 404)

    def test_invalid_working_days_rejected(self):
        update = self.client.post(
            '/enterprise/api/working-days/',
            {'working_days': [0, 1, 9]},
            format='json',
        )
        self.assertEqual(update.status_code, 400)

    def test_employee_update_accepts_overtime_rate(self):
        response = self.client.put(
            f'/enterprise/api/employees/{self.employee.id}/',
            {'salary_type': 'hourly', 'hourly_rate': 100.0, 'overtime_rate': 150.0},
            format='json',
        )
        self.assertEqual(response.status_code, 200, response.content)
        self.employee.refresh_from_db()
        self.assertEqual(self.employee.hourly_rate, 100.0)
        self.assertEqual(self.employee.overtime_rate, 150.0)
