from rest_framework.permissions import IsAuthenticated
from rest_framework.response import Response
from rest_framework.status import HTTP_201_CREATED, HTTP_400_BAD_REQUEST, HTTP_403_FORBIDDEN, HTTP_404_NOT_FOUND
from rest_framework.views import APIView
from rest_framework.pagination import PageNumberPagination
from django.db import transaction, models
from .permissions import IsAdminRole

from .models import Branch, Department, Enterprise, Employee
from .serializers import (
	BranchSerializer,
	DepartmentSerializer,
	EnterpriseHierarchySerializer,
	EmployeeCreateSerializer,
	EmployeeSerializer,
)
from device.models import BiometricDevice, EmployeeBiometricMapping, DeviceCommand
from device.serializers import (
    BiometricEnrollmentSerializer,
    EmployeeBiometricMappingSerializer,
    BiometricDeviceSerializer,
    DeviceCommandSerializer,
    CreateDeviceCommandSerializer,
)
from datetime import datetime
from django.contrib.auth import get_user_model
from rest_framework import status
from userauth.serializers import UserSerializer

User = get_user_model()


class DefaultPagination(PageNumberPagination):
    page_size = 30
    page_size_query_param = None
    max_page_size = 30


def _resolve_user_enterprise(user):
    if hasattr(user, 'employee') and user.employee and user.employee.enterprise:
        return user.employee.enterprise
    if hasattr(user, 'profile') and user.profile and user.profile.enterprise:
        return user.profile.enterprise
    return None


class EnterpriseHierarchyAPIView(APIView):
    permission_classes = [IsAuthenticated, IsAdminRole]

    def get(self, request):
        enterprise = _resolve_user_enterprise(request.user)
        if enterprise is None:
            return Response({'error': 'No enterprise is mapped to this user'}, status=HTTP_403_FORBIDDEN)

        enterprises = Enterprise.objects.filter(id=enterprise.id).prefetch_related('branches', 'departments')
        serializer = EnterpriseHierarchySerializer(enterprises, many=True)
        return Response({'enterprises': serializer.data})


class EnterpriseUpdatePreferenceAPIView(APIView):
    """Update enterprise date format preference"""
    permission_classes = [IsAuthenticated, IsAdminRole]

    def post(self, request, enterprise_id):
        enterprise = _resolve_user_enterprise(request.user)
        if enterprise is None or enterprise.id != enterprise_id:
            return Response({'error': 'Not authorized to update this enterprise'}, status=HTTP_403_FORBIDDEN)

        date_format_preference = request.data.get('date_format_preference')
        if date_format_preference is not None and date_format_preference not in ('ad', 'bs'):
            return Response({'error': 'Invalid date_format_preference. Must be "ad" or "bs"'}, status=HTTP_400_BAD_REQUEST)

        if date_format_preference is not None:
            enterprise.date_format_preference = date_format_preference

        if 'working_days' in request.data:
            working_days = request.data.get('working_days')
            if working_days in (None, ''):
                enterprise.working_days = None
            else:
                if not isinstance(working_days, (list, tuple)):
                    return Response({'error': 'working_days must be a list of weekday ints (Mon=0..Sun=6)'}, status=HTTP_400_BAD_REQUEST)
                try:
                    parsed_days = [int(day) for day in working_days]
                except (TypeError, ValueError):
                    return Response({'error': 'working_days must be a list of weekday ints (Mon=0..Sun=6)'}, status=HTTP_400_BAD_REQUEST)
                if not all(0 <= day <= 6 for day in parsed_days):
                    return Response({'error': 'working_days entries must be between 0 and 6'}, status=HTTP_400_BAD_REQUEST)
                enterprise.working_days = sorted(parsed_days)

        enterprise.save(update_fields=['date_format_preference', 'working_days'])

        from .serializers import EnterpriseDetailSerializer
        serializer = EnterpriseDetailSerializer(enterprise)
        return Response({
            'message': 'Enterprise date format preference updated successfully',
            'enterprise': serializer.data
        })


class DepartmentCreateAPIView(APIView):
    permission_classes = [IsAuthenticated, IsAdminRole]

    def post(self, request):
        name = request.data.get('name')
        enterprise = _resolve_user_enterprise(request.user)
        if enterprise is None:
            return Response({'error': 'No enterprise is mapped to this user'}, status=HTTP_403_FORBIDDEN)

        department = Department.objects.create(enterprise=enterprise, name=name)
        return Response({'message': 'Department created successfully', 'department': DepartmentSerializer(department).data}, status=HTTP_201_CREATED)

