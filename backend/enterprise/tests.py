from django.test import TestCase
from django.contrib.auth import get_user_model
from rest_framework.test import APIClient
from unittest.mock import patch

from .models import Branch, Department, Employee, Enterprise
from device.models import BiometricDevice, EmployeeBiometricMapping, DeviceCommand

User = get_user_model()


class EmployeeDetailAPITests(TestCase):
	def setUp(self):
		self.enterprise = Enterprise.objects.create(name='Acme HR')
		self.branch_a = Branch.objects.create(enterprise=self.enterprise, name='Head Office')
		self.branch_b = Branch.objects.create(enterprise=self.enterprise, name='Remote Office')
		self.department_a = Department.objects.create(enterprise=self.enterprise, name='Operations')
		self.department_b = Department.objects.create(enterprise=self.enterprise, name='Support')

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
			branch=self.branch_a,
			department=self.department_a,
			employee_code='EMP001',
			name='Admin User',
			role='admin',
		)

		self.client = APIClient()
		self.client.force_authenticate(user=self.user)

	def test_update_employee_profile(self):
		response = self.client.put(
			f'/enterprise/api/employees/{self.employee.id}/',
			{
				'name': 'Updated Name',
				'employee_code': 'EMP099',
				'branch_id': self.branch_b.id,
				'department_id': self.department_b.id,
			},
			format='json',
		)

		self.assertEqual(response.status_code, 200)
		self.employee.refresh_from_db()
		self.user.refresh_from_db()

		self.assertEqual(self.employee.name, 'Updated Name')
		self.assertEqual(self.employee.employee_code, 'EMP099')
		self.assertEqual(self.employee.branch_id, self.branch_b.id)
		self.assertEqual(self.employee.department_id, self.department_b.id)
		self.assertEqual(self.user.name, 'Updated Name')

	def test_department_assignment_independent_of_branch(self):
		response = self.client.put(
			f'/enterprise/api/employees/{self.employee.id}/',
			{
				'branch_id': self.branch_b.id,
				'department_id': self.department_a.id,
			},
			format='json',
		)

		self.assertEqual(response.status_code, 200)
		self.employee.refresh_from_db()
		self.assertEqual(self.employee.branch_id, self.branch_b.id)
		self.assertEqual(self.employee.department_id, self.department_a.id)

	def test_update_employee_pay_fields(self):
		response = self.client.put(
			f'/enterprise/api/employees/{self.employee.id}/',
			{
				'salary_type': 'hourly',
				'hourly_rate': 150.5,
			},
			format='json',
		)

		self.assertEqual(response.status_code, 200)
		self.employee.refresh_from_db()
		self.assertEqual(self.employee.salary_type, 'hourly')
		self.assertEqual(self.employee.hourly_rate, 150.5)

	def test_update_employee_rejects_negative_rate(self):
		response = self.client.put(
			f'/enterprise/api/employees/{self.employee.id}/',
			{
				'salary_type': 'hourly',
				'hourly_rate': -10,
			},
			format='json',
		)

		self.assertEqual(response.status_code, 400)
		self.assertIn('cannot be negative', str(response.data))

	def test_update_employee_clears_rate_with_blank(self):
		self.employee.salary_type = 'hourly'
		self.employee.hourly_rate = 100.0
		self.employee.save()

		response = self.client.put(
			f'/enterprise/api/employees/{self.employee.id}/',
			{
				'hourly_rate': '',
			},
			format='json',
		)

		self.assertEqual(response.status_code, 200)
		self.employee.refresh_from_db()
		self.assertIsNone(self.employee.hourly_rate)


class EmployeeCreateAndSyncAPITests(TestCase):
	def setUp(self):
		self.enterprise = Enterprise.objects.create(name='Acme HR')
		self.branch = Branch.objects.create(enterprise=self.enterprise, name='Head Office')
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
			employee_code='EMP001',
			name='Admin User',
			role='admin',
		)
		self.device = BiometricDevice.objects.create(
			enterprise=self.enterprise,
			branch=self.branch,
			name='Front Door',
			serial_number='DEVICE-01',
			device_ip='192.168.1.201',
			device_port=4370,
		)
		self.client = APIClient()
		self.client.force_authenticate(user=self.user)

	def test_create_employee_generates_employee_code(self):
		response = self.client.post(
			'/enterprise/api/employees/create/',
			{
				'email': 'newhire@example.com',
				'address': '123 Market Street',
				'phone': '555-0101',
				'dob': '1994-03-14',
				'name': 'New Hire',
				'enterprise_id': self.enterprise.id,
				'branch_id': self.branch.id,
			},
			format='multipart',
		)

		self.assertEqual(response.status_code, 201)
		self.assertEqual(response.data['employee']['employee_code'], '1')
		self.assertEqual(response.data['employee']['email'], 'newhire@example.com')
		self.assertEqual(response.data['employee']['address'], '123 Market Street')
		self.assertEqual(response.data['employee']['phone'], '555-0101')
		self.assertEqual(response.data['employee']['dob'], '1994-03-14')

		created_employee = Employee.objects.get(name='New Hire')
		self.assertIsNone(created_employee.user)
		self.assertEqual(created_employee.email, 'newhire@example.com')
		self.assertEqual(created_employee.address, '123 Market Street')
		self.assertEqual(created_employee.phone, '555-0101')
		self.assertEqual(str(created_employee.dob), '1994-03-14')

	def test_sync_employee_to_device(self):
		mapping = EmployeeBiometricMapping.objects.create(
			employee=self.employee,
			device=self.device,
			device_user_id=self.employee.employee_code,
		)
		# Ensure no existing pending commands for this employee/device pair
		DeviceCommand.objects.filter(device=self.device, user_id=self.employee.employee_code).delete()

		response = self.client.post(
			'/enterprise/api/employees/sync-device/',
			{
				'employee_id': self.employee.id,
				'device_serial_number': self.device.serial_number,
			},
			format='json',
		)

		self.assertEqual(response.status_code, 201)
		self.assertEqual(response.data['command']['user_id'], self.employee.employee_code)
		command = DeviceCommand.objects.get(device=self.device, user_id=self.employee.employee_code)
		self.assertEqual(command.status, 'pending')
		self.assertEqual(command.name, self.employee.name)

	def test_device_acknowledgement_marks_command_done(self):
		command = DeviceCommand.objects.create(
			device=self.device,
			user_id=self.employee.employee_code,
			name=self.employee.name,
			status='pending',
		)

		response = self.client.post(
			f'/iclock/devicecmd?SN={self.device.serial_number}',
			'C:%d:success' % command.id,
			content_type='text/plain',
		)

		self.assertEqual(response.status_code, 200)
		self.assertEqual(response.content.decode('utf-8'), 'OK')
		command.refresh_from_db()
		self.assertEqual(command.status, 'done')
