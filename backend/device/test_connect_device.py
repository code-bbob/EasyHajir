from django.contrib.auth import get_user_model
from django.test import TestCase
from rest_framework.test import APIClient

from enterprise.models import Branch, Department, Employee, Enterprise
from .models import BiometricDevice, EmployeeBiometricMapping

User = get_user_model()


class ConnectDeviceAPITests(TestCase):
    def setUp(self):
        self.enterprise = Enterprise.objects.create(name='Acme HR')
        self.branch = Branch.objects.create(enterprise=self.enterprise, name='Head Office')
        self.department = Department.objects.create(enterprise=self.enterprise, name='Operations')

        self.admin_user = User.objects.create_user(
            username='admin', email='admin@example.com', password='password123', name='Admin'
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

        self.target_employee = Employee.objects.create(
            enterprise=self.enterprise,
            branch=self.branch,
            department=self.department,
            employee_code='EMP001',
            name='Jane Doe',
            role='employee',
        )

        self.client = APIClient()
        self.client.force_authenticate(user=self.admin_user)

    def test_connect_creates_mapping_and_device(self):
        response = self.client.post(
            '/enterprise/api/employees/connect-device/',
            {'employee_id': self.target_employee.id, 'device_identifier': 'DEVICE_001'},
            format='json',
        )
        self.assertEqual(response.status_code, 201, response.content)
        data = response.json()
        self.assertEqual(data['mapping']['employee'], self.target_employee.id)

        device = BiometricDevice.objects.filter(serial_number='DEVICE_001').first()
        self.assertIsNotNone(device)
        self.assertFalse(device.is_active)
        mapping = EmployeeBiometricMapping.objects.filter(employee=self.target_employee, device=device).first()
        self.assertIsNotNone(mapping)
        self.assertEqual(mapping.device_user_id, 'EMP001')

    def test_connect_uses_existing_active_device(self):
        device = BiometricDevice.objects.create(
            serial_number='DEVICE_002', name='Door A', enterprise=self.enterprise, is_active=True
        )
        response = self.client.post(
            '/enterprise/api/employees/connect-device/',
            {'employee_id': self.target_employee.id, 'device_identifier': 'DEVICE_002'},
            format='json',
        )
        self.assertEqual(response.status_code, 201, response.content)
        mapping = EmployeeBiometricMapping.objects.filter(employee=self.target_employee, device=device).first()
        self.assertIsNotNone(mapping)

    def test_connect_rejects_other_enterprise_employee(self):
        other_ent = Enterprise.objects.create(name='Other Co')
        other_employee = Employee.objects.create(
            enterprise=other_ent, branch=self.branch, department=self.department,
            employee_code='X001', name='Other',
        )
        response = self.client.post(
            '/enterprise/api/employees/connect-device/',
            {'employee_id': other_employee.id, 'device_identifier': 'DEVICE_003'},
            format='json',
        )
        self.assertEqual(response.status_code, 404)

    def test_connect_requires_fields(self):
        response = self.client.post(
            '/enterprise/api/employees/connect-device/', {'employee_id': self.target_employee.id}, format='json'
        )
        self.assertEqual(response.status_code, 400)

    def test_employee_role_forbidden(self):
        emp_user = User.objects.create_user(
            username='jane', email='jane@example.com', password='x', name='Jane'
        )
        self.target_employee.user = emp_user
        self.target_employee.save(update_fields=['user'])
        self.client.force_authenticate(user=emp_user)
        response = self.client.post(
            '/enterprise/api/employees/connect-device/',
            {'employee_id': self.target_employee.id, 'device_identifier': 'DEVICE_004'},
            format='json',
        )
        self.assertEqual(response.status_code, 403)