class CreateEmployeeAPIView(APIView):
    """Admin endpoint to create an employee profile."""
    permission_classes = [IsAuthenticated, IsAdminRole]

    @transaction.atomic
    def post(self, request):
        enterprise = _resolve_user_enterprise(request.user)
        if enterprise is None:
            return Response({'error': 'No enterprise is mapped to this user'}, status=HTTP_403_FORBIDDEN)

        serializer = EmployeeCreateSerializer(data=request.data, context={'request': request})
        serializer.is_valid(raise_exception=True)
        employee = serializer.save()
        return Response(
            {
                'message': 'Employee created successfully',
                'employee': EmployeeSerializer(employee, context={'request': request}).data,
            },
            status=status.HTTP_201_CREATED,
        )


class ListEmployeesAPIView(APIView):
    """Admin endpoint to list all employees"""
    permission_classes = [IsAuthenticated, IsAdminRole]

    def get(self, request):
        enterprise = _resolve_user_enterprise(request.user)
        if enterprise is None:
            return Response({'error': 'No enterprise is mapped to this user'}, status=HTTP_403_FORBIDDEN)

        branch_id = request.query_params.get('branch_id')
        department_id = request.query_params.get('department_id')

        employees = Employee.objects.filter(enterprise=enterprise)
        if branch_id:
            employees = employees.filter(branch_id=branch_id)
        if department_id:
            employees = employees.filter(department_id=department_id)

        employees = employees.select_related('enterprise', 'branch', 'department', 'user').order_by('name', 'employee_code')

        paginator = DefaultPagination()
        page = paginator.paginate_queryset(employees, request, view=self)
        serializer = EmployeeSerializer(page, many=True, context={'request': request})
        return paginator.get_paginated_response(serializer.data)


class EmployeeDetailAPIView(APIView):
    """Admin endpoint to view and update employee details"""
    permission_classes = [IsAuthenticated]

    def get(self, request, employee_id):
        enterprise = _resolve_user_enterprise(request.user)
        if enterprise is None:
            return Response({'error': 'No enterprise is mapped to this user'}, status=HTTP_403_FORBIDDEN)

        try:
            employee = Employee.objects.select_related('enterprise', 'branch', 'department', 'user').get(
                id=employee_id,
                enterprise=enterprise,
            )
        except Employee.DoesNotExist:
            return Response(
                {'error': 'Employee not found'},
                status=status.HTTP_404_NOT_FOUND,
            )

        # Non-admins can only view their own profile
        user_employee = getattr(request.user, 'employee', None)
        is_admin = (
            user_employee.role == 'admin'
            if user_employee is not None
            else getattr(request.user, 'is_staff', False) or getattr(request.user, 'is_superuser', False)
        )
        if not is_admin and user_employee and user_employee.id != employee.id:
            return Response({'error': 'Only Admins can perform this action.'}, status=HTTP_403_FORBIDDEN)
        if not is_admin and not user_employee:
            return Response({'error': 'Only Admins can perform this action.'}, status=HTTP_403_FORBIDDEN)

        serializer = EmployeeSerializer(employee, context={'request': request})
        return Response(serializer.data)

    def put(self, request, employee_id):
        enterprise = _resolve_user_enterprise(request.user)
        if enterprise is None:
            return Response({'error': 'No enterprise is mapped to this user'}, status=HTTP_403_FORBIDDEN)

        try:
            employee = Employee.objects.select_related('enterprise', 'branch', 'department', 'user').get(
                id=employee_id,
                enterprise=enterprise,
            )
        except Employee.DoesNotExist:
            return Response({'error': 'Employee not found'}, status=status.HTTP_404_NOT_FOUND)

        user = request.user
        user_employee = getattr(user, 'employee', None)
        if not user.is_superuser and getattr(user_employee, 'role', None) != 'admin':
            return Response({'error': 'You can only update employees for your enterprise'}, status=HTTP_403_FORBIDDEN)

        name = request.data.get('name')
        employee_code = request.data.get('employee_code')
        phone = request.data.get('phone')
        branch_id = request.data.get('branch_id')
        department_id = request.data.get('department_id')
        arrival_time = request.data.get('arrival_time')
        departure_time = request.data.get('departure_time')
        is_hourly = request.data.get('is_hourly')
        hourly_rate = request.data.get('hourly_rate')
        overtime_rate = request.data.get('overtime_rate')
        salary_type = request.data.get('salary_type')
        monthly_salary = request.data.get('monthly_salary')
        deduction_method = request.data.get('deduction_method')
        deduction_days_mode = request.data.get('deduction_working_days_mode')
        deduction_days = request.data.get('deduction_working_days')
        grace_hours = request.data.get('deduction_grace_hours')

        branch = employee.branch
        department = employee.department

        if name is not None:
            employee.name = name
            if employee.user:
                employee.user.name = name
                employee.user.save(update_fields=['name'])

        if employee_code is not None:
            employee_code = str(employee_code).strip()
            if not employee_code:
                return Response({'error': 'employee_code cannot be empty'}, status=HTTP_400_BAD_REQUEST)
            duplicate = Employee.objects.filter(
                enterprise=enterprise,
                employee_code=employee_code,
            ).exclude(id=employee.id).exists()
            if duplicate:
                return Response({'error': 'Employee code already exists in this enterprise'}, status=HTTP_400_BAD_REQUEST)
            employee.employee_code = employee_code

        if phone is not None:
            employee.phone = str(phone).strip()

        if branch_id is not None:
            if branch_id in ('', None, False):
                branch = None
            else:
                branch = Branch.objects.filter(id=branch_id, enterprise=enterprise).first()
                if branch is None:
                    return Response({'error': 'Branch not found for your enterprise'}, status=HTTP_404_NOT_FOUND)

        if department_id is not None:
            if department_id in ('', None, False):
                department = None
            else:
                department = Department.objects.filter(id=department_id, enterprise=enterprise).first()
                if department is None:
                    return Response({'error': 'Department not found for your enterprise'}, status=HTTP_404_NOT_FOUND)

        if is_hourly is not None:
            # Backward-compatible: accept the old is_hourly boolean, mapping it
            # onto the new salary_type field.
            if isinstance(is_hourly, str):
                is_hourly_val = is_hourly.lower() in ('1', 'true', 'yes', 'on')
            else:
                is_hourly_val = bool(is_hourly)
            if is_hourly_val:
                employee.salary_type = 'hourly'
            elif employee.salary_type == 'hourly':
                employee.salary_type = 'fixed_monthly'

        if salary_type is not None:
            valid_types = {'fixed_monthly', 'hourly', 'daily_by_presence'}
            if salary_type not in valid_types:
                return Response({'error': "Invalid salary_type. Must be 'fixed_monthly', 'hourly', or 'daily_by_presence'"}, status=HTTP_400_BAD_REQUEST)
            employee.salary_type = salary_type

        if hourly_rate is not None:
            if hourly_rate in ('', None, False):
                employee.hourly_rate = None
            else:
                try:
                    parsed_rate = float(hourly_rate)
                except (TypeError, ValueError):
                    return Response({'error': 'Invalid hourly_rate. Expected a number'}, status=HTTP_400_BAD_REQUEST)
                if parsed_rate < 0:
                    return Response({'error': 'hourly_rate cannot be negative'}, status=HTTP_400_BAD_REQUEST)
                employee.hourly_rate = parsed_rate

        if overtime_rate is not None:
            if overtime_rate in ('', None, False):
                employee.overtime_rate = None
            else:
                try:
                    parsed_rate = float(overtime_rate)
                except (TypeError, ValueError):
                    return Response({'error': 'Invalid overtime_rate. Expected a number'}, status=HTTP_400_BAD_REQUEST)
                if parsed_rate < 0:
                    return Response({'error': 'overtime_rate cannot be negative'}, status=HTTP_400_BAD_REQUEST)
                employee.overtime_rate = parsed_rate

        if monthly_salary is not None:
            if monthly_salary in ('', None, False):
                employee.monthly_salary = None
            else:
                try:
                    parsed_monthly = float(monthly_salary)
                except (TypeError, ValueError):
                    return Response({'error': 'Invalid monthly_salary. Expected a number'}, status=HTTP_400_BAD_REQUEST)
                if parsed_monthly < 0:
                    return Response({'error': 'monthly_salary cannot be negative'}, status=HTTP_400_BAD_REQUEST)
                employee.monthly_salary = parsed_monthly

        if deduction_method is not None:
            if deduction_method not in {choice for choice, _ in Employee.DEDUCTION_METHOD_CHOICES}:
                return Response(
                    {'error': "Invalid deduction_method. Must be 'absent_days' or 'hourly_rate'"},
                    status=HTTP_400_BAD_REQUEST,
                )
            employee.deduction_method = deduction_method

        if deduction_days_mode is not None:
            if deduction_days_mode not in (Employee.DEDUCTION_DAYS_AUTO, Employee.DEDUCTION_DAYS_MANUAL):
                return Response(
                    {'error': "Invalid deduction_working_days_mode. Must be 'auto' or 'manual'"},
                    status=HTTP_400_BAD_REQUEST,
                )
            employee.deduction_working_days_mode = deduction_days_mode

        if deduction_days is not None:
            if deduction_days in ('', None, False):
                employee.deduction_working_days = None
            else:
                try:
                    parsed_days = float(deduction_days)
                except (TypeError, ValueError):
                    return Response({'error': 'Invalid deduction_working_days. Expected a whole number'}, status=HTTP_400_BAD_REQUEST)
                if not parsed_days.is_integer() or not 1 <= parsed_days <= 31:
                    return Response(
                        {'error': 'deduction_working_days must be a whole number from 1 to 31'},
                        status=HTTP_400_BAD_REQUEST,
                    )
                employee.deduction_working_days = int(parsed_days)

        if grace_hours is not None:
            if grace_hours is False or (isinstance(grace_hours, str) and not grace_hours.strip()):
                employee.deduction_grace_hours = None  # default: one day's shift (0 is a real value)
            else:
                try:
                    parsed_grace = float(grace_hours)
                except (TypeError, ValueError):
                    return Response({'error': 'Invalid deduction_grace_hours. Expected a number of hours'}, status=HTTP_400_BAD_REQUEST)
                if parsed_grace != parsed_grace or not 0 <= parsed_grace <= 744:
                    return Response(
                        {'error': 'deduction_grace_hours must be between 0 and 744 hours'},
                        status=HTTP_400_BAD_REQUEST,
                    )
                employee.deduction_grace_hours = parsed_grace

        if (
            employee.deduction_working_days_mode == Employee.DEDUCTION_DAYS_MANUAL
            and not employee.deduction_working_days
        ):
            return Response(
                {'error': 'Enter the number of working days (1-31) or set working days to auto'},
                status=HTTP_400_BAD_REQUEST,
            )

        if arrival_time is not None:
            if arrival_time in ('', None, False):
                return Response({'error': 'arrival_time cannot be empty. Expected HH:MM'}, status=HTTP_400_BAD_REQUEST)
            try:
                employee.arrival_time = datetime.strptime(arrival_time, '%H:%M').time()
            except Exception:
                return Response({'error': 'Invalid arrival_time format. Expected HH:MM'}, status=HTTP_400_BAD_REQUEST)

        if departure_time is not None:
            if departure_time in ('', None, False):
                return Response({'error': 'departure_time cannot be empty. Expected HH:MM'}, status=HTTP_400_BAD_REQUEST)
            try:
                employee.departure_time = datetime.strptime(departure_time, '%H:%M').time()
            except Exception:
                return Response({'error': 'Invalid departure_time format. Expected HH:MM'}, status=HTTP_400_BAD_REQUEST)

        if (
            employee.deduction_method == Employee.DEDUCTION_HOURLY_RATE
            and employee.departure_time <= employee.arrival_time
        ):
            return Response(
                {'error': 'Hourly rate deduction needs a departure time after the arrival time'},
                status=HTTP_400_BAD_REQUEST,
            )

        employee.branch = branch
        employee.department = department
        employee.save()

        serializer = EmployeeSerializer(employee, context={'request': request})
        return Response(serializer.data)

    def delete(self, request, employee_id):
        enterprise = _resolve_user_enterprise(request.user)
        if enterprise is None:
            return Response({'error': 'No enterprise is mapped to this user'}, status=HTTP_403_FORBIDDEN)

        user = request.user
        user_employee = getattr(user, 'employee', None)
        if not user.is_superuser and getattr(user_employee, 'role', None) != 'admin':
            return Response({'error': 'Only Admins can perform this action.'}, status=HTTP_403_FORBIDDEN)

        try:
            employee = Employee.objects.get(id=employee_id, enterprise=enterprise)
        except Employee.DoesNotExist:
            return Response({'error': 'Employee not found'}, status=status.HTTP_404_NOT_FOUND)

        # Optionally delete linked user account as part of removing employee entirely
        if employee.user:
            try:
                employee.user.delete()
            except Exception:
                # ignore user deletion errors but continue with employee deletion
                pass

        employee.delete()
        return Response({'message': 'Employee deleted successfully'}, status=status.HTTP_200_OK)


class DepartmentDetailAPIView(APIView):
    """Admin endpoint to view, update, or delete a department (including setting working hours)"""
    permission_classes = [IsAuthenticated, IsAdminRole]

    def get(self, request, department_id):
        enterprise = _resolve_user_enterprise(request.user)
        if enterprise is None:
            return Response({'error': 'No enterprise is mapped to this user'}, status=HTTP_403_FORBIDDEN)

        try:
            department = Department.objects.get(id=department_id, enterprise=enterprise)
        except Department.DoesNotExist:
            return Response({'error': 'Department not found'}, status=status.HTTP_404_NOT_FOUND)

        serializer = DepartmentSerializer(department)
        return Response(serializer.data)

    def put(self, request, department_id):
        enterprise = _resolve_user_enterprise(request.user)
        if enterprise is None:
            return Response({'error': 'No enterprise is mapped to this user'}, status=HTTP_403_FORBIDDEN)

        try:
            department = Department.objects.get(id=department_id, enterprise=enterprise)
        except Department.DoesNotExist:
            return Response({'error': 'Department not found'}, status=status.HTTP_404_NOT_FOUND)

        # Only allow admins of enterprise or superuser
        user = request.user
        if not user.is_superuser and user.employee.role != 'admin':
            return Response({'error': 'You can only update departments for your enterprise'}, status=HTTP_403_FORBIDDEN)

        name = request.data.get('name')
        arrival_time = request.data.get('arrival_time')
        departure_time = request.data.get('departure_time')

        if name is not None:
            department.name = name

        # Parse and set working hours if provided (expect 'HH:MM' strings)
        if arrival_time:
            try:
                department.arrival_time = datetime.strptime(arrival_time, '%H:%M').time()
            except Exception:
                return Response({'error': 'Invalid arrival_time format. Expected HH:MM'}, status=HTTP_400_BAD_REQUEST)

        if departure_time:
            try:
                department.departure_time = datetime.strptime(departure_time, '%H:%M').time()
            except Exception:
                return Response({'error': 'Invalid departure_time format. Expected HH:MM'}, status=HTTP_400_BAD_REQUEST)

        if 'working_days' in request.data:
            working_days = request.data.get('working_days')
            if working_days in (None, ''):
                department.working_days = None
            else:
                if not isinstance(working_days, (list, tuple)):
                    return Response({'error': 'working_days must be a list of weekday ints (Mon=0..Sun=6)'}, status=HTTP_400_BAD_REQUEST)
                try:
                    parsed_days = [int(day) for day in working_days]
                except (TypeError, ValueError):
                    return Response({'error': 'working_days must be a list of weekday ints (Mon=0..Sun=6)'}, status=HTTP_400_BAD_REQUEST)
                if not all(0 <= day <= 6 for day in parsed_days):
                    return Response({'error': 'working_days entries must be between 0 and 6'}, status=HTTP_400_BAD_REQUEST)
                department.working_days = sorted(parsed_days)

        department.save()
        serializer = DepartmentSerializer(department)
        return Response(serializer.data)

    def delete(self, request, department_id):
        enterprise = _resolve_user_enterprise(request.user)
        if enterprise is None:
            return Response({'error': 'No enterprise is mapped to this user'}, status=HTTP_403_FORBIDDEN)

        try:
            department = Department.objects.get(id=department_id, enterprise=enterprise)
        except Department.DoesNotExist:
            return Response({'error': 'Department not found'}, status=HTTP_404_NOT_FOUND)

        # permission check
        user = request.user
        if not user.is_superuser and user.employee.role != 'admin':
            return Response({'error': 'You can only delete departments for your enterprise'}, status=HTTP_403_FORBIDDEN)

        department.delete()
        return Response({'message': 'Department deleted successfully'}, status=status.HTTP_200_OK)


class BiometricEnrollmentAPIView(APIView):
    """Admin endpoint to enroll an employee into a biometric device with a device-specific user ID."""
    permission_classes = [IsAuthenticated, IsAdminRole]

    def post(self, request):
        enterprise = _resolve_user_enterprise(request.user)
        if enterprise is None:
            return Response({'error': 'No enterprise is mapped to this user'}, status=HTTP_403_FORBIDDEN)

        serializer = BiometricEnrollmentSerializer(data=request.data)
        if not serializer.is_valid():
            return Response(serializer.errors, status=HTTP_400_BAD_REQUEST)

        employee = serializer.validated_data['employee']
        device = serializer.validated_data['device']

        if employee.enterprise_id != enterprise.id:
            return Response(
                {'error': 'Employee does not belong to your enterprise'},
                status=HTTP_403_FORBIDDEN,
            )

        if device.enterprise_id and device.enterprise_id != enterprise.id:
            return Response(
                {'error': 'Device does not belong to your enterprise'},
                status=HTTP_403_FORBIDDEN,
            )

        mapping = serializer.save()
        return Response(
            {
                'message': 'Employee enrolled successfully',
                'mapping': EmployeeBiometricMappingSerializer(mapping, context={'request': request}).data,
            },
            status=HTTP_201_CREATED,
        )

    def get(self, request):
        """List all biometric enrollments for the enterprise."""
        enterprise = _resolve_user_enterprise(request.user)
        if enterprise is None:
            return Response({'error': 'No enterprise is mapped to this user'}, status=HTTP_403_FORBIDDEN)

        mappings = EmployeeBiometricMapping.objects.select_related(
            'employee', 'device'
        ).filter(
            employee__enterprise=enterprise,
        ).order_by('employee__name', 'device__serial_number')

        serializer = EmployeeBiometricMappingSerializer(mappings, many=True, context={'request': request})
        return Response({'mappings': serializer.data})


class BiometricDeviceListAPIView(APIView):
    """Admin endpoint to list biometric devices for the enterprise."""
    permission_classes = [IsAuthenticated, IsAdminRole]

    def get(self, request):
        enterprise = _resolve_user_enterprise(request.user)
        if enterprise is None:
            return Response({'error': 'No enterprise is mapped to this user'}, status=HTTP_403_FORBIDDEN)

        # List devices that are either mapped to this enterprise or have no enterprise yet
        devices = BiometricDevice.objects.filter(
            models.Q(enterprise=enterprise) | models.Q(enterprise__isnull=True)
        ).order_by('serial_number')

        serializer = BiometricDeviceSerializer(devices, many=True)
        return Response({'devices': serializer.data})


class EmployeeDeviceSyncAPIView(APIView):
    """Create a sync command for an employee to a device. Device polls and executes on next poll."""
    permission_classes = [IsAuthenticated, IsAdminRole]

    def post(self, request):
        enterprise = _resolve_user_enterprise(request.user)
        if enterprise is None:
            return Response({'error': 'No enterprise is mapped to this user'}, status=HTTP_403_FORBIDDEN)

        employee_id = request.data.get('employee_id')
        device_serial_number = request.data.get('device_serial_number')
        if not employee_id or not device_serial_number:
            return Response(
                {'error': 'employee_id and device_serial_number are required'},
                status=HTTP_400_BAD_REQUEST,
            )

        employee = Employee.objects.select_related('enterprise').filter(id=employee_id, enterprise=enterprise).first()
        if employee is None:
            return Response({'error': 'Employee not found'}, status=HTTP_404_NOT_FOUND)

        device = BiometricDevice.objects.filter(serial_number=device_serial_number).first()
        if device is None:
            return Response({'error': 'Biometric device not found'}, status=HTTP_404_NOT_FOUND)

        if device.enterprise_id and device.enterprise_id != enterprise.id:
            return Response({'error': 'Device does not belong to your enterprise'}, status=HTTP_403_FORBIDDEN)

        if not device.is_active:
            return Response({'error': 'Selected biometric device is inactive'}, status=HTTP_400_BAD_REQUEST)

        # Create pending command instead of immediate sync
        command = DeviceCommand.objects.create(
            device=device,
            user_id=employee.employee_code,
            name=employee.name,
            status='pending',
        )

        return Response(
            {
                'message': 'Sync command created. Device will execute on next poll.',
                'command': DeviceCommandSerializer(command, context={'request': request}).data,
            },
            status=HTTP_201_CREATED,
        )


class CreateEmployeeAndSyncAPIView(APIView):
    """Create an employee profile and immediately create a device command for enrollment."""
    permission_classes = [IsAuthenticated, IsAdminRole]

    @transaction.atomic
    def post(self, request):
        enterprise = _resolve_user_enterprise(request.user)
        if enterprise is None:
            return Response({'error': 'No enterprise is mapped to this user'}, status=HTTP_403_FORBIDDEN)

        # Step 1: Create the employee + user
        serializer = EmployeeCreateSerializer(data=request.data, context={'request': request})
        if not serializer.is_valid():
            return Response(serializer.errors, status=HTTP_400_BAD_REQUEST)
        
        employee = serializer.save()

        # Step 2: Create device command for enrollment
        device_serial_number = request.data.get('device_serial_number')
        if not device_serial_number:
            return Response(
                {'error': 'device_serial_number is required for device sync'},
                status=HTTP_400_BAD_REQUEST,
            )

        device = BiometricDevice.objects.filter(serial_number=device_serial_number).first()
        if device is None:
            return Response({'error': 'Biometric device not found'}, status=HTTP_404_NOT_FOUND)

        if device.enterprise_id and device.enterprise_id != enterprise.id:
            return Response({'error': 'Device does not belong to your enterprise'}, status=HTTP_403_FORBIDDEN)

        if not device.is_active:
            return Response({'error': 'Selected biometric device is inactive'}, status=HTTP_400_BAD_REQUEST)

        # Create pending command for device to execute on next poll
        command = DeviceCommand.objects.create(
            device=device,
            user_id=employee.employee_code,
            name=employee.name,
            status='pending',
        )

        return Response(
            {
                'message': 'Employee created successfully. Device sync command created and pending.',
                'employee': EmployeeSerializer(employee, context={'request': request}).data,
                'device_command': DeviceCommandSerializer(command, context={'request': request}).data,
            },
            status=HTTP_201_CREATED,
        )


class LinkUserToEmployeeAPIView(APIView):
    """Admin endpoint to link a user to an employee"""
    permission_classes = [IsAuthenticated, IsAdminRole]

    def post(self, request):
        enterprise = _resolve_user_enterprise(request.user)
        if enterprise is None:
            return Response({'error': 'No enterprise is mapped to this user'}, status=HTTP_403_FORBIDDEN)

        user_id = request.data.get('user_id')
        employee_id = request.data.get('employee_id')

        if not user_id or not employee_id:
            return Response(
                {'error': 'user_id and employee_id are required'},
                status=status.HTTP_400_BAD_REQUEST,
            )

        try:
            user = User.objects.get(id=user_id)
        except User.DoesNotExist:
            return Response(
                {'error': 'User not found'},
                status=status.HTTP_404_NOT_FOUND,
            )

        try:
            employee = Employee.objects.get(id=employee_id, enterprise=enterprise)
        except Employee.DoesNotExist:
            return Response(
                {'error': 'Employee not found'},
                status=status.HTTP_404_NOT_FOUND,
            )

        # Check if employee already has a user
        if employee.user and employee.user.id != user_id:
            return Response(
                {'error': 'Employee is already linked to another user'},
                status=status.HTTP_400_BAD_REQUEST,
            )

        # Check if user is already linked to an employee
        if Employee.objects.filter(user=user, enterprise=enterprise).exclude(id=employee_id).exists():
            return Response(
                {'error': 'User is already linked to another employee'},
                status=status.HTTP_400_BAD_REQUEST,
            )

        employee.user = user
        employee.save()

        serializer = EmployeeSerializer(employee, context={'request': request})
        return Response(
            {
                'message': 'User linked to employee successfully',
                'employee': serializer.data,
            },
            status=status.HTTP_200_OK,
        )


# ============================================================================
# ZKTeco ADMS Protocol Endpoints (Device-to-Server communication)
# ============================================================================

from django.http import HttpResponse
from django.views.decorators.http import require_http_methods
from django.views.decorators.csrf import csrf_exempt
from django.utils import timezone



